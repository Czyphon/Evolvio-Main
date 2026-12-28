import type { Benchmark, CaseRecord, Observation, Outcome, ProviderMetrics, Spec } from '../../src/backend/contract.ts'
import { testable } from './judge.ts'
import { quantile, rate, toMicros, toUsd } from './stats.ts'

/** Fewer inputs than this in a segment and no route is recommended for it. */
export const MIN_SEGMENT = 30

type Seen = { input: CaseRecord; seen: Observation }
const share = (list: Seen[], pass: (x: Seen) => boolean) => rate(list.filter(pass).length, list.length)

function measureProvider(spec: Spec, providerId: string, list: Seen[]): ProviderMetrics {
  const usable = share(list, (x) => x.seen.outcome === 'usable')
  const micros = list.reduce((sum, x) => sum + toMicros(x.seen.cost), 0)
  const answered = list.filter((x) => x.seen.attempts.at(-1)!.result === 'answered')
  const times = list.filter((x) => x.seen.outcome !== 'timeout').map((x) => x.seen.latencyMs).sort((a, b) => a - b)
  const outcomes: Partial<Record<Outcome, number>> = {}
  for (const { seen } of list) outcomes[seen.outcome] = (outcomes[seen.outcome] ?? 0) + 1

  const fields = spec.fields.map((f) => {
    const filled = answered.filter((x) => !x.seen.missing.includes(f.id))
    const checkable = filled.filter((x) => f.compare !== 'any' && testable(x.input.truth, f.id))
    return { fieldId: f.id, filled: rate(filled.length, list.length), correct: share(checkable, (x) => !x.seen.wrong.includes(f.id)) }
  })
  const steps = Math.min(40, times.length)
  return {
    providerId, usable, fields, outcomes,
    coverage: share(list, (x) => x.seen.passedChecks),
    accuracy: rate(fields.reduce((n, f) => n + f.correct.count, 0), fields.reduce((n, f) => n + f.correct.of, 0)),
    p50Ms: quantile(times, 0.5), p95Ms: quantile(times, 0.95),
    answeredBy: Array.from({ length: steps }, (_, i) => {
      const n = Math.ceil(((i + 1) / steps) * times.length)
      return [Math.round(times[n - 1]), n / list.length]
    }),
    calls: list.reduce((n, x) => n + x.seen.attempts.length, 0),
    retries: list.reduce((n, x) => n + x.seen.attempts.length - 1, 0),
    spend: toUsd(micros),
    costPerUsable: usable.count ? toUsd(micros / usable.count) : null,
    segments: spec.segments.map((s) => ({ segmentId: s.id, usable: share(list.filter((x) => x.input.segmentId === s.id), (x) => x.seen.outcome === 'usable') })),
  }
}

/** Measures every provider on the same training inputs. Set-aside inputs are counted and otherwise ignored. */
export function measure(spec: Spec, cases: CaseRecord[], provenance: Benchmark['provenance']): Benchmark {
  // Only inputs every provider has answered for: anything else would not be a fair comparison.
  const matched = cases.filter((c) => c.split === 'training' && c.observations.length === spec.providers.length)
  const by = new Map(spec.providers.map((p) => [p.id, matched.map((input) => ({ input, seen: input.observations.find((o) => o.providerId === p.id)! }))]))
  const providers = spec.providers.map((p) => measureProvider(spec, p.id, by.get(p.id)!))
  const required = spec.fields.filter((f) => f.required).map((f) => f.id)
  const numbers = spec.fields.filter((f) => f.kind === 'number').map((f) => f.id)
  const answered = (x: Seen) => x.seen.attempts.at(-1)!.result === 'answered'
  const check = (id: string, label: string, of: (x: Seen) => boolean, pass: (x: Seen) => boolean) =>
    ({ id, label, results: spec.providers.map((p) => ({ providerId: p.id, passed: share(by.get(p.id)!.filter(of), pass) })) })

  const warnings: string[] = []
  if (matched.length < spec.training) warnings.push(`Only ${matched.length} of ${spec.training} inputs finished for every provider. The rest are left out.`)
  for (const s of spec.segments) {
    const n = matched.filter((c) => c.segmentId === s.id).length
    if (n < MIN_SEGMENT) warnings.push(`${s.label} has ${n} inputs. It needs at least ${MIN_SEGMENT} before a route can be recommended.`)
  }
  if (spec.withoutTruth && spec.acceptance === 'checks_and_truth')
    warnings.push(`${spec.withoutTruth} inputs have no known answer. They count as not usable, because nobody can say they are right.`)
  warnings.push('Cost is the price per call. Subscriptions, credits, minimums and volume discounts are not included.')

  return {
    provenance, inputs: matched.length, setAside: spec.holdout, providers, warnings,
    recovery: spec.providers.flatMap((a) => spec.providers.filter((b) => b.id !== a.id).map((b) => {
      const failed = matched.filter((c) => !c.observations.find((o) => o.providerId === a.id)!.passedChecks)
      const fallback = failed.map(c => c.observations.find(o => o.providerId === b.id)!)
      return { first: a.id, then: b.id, usable: rate(fallback.filter(o => o.outcome === 'usable').length, failed.length),
        calls: fallback.reduce((n, o) => n + o.attempts.length, 0),
        spendMicros: fallback.reduce((n, o) => n + toMicros(o.cost), 0) }
    })),
    checks: [
      check('readable', 'The response matches its expected format', (x) => answered(x) || x.seen.outcome === 'malformed', answered),
      check('required', 'Every required field has a value', answered, (x) => !required.some((f) => x.seen.missing.includes(f))),
      ...(numbers.length ? [check('numbers', 'Number fields hold numbers', answered, (x) => !numbers.some((f) => x.seen.missing.includes(f)))] : []),
      check('in-time', 'It answers before the timeout', () => true, (x) => x.seen.outcome !== 'timeout'),
    ],
  }
}
