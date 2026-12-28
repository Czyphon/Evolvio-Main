// What a person can take away: the policy, the evidence behind it, and the measures.
// Everything measured can be worked out again from the evidence file alone.

import type { CaseRecord, Evaluation, Policy, Run } from './backend/contract.ts'

/** Values come from providers and uploads, so one that a spreadsheet would run as a formula is made plain text. */
const cell = (value: string | number | boolean | null | undefined) => {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export const EVIDENCE_COLUMNS = ['input_id', 'segment', 'split', 'provider', 'outcome', 'passed_checks', 'latency_ms', 'cost_usd', 'attempts', 'http_statuses', 'first_called_at'] as const
/** One row for each input and provider, in the order they were tested. */
export function evidenceCsv({ spec }: Evaluation, cases: CaseRecord[]) {
  const label = new Map(spec.segments.map((s) => [s.id, s.label]))
  const dictionary = spec.providers.some(p => p.workload === 'english_definitions')
  const head = [...EVIDENCE_COLUMNS, ...spec.fields.flatMap((f) => [`answer_${f.id}`, `known_${f.id}`]), ...(dictionary ? ['source', 'via', 'license'] : [])]
  const rows = cases.flatMap((c) => c.observations.map((o) => [
    c.id, label.get(c.segmentId), c.split, o.providerId, o.outcome, o.passedChecks, o.latencyMs, o.cost, o.attempts.length, o.attempts.map((a) => a.httpStatus ?? (a.result === 'timeout' ? 'timeout' : 'unknown')).join(' '), o.attempts[0].at,
    ...spec.fields.flatMap((f) => [o.values[f.id], c.truth?.[f.id]]),
    ...(dictionary ? ['https://en.wiktionary.org/wiki/' + encodeURIComponent(c.input.word), o.providerId === 'free-dictionary' ? 'FreeDictionaryAPI.com' : 'DictionaryAPI.dev', o.providerId === 'free-dictionary' ? 'CC BY-SA 4.0' : 'CC BY-SA 3.0'] : []),
  ]))
  return `${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}

/** Everything about one evaluation except the raw evidence. It never contains a key. */
export function reportJson({ id, createdAt, spec }: Evaluation, run: Run, policy: Policy | null) {
  const { preview: _preview, ...frozen } = spec
  return {
    report_version: '0.1', evaluation_id: id, created_at: createdAt, spec: frozen,
    run: { id: run.id, status: run.status, started_at: run.startedAt, finished_at: run.finishedAt, spend_usd: run.progress.spend, spend_cap_usd: run.spendCap, call_cap: run.callCap },
    observed_benchmark: run.benchmark,
    route: policy && { policy: policy.document, observed_when_chosen: policy.measured, observed_on_unseen_inputs: policy.validation },
    production_evidence: null,
  }
}

export function download(name: string, content: string | Uint8Array<ArrayBuffer>, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const fileName = (name: string, what: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'evaluation'}-${what}`
