import { tryRoute } from '../dummy/engine/manual.ts'
import { createSampleBackend } from '../src/backend/sample.ts'

const backend = createSampleBackend({ now: () => Date.parse('2026-12-27T12:00:00Z'), storage: { getItem: () => null, setItem: () => {} } })
const RUN = 'run-crm-enrichment'

it('agrees with the optimizer when every provider was benchmarked', async () => {
  const { spec } = await backend.getEvaluation('crm-enrichment'), { cases } = await backend.getAdditions(RUN)
  const routes = { s1: { first: 'ternway', then: null }, s2: { first: 'mossbank', then: 'larkfield' }, s3: { first: 'larkfield', then: 'mossbank' } }
  const mine = tryRoute(spec, spec.providers, cases, routes, spec.goal, {}), official = await backend.optimize(RUN, { goal: spec.goal, save: false, routes })
  expect(mine.guessed).toEqual([])
  expect(mine.measured).toEqual(official.best.measured)
  expect(mine.misses).toEqual(official.best.misses)
  expect(Object.fromEntries(official.segments.map((s) => [s.segmentId, s.fallback?.count ?? null]))).toEqual(mine.second)
})

it('mixes in an estimate only where there is no benchmark, and says so', async () => {
  const { spec } = await backend.getEvaluation('crm-enrichment'), { cases } = await backend.getAdditions(RUN)
  const extra = { ...spec.providers[0], id: 'new', name: 'New', pricePerCall: 0.01 }, everywhere = (first: string, then: string | null) => Object.fromEntries(spec.segments.map((s) => [s.id, { first, then }]))
  const sure = tryRoute(spec, [...spec.providers, extra], cases, everywhere('new', null), spec.goal, { new: 0.9 })
  expect(sure.guessed).toEqual(['new'])
  expect(sure.measured.usable.count / sure.measured.usable.of).toBeCloseTo(0.9, 2)
  expect(sure.measured.costPer1k).toBeCloseTo(10)
  // How fast it would be is unknown, so no time is claimed.
  expect(sure.measured).toMatchObject({ p95Ms: null, onTime: null })

  // A guess behind a measured first call only pays for what really failed.
  const failed = cases.filter((c) => !c.observations.find((o) => o.providerId === 'larkfield')!.passedChecks).length, pair = tryRoute(spec, [...spec.providers, extra], cases, everywhere('larkfield', 'new'), spec.goal, { new: 1 })
  expect(Object.values(pair.second).reduce((a, b) => a! + b!, 0)).toBe(failed)
  const alone = tryRoute(spec, spec.providers, cases, everywhere('larkfield', null), spec.goal, {})
  expect(pair.measured.costPer1k - alone.measured.costPer1k).toBeCloseTo((failed / cases.length) * 10, 6)

  // Ignoring a benchmark that exists turns it into an estimate too.
  expect(tryRoute(spec, spec.providers, cases, everywhere('mossbank', null), spec.goal, { mossbank: 0.5 })).toMatchObject({ guessed: ['mossbank'], misses: ['usable'] })
})
