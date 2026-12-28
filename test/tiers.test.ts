import { expect, it } from 'vitest'
import { compose } from '../dummy/engine/assemble.ts'
import { optimize } from '../dummy/engine/optimize.ts'
import { runWorkflow } from '../dummy/engine/run.ts'
import { fallbackChain, fromBenchmark, price } from '../dummy/engine/workflow.ts'
import type { CaseRecord, Goal, Spec } from '../src/backend/contract.ts'
import { Workflow } from '../src/workflow/contract.ts'
import { TEMPLATES } from '../src/workflow/templates.ts'
import { scenario } from '../src/workflow/Scenarios.tsx'

const providers = Array.from({ length: 25 }, (_, i) => ({
  id: 'api-' + i, name: 'Service ' + i, workload: 'fx_daily_reference_rate', live: true,
  micros: 100, calls: 100, passed: i === 24 ? 100 : 0, usable: i === 24 ? 100 : 0, spendMicros: 10000,
}))
const ids = providers.map(p => p.id)

it('the agent and the benchmark editor can route a failure through all 25 services', () => {
  const draft = compose({ services: ids }, providers)
  expect(draft.problems).toEqual([])
  const base = fromBenchmark({ runId: 'run', providers, inputs: 100, sample: 100, recovery: [], provenance: 'sample' }, ids[0], ids[1])
  const chain = Workflow.parse(fallbackChain(base))
  expect(price(chain)).toMatchObject({ calls: 2500, usable: 1, totalMicros: 250000, longestChain: 25 })
  expect(fallbackChain(chain)).toBeUndefined()
  for (const w of [chain, Workflow.parse(draft.workflow)]) {
    const result = runWorkflow(w, [{ id: 'test', input: {} }], {}, Object.fromEntries(ids.map(id => [id, id === ids.at(-1) ? 1 : 0])))
    expect(result.items[0].state).toBe('usable')
    expect(result.parts[ids[24]].items).toBe(1)
    expect(w.connections).toHaveLength(74)
    expect(result.items[0].path).toHaveLength(50) // The 24 pass branches are never taken.
  }
})

it('counts only consecutive services when splitting traffic across two pairs', () => {
  const split = TEMPLATES.find(t => t.id === 'split-prices')!.workflow
  expect(price(split).longestChain).toBe(2)
  expect(scenario(split, 2, 'yahoo')).toMatchObject({ longestChain: 2, calls: 3608 })
})

it('prices stress scenarios without mutating the measured route', () => {
  const w = fromBenchmark({ runId: 'run', providers, inputs: 100, sample: 100, recovery: [], provenance: 'sample' }, ids[24], ids[3])
  const initial = price(w)
  expect(initial).toMatchObject({ calls: 100, usable: 1 })
  expect(scenario(w, 5, ids[24])).toMatchObject({ calls: 1000, usable: 0, totalMicros: 100000 })
  expect(price(w)).toEqual(initial)
})

it('bounds a 25-service, eight-segment search and keeps the requested manual policy', () => {
  const segments = ids.slice(0, 8).map(id => ({ id }))
  const spec = { providers, segments, monthlyInputs: 50000, holdout: 10 } as unknown as Spec
  const goal: Goal = { objective: 'cost', allowed: ids, maxCalls: 2, minUsable: .95, deadlineMs: 1000, maxCostPer1k: 1 }
  const cases = Array.from({ length: 3000 }, (_, i) => ({
    segmentId: segments[i % 8].id, split: 'training', observations: providers.map((p, j) =>
      ({ providerId: p.id, passedChecks: i % 8 === j, cost: .0002, latencyMs: 50, outcome: i % 8 === j ? 'usable' : 'no_match' })),
  })) as CaseRecord[]
  const result = optimize(spec, cases, goal)
  expect(result.status).toBe('route_found')
  expect(result.uniform).toHaveLength(625)
  expect(result.compared).toBeLessThan(16000)
  expect(result.warnings.join(' ')).toContain('selection of segment combinations')
  const manual = Object.fromEntries(segments.map((s, i) => [s.id, { first: ids[24 - i], then: ids[i] }]))
  expect(optimize(spec, cases, goal, manual).best.routes).toEqual(manual)
}, 15000)
