import type { CaseRecord, Goal, Observation, Provider, Spec } from '../src/backend/contract.ts'
import { optimize, step } from '../dummy/engine/optimize.ts'
import { bootstrapMean, quantile, rate } from '../dummy/engine/stats.ts'
import { validate } from '../dummy/engine/validate.ts'
import { createService } from '../dummy/service.ts'

const PROJECT = 'customer-data'
const goal = (more: Partial<Goal> = {}): Goal => ({ objective: 'cost', minUsable: 0.97, maxCostPer1k: null, deadlineMs: null, allowed: ['provider-a', 'provider-b'], maxCalls: 2, ...more })
const service = createService({ host: 'http://fake' })
const workedRun = 'run-worked-example'
const solve = (g: Goal) => service.optimize(workedRun, { goal: g, save: false })
const uniform = (o: ReturnType<typeof solve>, first: string, then: string | null) =>
  o.uniform.find((c) => Object.values(c.routes).every((r) => r.first === first && r.then === then))!

describe('the worked example in section 5 of the brief', () => {
  const o = solve(goal())

  it.each([
    ['A for all', 'provider-a', null, 580, 10],
    ['B for all', 'provider-b', null, 920, 25],
    ['A then B for all', 'provider-a', 'provider-b', 975, 20.5],
  ])('%s', (_, first, then, usable, spend) => {
    const c = uniform(o, first, then)
    expect(c.measured.usable.count).toBe(usable)
    expect(c.measured.costPer1k).toBeCloseTo(spend, 9)
    expect(c.misses.includes('usable')).toBe(usable < 970)
  })

  it('recommends A then B for segment 1 and B alone for segment 2', () => {
    expect(o.status).toBe('route_found')
    expect(o.segments.map((s) => [s.route.first, s.route.then])).toEqual([['provider-a', 'provider-b'], ['provider-b', null]])
    expect(o.best.measured.usable.count).toBe(970)
    expect(o.best.measured.costPer1k).toBeCloseTo(18, 9)
    expect(o.best.measured.costPerUsable).toBeCloseTo(0.01856, 5)
    expect(o.segments.map((s) => [s.measured.usable.count, s.fallback?.count ?? null])).toEqual([[490, 20], [480, null]])
  })

  it('saves 12.2% against the same fallback everywhere', () => {
    const everywhere = uniform(o, 'provider-a', 'provider-b').measured.costPer1k
    expect((everywhere - o.best.measured.costPer1k) / everywhere).toBeCloseTo(0.122, 3)
  })

  it('compares B-first routes too', () => {
    expect(o.compared).toBe(16)
    expect(uniform(o, 'provider-b', 'provider-a').measured.usable.count).toBe(975)
  })

  it('keeps only choices that nothing beats on both cost and quality', () => {
    for (const [i, c] of o.frontier.entries()) {
      if (!i) continue
      expect(c.measured.costPer1k).toBeGreaterThan(o.frontier[i - 1].measured.costPer1k)
      expect(c.measured.usable.count).toBeGreaterThan(o.frontier[i - 1].measured.usable.count)
    }
    expect(o.frontier.map((c) => c.id)).toContain(o.best.id)
  })
})

describe('goals that can’t be met', () => {
  it('names the smallest change to the target', () => {
    const o = solve(goal({ minUsable: 0.99 }))
    expect(o.status).toBe('no_route')
    expect(o.best.misses).toEqual(['usable'])
    expect(o.nearest).toMatchObject([{ change: 'usable', value: 0.975 }])
  })
  it('names the smallest change to the cost limit, and that change works', () => {
    const o = solve(goal({ maxCostPer1k: 15 }))
    expect(o.status).toBe('no_route')
    const cost = o.nearest.find((n) => n.change === 'cost')!
    expect(cost.value).toBe(18)
    expect(solve(goal({ maxCostPer1k: cost.value })).status).toBe('route_found')
    expect(solve(goal({ maxCostPer1k: cost.value - 0.01 })).status).toBe('no_route')
  })
  it('names the shortest deadline that works', () => {
    const o = solve(goal({ deadlineMs: 100 }))
    const deadline = o.nearest.find((n) => n.change === 'deadline')!
    expect(solve(goal({ deadlineMs: deadline.value })).status).toBe('route_found')
    expect(solve(goal({ deadlineMs: deadline.value - 50 })).status).toBe('no_route')
  })
  it('never freezes a route when there isn’t one', () => {
    expect(() => service.optimize(workedRun, { goal: goal({ minUsable: 1 }), save: true })).toThrow(/no route to freeze/)
  })
})

it('puts quality first within a cost limit', () => {
  const o = solve(goal({ objective: 'quality', minUsable: 0.5, maxCostPer1k: 18.5 }))
  // B then A in segment 2 rescues five more for $0.20.
  expect(o.best.measured.usable.count).toBe(975)
  expect(o.best.measured.costPer1k).toBeCloseTo(18.2, 9)
})

it('uses one provider per input when second calls are off', () => {
  const o = solve(goal({ minUsable: 0.9, maxCalls: 1 }))
  expect(o.segments.every((s) => s.route.then === null)).toBe(true)
  expect(o.compared).toBe(4)
})

// ---------------------------------------------------------------- Rules that must not be broken

const seen = (providerId: string, more: Partial<Observation>): Observation => ({
  providerId, outcome: 'usable', passedChecks: true, values: {}, wrong: [], missing: [], latencyMs: 100, cost: 0.01,
  attempts: [{ at: '2026-12-01T00:00:00Z', httpStatus: 200, result: 'answered', latencyMs: 100, cost: 0.01 }], ...more,
})
const record = (id: string, split: CaseRecord['split'], observations: Observation[]): CaseRecord => ({ id, segmentId: 's1', split, input: { domain: id }, truth: null, observations })

it('does not call the second provider because an answer was wrong: nobody would know that in production', () => {
  const input = record('x', 'training', [seen('a', { outcome: 'wrong_value', passedChecks: true }), seen('b', {})])
  expect(step(input, { first: 'a', then: 'b' })).toMatchObject({ usable: false, second: false, micros: 10_000 })
})
it('adds the time and cost of both calls when the first fails the checks', () => {
  const input = record('x', 'training', [seen('a', { outcome: 'missing_field', passedChecks: false, latencyMs: 300 }), seen('b', { latencyMs: 450, cost: 0.02 })])
  expect(step(input, { first: 'a', then: 'b' })).toEqual({ usable: true, second: true, ms: 750, micros: 30_000 })
})

describe('set-aside inputs', () => {
  const provider = (id: string, pricePerCall: number): Provider => ({ id, name: id, endpoint: 'x', auth: 'none', authName: '', pricePerCall, billsFailures: true, timeoutMs: 1000, mapping: {}, apiVersion: '1', mappingVersion: 1, credential: 'not_needed' })
  const spec = { providers: [provider('a', 0.01), provider('b', 0.02)], segments: [{ id: 's1', label: 'All', inputs: 200, training: 100, holdout: 100 }], holdout: 100, monthlyInputs: 1000 } as unknown as Spec
  const bad = { outcome: 'no_match', passedChecks: false } as const
  // A is perfect in training and useless on the unseen inputs.
  const cases = [
    ...Array.from({ length: 100 }, (_, i) => record(`t${i}`, 'training', [seen('a', {}), seen('b', { cost: 0.02 })])),
    ...Array.from({ length: 100 }, (_, i) => record(`h${i}`, 'holdout', [seen('a', bad), seen('b', { cost: 0.02 })])),
  ]
  const g = goal({ minUsable: 0.9, allowed: ['a', 'b'], maxCalls: 1 })

  it('have no influence on which route is chosen', () => {
    const all = optimize(spec, cases, g), trainingOnly = optimize(spec, cases.filter((c) => c.split === 'training'), g)
    expect(all).toEqual(trainingOnly)
    expect(all.segments[0].route).toEqual({ first: 'a', then: null })
  })
  it('expose a route that only looked good', () => {
    const o = optimize(spec, cases, g)
    const v = validate(spec, cases, o.best.routes, g, o.uniform, '2026-12-01T00:00:00Z')
    expect(v.verdict).toBe('missed')
    expect(v.measured.usable).toMatchObject({ count: 0, of: 100 })
  })
  it('stay hidden until a frozen route has been tested on them', () => {
    const s = createService({ host: 'http://fake' })
    const before = s.getCases('run-signup-autofill')
    expect(before.withheld).toBe(210)
    expect(before.cases.every((c) => c.split === 'training')).toBe(true)
    s.validatePolicy('policy-signup-autofill')
    expect(s.getCases('run-signup-autofill')).toMatchObject({ withheld: 0 })
  })
})

it('gives every example the result it is there to show', () => {
  const results = Object.fromEntries(service.listEvaluations(PROJECT).map((e) => [e.id, e.result]))
  expect(results).toEqual({
    'crm-enrichment': 'holds', 'signup-autofill': 'untested', 'new-company-alerts': 'missed', 'credit-checks': 'no_route',
    'worked-example': 'untested', 'apac-pilot': 'not_enough_data', 'partner-directory': 'stopped', 'lead-scoring': 'ready',
  })
})

describe('statistics', () => {
  it('matches published Wilson intervals', () => {
    const r = rate(81, 263)
    expect(r.low).toBeCloseTo(0.2553, 3)
    expect(r.high).toBeCloseTo(0.3662, 3)
  })
  it('takes percentiles from real values', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2)
    expect(quantile(Array.from({ length: 100 }, (_, i) => i + 1), 0.95)).toBe(95)
    expect(quantile([], 0.5)).toBeNull()
  })
  it('puts the mean inside its own bootstrap interval', () => {
    const b = bootstrapMean(Array.from({ length: 200 }, (_, i) => i % 5))
    expect(b.value).toBe(2)
    expect(b.low).toBeLessThan(2)
    expect(b.high).toBeGreaterThan(2)
    expect(b.high - b.low).toBeLessThan(0.6)
  })
})
