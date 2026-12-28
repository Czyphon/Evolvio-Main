// Every number on the home page comes from the same engine as the app, worked out when the site is built.

import type { CaseRecord, Observation, Rate, Route } from '../backend/contract.ts'
import { createService } from '../../dummy/service.ts'
import { num, pct, share, usd } from '../format.ts'
import { routeText, slotsOf } from '../ui/slots.ts'

/** What one provider sent back for one company, and what it was worth. */
export interface Reply { id: string; name: string; price: number; cost: number; good: boolean; verdict: 'Right' | 'Left blank' | 'Wrong' | 'Unreadable' | 'Not found' | 'No answer'; value: string }
export interface Lookup { id: string; region: string; truth: string; route: string; replies: Reply[] }
export interface Row { name: string; usable: Rate; cost: number }
export interface Lane { name: string; slot: number; /** For each input: came back as 200, was usable, was used by the route. */ came: boolean[]; usable: boolean[]; used: boolean[] }
export interface Plan { id: string; label: string; inputs: number; route: Route; second: number | null }
export type Sample = Awaited<ReturnType<typeof sample>>

const FIELD = 'employee_count'
const VERDICT: Partial<Record<Observation['outcome'], Reply['verdict']>> = { usable: 'Right', missing_field: 'Left blank', wrong_value: 'Wrong', malformed: 'Unreadable', no_match: 'Not found' }

export async function sample() {
  const service = createService({ host: 'https://fake-apis.example' })
  const evaluation = await service.getEvaluation('crm-enrichment'), { spec } = evaluation, slots = slotsOf(spec.providers)
  const { cases } = await service.getCases('run-crm-enrichment')
  const { segments, best } = await service.optimize('run-crm-enrichment', { goal: spec.goal, save: false })
  const { validation } = await service.getPolicy(evaluation.policies[0].id)
  const region = (id: string) => spec.segments.find((s) => s.id === id)!.label, from = (c: CaseRecord, id: string) => c.observations.find((o) => o.providerId === id)!
  const said200 = (o: Observation) => o.attempts.at(-1)!.httpStatus === 200

  const lookup = (id: string): Lookup => {
    const c = cases.find((x) => x.id === id)!
    return {
      id, region: region(c.segmentId), truth: num(Number(c.truth![FIELD])), route: routeText(best.routes[c.segmentId], slots),
      replies: spec.providers.map((p) => {
        const o = from(c, p.id), value = o.values[FIELD]
        return { id: p.id, name: p.name, price: p.pricePerCall, cost: o.cost, good: o.outcome === 'usable', verdict: VERDICT[o.outcome] ?? 'No answer', value: typeof value === 'number' ? num(value) : o.outcome === 'missing_field' ? 'null' : 'Nothing' }
      }),
    }
  }

  // Twenty inputs, split across the regions the way the whole file is.
  const quota = spec.segments.map((s) => ({ id: s.id, take: Math.round((s.inputs / spec.inputs) * 20) }))
  const twenty = quota.flatMap(({ id, take }) => cases.filter((c) => c.split === 'training' && c.segmentId === id).slice(0, take))
  /** Who gives the last answer. The second call depends on the checks, never on the known answer. */
  const answers = twenty.map((c) => { const { first, then } = best.routes[c.segmentId]; return then && !from(c, first).passedChecks ? then : first })
  const lanes: Lane[] = spec.providers.map((p, slot) => ({
    name: p.name, slot, came: twenty.map((c) => said200(from(c, p.id))), usable: twenty.map((c) => from(c, p.id).outcome === 'usable'),
    used: twenty.map((c, i) => answers[i] === p.id && from(c, p.id).outcome === 'usable'),
  }))

  const everything = cases.flatMap((c) => c.observations).filter(said200), count = (outcome: Observation['outcome']) => everything.filter((o) => o.outcome === outcome).length
  const row = (name: string, m: { usable: Rate; costPer1k: number }): Row => ({ name, usable: m.usable, cost: m.costPer1k })
  const single = validation!.comparisons.find((c) => c.kind === 'single')!, pair = validation!.comparisons.find((c) => c.kind === 'fallback')!

  // The target from 50% to 100%, and the cheapest route at each one.
  const start = 0.5, step = 0.005, plans: Plan[][] = [], seen = new Map<string, number>(), points: { found: boolean; usable: number; cost: number; plan: number }[] = []
  for (let i = 0; i <= Math.round((1 - start) / step); i++) {
    const at = await service.optimize('run-crm-enrichment', { goal: { ...spec.goal, minUsable: Number((start + i * step).toFixed(4)), deadlineMs: null }, save: false })
    if (!seen.has(at.best.id)) {
      seen.set(at.best.id, plans.length)
      plans.push(at.segments.map((s) => ({ id: s.segmentId, label: region(s.segmentId), inputs: s.inputs, route: s.route, second: s.fallback?.count ?? null })))
    }
    points.push({ found: at.status === 'route_found', usable: share(at.best.measured.usable), cost: at.best.measured.costPer1k, plan: seen.get(at.best.id)! })
  }

  const missed = await service.getEvaluation('new-company-alerts'), missedTest = (await service.getPolicy(missed.policies[0].id)).validation!
  const strict = await service.getEvaluation('credit-checks'), closest = (await service.optimize('run-credit-checks', { goal: strict.spec.goal, save: false })).best.measured.usable
  const small = await service.getEvaluation('apac-pilot')
  const held = validation!.measured.usable, fell = missedTest.measured.usable
  return {
    goal: spec.goal.minUsable, inputs: spec.inputs, training: spec.training, holdout: spec.holdout, providers: spec.providers.map(({ id, name, pricePerCall }) => ({ id, name, pricePerCall })),
    film: { lookup: lookup('corvane-freight'), rows: [row('This route', validation!.measured), row(`${slots[single.route.first].name} alone`, single.measured), row(routeText(pair.route, slots), pair.measured)] },
    why: { calls: everything.length, incomplete: count('missing_field'), wrong: count('wrong_value'), unreadable: count('malformed') },
    story: { lanes, regions: quota.map((q) => ({ name: region(q.id), take: q.take })), proof: [row(`${slots[single.route.first].name} alone`, single.measured), row('Your route', validation!.measured), row('One order everywhere', pair.measured)] },
    trade: { start, step, points, plans, most: Math.max(...points.map((p) => p.usable)) },
    judge: ['ulverton-printing', 'kelbrook-foods', 'glenmoor-foods'].map(lookup),
    answers: [
      { id: 'crm-enrichment', name: spec.name, about: `${num(spec.inputs)} inputs`, share: share(held), fact: `${num(held.count)} of ${num(held.of)} unseen inputs were usable. The target was ${pct(spec.goal.minUsable, 0)}.` },
      { id: 'new-company-alerts', name: missed.spec.name, about: `${num(missed.spec.inputs)} inputs`, share: share(fell), fact: `${num(fell.count)} of ${num(fell.of)} unseen inputs were usable. The target was ${pct(missed.spec.goal.minUsable, 0)}.` },
      { id: 'credit-checks', name: strict.spec.name, about: `${num(strict.spec.inputs)} inputs`, share: share(closest), fact: `The closest gets ${pct(share(closest))}. The target is ${pct(strict.spec.goal.minUsable)}.` },
      { id: 'apac-pilot', name: small.spec.name, about: `${num(small.spec.inputs)} inputs`, share: 0, fact: `${num(small.spec.inputs)} inputs in ${small.spec.segments.length} regions is too few to choose from.` },
    ],
    cheapest: usd(segments.length ? best.measured.costPer1k : 0),
  }
}
