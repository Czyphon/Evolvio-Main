// From a raw HTTP response to an observation: read it, map it, check it, compare it.

import type { Attempt, AttemptResult, FieldRule, NewCase, Observation, Outcome, Provider, Spec } from '../../src/backend/contract.ts'
import { toMicros, toUsd } from './stats.ts'

/** `status` is null when no answer came before the timeout. */
export interface RawResponse { status: number | null; body: string; latencyMs: number }
type Values = Observation['values']

export function readAttempt(response: RawResponse): { result: AttemptResult; json?: unknown } {
  const { status, body } = response
  if (status === null) return { result: 'timeout' }
  if (status === 429) return { result: 'rate_limited' }
  if (status === 404) return { result: 'no_match' }
  if (status >= 500) return { result: 'unavailable' }
  if (status < 200 || status >= 300) return { result: 'rejected' }
  try {
    const json: unknown = JSON.parse(body)
    return json && typeof json === 'object' ? { result: 'answered', json } : { result: 'malformed' }
  } catch {
    return { result: 'malformed' }
  }
}

const own = (value: unknown, key: string) =>
  value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined
/** Reads "data.items.0.name". */
export const at = (json: unknown, path: string) => path.split('.').reduce(own, json)

/** Every path in a response that holds a plain value. */
export function pathsIn(json: unknown, prefix = ''): string[] {
  if (!json || typeof json !== 'object') return prefix ? [prefix] : []
  return Object.entries(json).flatMap(([key, value]) => pathsIn(value, prefix ? `${prefix}.${key}` : key)).slice(0, 60)
}

export function mapValues(json: unknown, fields: Pick<FieldRule, 'id' | 'kind'>[], mapping: Provider['mapping']): Values {
  return Object.fromEntries(fields.map(({ id, kind }) => {
    const raw = mapping[id] ? at(json, mapping[id]) : undefined
    if (typeof raw !== 'string' && typeof raw !== 'number') return [id, null]
    const text = String(raw).trim()
    if (kind === 'text') return [id, text || null]
    // "51-200" is not a number, so it counts as missing rather than being guessed at.
    return [id, text && Number.isFinite(Number(text)) ? Number(text) : null]
  }))
}

const plain = (value: string | number) => String(value).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function matches(rule: FieldRule, value: string | number, truth: string | number) {
  if (rule.compare === 'any') return true
  if (rule.compare === 'exact') return plain(value) === plain(truth)
  return Math.abs(Number(value) - Number(truth)) <= Math.abs(Number(truth)) * rule.tolerance + 1e-9
}

/** Whether a known answer exists for a field, so a value can be right or wrong at all. */
export const testable = (truth: NewCase['truth'], fieldId: string) => truth?.[fieldId] !== undefined && truth[fieldId] !== ''

export const chargeFor = (provider: Pick<Provider, 'pricePerCall' | 'billsFailures'>, result: AttemptResult) =>
  result === 'answered' || (provider.billsFailures && result !== 'rate_limited') ? provider.pricePerCall : 0

export function judge(
  provider: Provider, spec: Pick<Spec, 'fields' | 'acceptance'>, truth: NewCase['truth'], attempts: Attempt[], last: { result: AttemptResult; json?: unknown },
): Observation {
  const answered = last.result === 'answered'
  const values = answered ? mapValues(last.json, spec.fields, provider.mapping) : {}
  const filled = (f: FieldRule) => values[f.id] !== null && values[f.id] !== undefined
  const missing = answered ? spec.fields.filter((f) => !filled(f)).map((f) => f.id) : []
  const wrong = spec.fields.filter((f) => answered && filled(f) && testable(truth, f.id) && !matches(f, values[f.id]!, truth![f.id])).map((f) => f.id)
  const required = spec.fields.filter((f) => f.required).map((f) => f.id)
  const passedChecks = answered && !required.some((f) => missing.includes(f))

  let outcome: Outcome
  if (!answered) outcome = last.result as Exclude<AttemptResult, 'answered'>
  else if (!passedChecks) outcome = 'missing_field'
  else if (spec.acceptance === 'checks') outcome = 'usable'
  // An unknown answer is not a correct one.
  else if (!required.every((f) => testable(truth, f))) outcome = 'unverified'
  else outcome = required.some((f) => wrong.includes(f)) ? 'wrong_value' : 'usable'

  return {
    providerId: provider.id, outcome, passedChecks, values, wrong, missing, attempts,
    latencyMs: attempts.reduce((sum, a) => sum + a.latencyMs, 0),
    cost: toUsd(attempts.reduce((sum, a) => sum + toMicros(a.cost), 0)),
  }
}
