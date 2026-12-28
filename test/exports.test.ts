// The brief asks that the exported evidence can rebuild every reported measure. These tests do
// that with nothing but the CSV text and the policy file, and none of the engine's own code.

import { createSampleBackend } from '../src/backend/sample.ts'
import type { Evaluation, Policy, Run } from '../src/backend/contract.ts'
import { evidenceCsv, EVIDENCE_COLUMNS, reportJson } from '../src/exports.ts'
import { readTable } from '../src/inputs.ts'

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const backend = createSampleBackend({ now: () => Date.parse('2026-12-27T12:00:00Z'), storage: memory() })

describe.each(['crm-enrichment', 'new-company-alerts'])('the evidence file for %s', (id) => {
  let evaluation: Evaluation, run: Run, policy: Policy, rows: Record<string, string>[]
  beforeAll(async () => {
    evaluation = await backend.getEvaluation(id)
    run = await backend.getRun(evaluation.runId!)
    policy = await backend.getPolicy(evaluation.policies[0].id)
    rows = readTable('evidence.csv', evidenceCsv(evaluation, (await backend.getCases(run.id)).cases)).rows
  })

  it('has one row for each input and provider', () => {
    expect(rows).toHaveLength(evaluation.spec.inputs * evaluation.spec.providers.length)
    expect(Object.keys(rows[0]).slice(0, EVIDENCE_COLUMNS.length)).toEqual([...EVIDENCE_COLUMNS])
    expect(new Set(rows.map((r) => `${r.input_id}/${r.provider}`)).size).toBe(rows.length)
  })

  it('adds up to the benchmark', () => {
    for (const p of run.benchmark!.providers) {
      const own = rows.filter((r) => r.provider === p.providerId && r.split === 'training')
      const usable = own.filter((r) => r.outcome === 'usable').length
      const spend = own.reduce((sum, r) => sum + Number(r.cost_usd), 0)
      expect({ usable, of: own.length }).toEqual({ usable: p.usable.count, of: p.usable.of })
      expect(spend).toBeCloseTo(p.spend, 9)
      expect(spend / usable).toBeCloseTo(p.costPerUsable!, 9)
      for (const [outcome, n] of Object.entries(p.outcomes)) expect(own.filter((r) => r.outcome === outcome)).toHaveLength(n)
    }
    expect(rows.reduce((sum, r) => sum + Number(r.cost_usd), 0)).toBeCloseTo(run.progress.spend, 9)
  })

  it('rebuilds what the route scored, when it was chosen and on unseen inputs', () => {
    const { segment_rules, default_route } = policy.document
    const providerId = (name: string) => evaluation.spec.providers.find((p) => p.id === name || p.name === name)!.id
    const at = new Map(rows.map((r) => [`${r.input_id}/${r.provider}`, r]))
    const play = (split: string) => {
      const inputs = [...new Map(rows.filter((r) => r.split === split).map((r) => [r.input_id, r.segment]))]
      let usable = 0, cost = 0
      const times: number[] = []
      for (const [input, segment] of inputs) {
        const rule = segment_rules.find((r) => r.predicate.equals === segment) ?? default_route
        const calls = [at.get(`${input}/${providerId(rule.primary)}`)!]
        if (calls[0].passed_checks === 'false' && rule.fallback) calls.push(at.get(`${input}/${providerId(rule.fallback)}`)!)
        usable += +(calls.at(-1)!.outcome === 'usable')
        cost += calls.reduce((sum, c) => sum + Number(c.cost_usd), 0)
        times.push(calls.reduce((sum, c) => sum + Number(c.latency_ms), 0))
      }
      times.sort((a, b) => a - b)
      return { of: inputs.length, usable, costPer1k: (cost / inputs.length) * 1000, p95: times[Math.ceil(0.95 * times.length) - 1] }
    }
    for (const [split, reported] of [['training', policy.measured], ['holdout', policy.validation!.measured]] as const) {
      const rebuilt = play(split)
      expect({ of: rebuilt.of, usable: rebuilt.usable }).toEqual({ of: reported.usable.of, usable: reported.usable.count })
      expect(rebuilt.costPer1k).toBeCloseTo(reported.costPer1k, 6)
      expect(rebuilt.p95).toBeCloseTo(reported.p95Ms!, 6)
    }
  })

  it('goes with a report that separates kinds of evidence and holds no key', () => {
    const report = reportJson(evaluation, run, policy)
    expect(report).toMatchObject({ production_evidence: null, observed_benchmark: { inputs: evaluation.spec.training }, route: { observed_on_unseen_inputs: { verdict: policy.status } } })
    expect(JSON.stringify(report)).not.toContain('fake-key')
  })
})

it('leaves set-aside inputs out until a route has been tested', async () => {
  const evaluation = await backend.getEvaluation('signup-autofill')
  const csv = evidenceCsv(evaluation, (await backend.getCases(evaluation.runId!)).cases)
  expect(new Set(readTable('x.csv', csv).rows.map((r) => r.split))).toEqual(new Set(['training']))
})

it('writes values a spreadsheet can’t run as formulas', async () => {
  const evaluation = await backend.getEvaluation('crm-enrichment'), [c] = (await backend.getCases(evaluation.runId!)).cases
  const [o] = c.observations
  const csv = evidenceCsv(evaluation, [{ ...c, id: '=1+1', observations: [{ ...o, values: { ...o.values, legal_name: '@SUM(A1), "x"' } }] }])
  const [row] = readTable('x.csv', csv).rows
  expect(row).toMatchObject({ input_id: "'=1+1", answer_legal_name: `'@SUM(A1), "x"` })
})
