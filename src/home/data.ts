// Every number on the home page comes from the same engine as the app, worked out when the site is built.

import type { Route } from '../backend/contract.ts'
import { createService } from '../../dummy/service.ts'
import { share } from '../format.ts'
import { slotsOf, type Slots } from '../ui/RouteLine.tsx'

export interface Plan { id: string; name: string; routes: Route[]; usable: number; cost: number; meets: boolean; best: boolean }
export interface Example {
  slots: Slots
  goal: number
  plans: Plan[]
  /** One digit for each lookup. 1: second segment. 2: A has a usable answer. 4: B has one. */
  lookups: string
}
export interface TradeOff {
  slots: Slots
  from: number
  step: number
  /** One entry for each step of the slider. */
  points: { found: boolean; usable: number; cost: number; plan: number }[]
  /** The highest share any route reaches. */
  most: number
  plans: { label: string; route: Route; second: number | null }[][]
}

const service = createService({ host: 'https://fake-apis.example' })

export async function example(): Promise<Example> {
  const { spec } = await service.getEvaluation('worked-example')
  const { cases } = await service.getCases('run-worked-example')
  const { best, uniform } = await service.optimize('run-worked-example', { goal: spec.goal, save: false })
  const [a, b] = spec.providers
  const everywhere = (first: string, then: string | null) => uniform.find((c) => c.routes.s1.first === first && c.routes.s1.then === then)!
  const plan = (c: typeof best, name: string): Plan => ({
    id: c.id, name, routes: [c.routes.s1, c.routes.s2], usable: c.measured.usable.count, cost: c.measured.costPer1k, meets: !c.misses.length, best: c.id === best.id,
  })
  const good = (observations: (typeof cases)[number]['observations'], id: string) => observations.find((o) => o.providerId === id)!.outcome === 'usable'
  return {
    slots: slotsOf(spec.providers), goal: spec.goal.minUsable,
    plans: [plan(everywhere(a.id, null), 'A for everything'), plan(everywhere(b.id, null), 'B for everything'), plan(everywhere(a.id, b.id), 'A, then B if A fails'), plan(best, 'A, then B in segment 1. B in segment 2')],
    lookups: cases.map((c) => (c.segmentId === 's2' ? 1 : 0) + (good(c.observations, a.id) ? 2 : 0) + (good(c.observations, b.id) ? 4 : 0)).join(''),
  }
}

export async function tradeOff(): Promise<TradeOff> {
  const { spec } = await service.getEvaluation('crm-enrichment')
  const from = 0.5, step = 0.005, plans: TradeOff['plans'] = [], seen = new Map<string, number>(), points: TradeOff['points'] = []
  let most = 0
  for (let i = 0; i <= Math.round((1 - from) / step); i++) {
    const minUsable = Number((from + i * step).toFixed(4))
    const { status, best, segments } = await service.optimize('run-crm-enrichment', { goal: { ...spec.goal, minUsable, deadlineMs: null }, save: false })
    if (!seen.has(best.id)) {
      seen.set(best.id, plans.length)
      plans.push(segments.map((s) => ({ label: spec.segments.find((x) => x.id === s.segmentId)!.label, route: s.route, second: s.fallback ? share(s.fallback) : null })))
    }
    const usable = share(best.measured.usable)
    most = Math.max(most, usable)
    points.push({ found: status === 'route_found', usable, cost: best.measured.costPer1k, plan: seen.get(best.id)! })
  }
  return { slots: slotsOf(spec.providers), from, step, points, most, plans }
}
