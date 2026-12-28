// Compares every route on the same recorded answers and picks the best one that meets the goal.

import type { Candidate, CaseRecord, Goal, Limit, Measured, Optimization, Route, SegmentPlan, Spec } from '../../src/backend/contract.ts'
import { MIN_SEGMENT } from './benchmark.ts'
import { quantile, rate, toMicros, toUsd } from './stats.ts'

/** The share of inputs that must be answered within the deadline. */
export const ON_TIME = 0.95

/** One route replayed over a set of inputs. */
export interface Replay { inputs: number; usable: number; micros: number; usedSecond: number; times: number[] }
export interface Step { usable: boolean; micros: number; ms: number; second: boolean }
export type Routes = Record<string, Route>

/** What a route would have done with one input. The second provider is called only when the first
 *  answer fails the checks that work in production. Whether it was right plays no part in that. */
export function step(input: CaseRecord, route: Route): Step {
  const seen = (id: string) => input.observations.find((o) => o.providerId === id)!
  const first = seen(route.first)
  if (first.passedChecks || !route.then) return { usable: first.outcome === 'usable', micros: toMicros(first.cost), ms: first.latencyMs, second: false }
  const then = seen(route.then)
  return { usable: then.outcome === 'usable', micros: toMicros(first.cost) + toMicros(then.cost), ms: first.latencyMs + then.latencyMs, second: true }
}

const EMPTY: Replay = { inputs: 0, usable: 0, micros: 0, usedSecond: 0, times: [] }
export function replay(cases: readonly CaseRecord[], route: Route): Replay {
  const out = { ...EMPTY, times: [] as number[] }
  for (const input of cases) {
    const s = step(input, route)
    out.inputs++
    out.usable += +s.usable
    out.micros += s.micros
    out.usedSecond += +s.second
    out.times.push(s.ms)
  }
  out.times.sort((a, b) => a - b)
  return out
}
const merge = (parts: Replay[]): Replay => ({
  ...parts.reduce((a, b) => ({ ...a, inputs: a.inputs + b.inputs, usable: a.usable + b.usable, micros: a.micros + b.micros, usedSecond: a.usedSecond + b.usedSecond }), EMPTY),
  times: parts.flatMap((p) => p.times).sort((a, b) => a - b),
})
/** How many sorted times are at or under a limit. */
function within(times: readonly number[], limit: number) {
  let lo = 0, hi = times.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] <= limit) lo = mid + 1; else hi = mid }
  return lo
}

export function toMeasured(r: Replay, goal: Pick<Goal, 'deadlineMs'>, monthlyInputs: number): Measured {
  const each = r.inputs ? r.micros / r.inputs : 0
  return {
    usable: rate(r.usable, r.inputs),
    costPer1k: toUsd(each * 1000),
    costPerUsable: r.usable ? toUsd(r.micros / r.usable) : null,
    // Taken from whole-route times, never by adding two providers' own p95s.
    p95Ms: quantile(r.times, 0.95),
    onTime: goal.deadlineMs ? rate(within(r.times, goal.deadlineMs), r.inputs) : null,
    monthlyCost: toUsd(each * monthlyInputs),
  }
}
export function missesOf(m: Measured, goal: Goal): Limit[] {
  const misses: Limit[] = []
  if (m.usable.count < goal.minUsable * m.usable.of - 1e-9) misses.push('usable')
  if (goal.maxCostPer1k !== null && m.costPer1k > goal.maxCostPer1k + 1e-9) misses.push('cost')
  if (m.onTime && m.onTime.count < ON_TIME * m.onTime.of - 1e-9) misses.push('deadline')
  return misses
}

/** Each allowed provider alone, then every ordered pair of them. */
export function routesFor(goal: Goal): Route[] {
  const ids = goal.allowed
  const singles = ids.map((first): Route => ({ first, then: null }))
  return goal.maxCalls === 1 ? singles : [...singles, ...ids.flatMap((first) => ids.filter((then) => then !== first).map((then) => ({ first, then })))]
}
export const routeId = (r: Route) => (r.then ? `${r.first}>${r.then}` : r.first)
export const bySegment = (spec: Spec, cases: readonly CaseRecord[]) => spec.segments.map((s) => cases.filter((c) => c.segmentId === s.id))
/** Measures one choice of routes on any set of inputs. */
export const replayAll = (spec: Spec, cases: readonly CaseRecord[], routes: Routes) =>
  merge(bySegment(spec, cases).map((list, i) => replay(list, routes[spec.segments[i].id])))

export type Found = Omit<Optimization, 'runId' | 'policy'>

export function exceedsCapacity(spec: Spec, cells: Replay[], selected: Route[]) {
  const total = cells.reduce((sum, cell) => sum + cell.inputs, 0)
  return spec.providers.some(p => {
    if (p.capacity == null) return false
    const calls = cells.reduce((sum, cell, index) => sum + (selected[index].first === p.id ? cell.inputs :
      selected[index].then === p.id ? cell.usedSecond : 0), 0)
    return calls * spec.monthlyInputs > total * p.capacity
  })
}

/** The best route for a goal. With `chosenByHand`, everything is worked out for that route instead. */
export function optimize(spec: Spec, cases: readonly CaseRecord[], goal: Goal, chosenByHand?: Routes): Found {
  // The set-aside inputs never get this far, so they can't influence the choice.
  const training = cases.filter((c) => c.split === 'training')
  const routes = routesFor(goal)
  const groups = bySegment(spec, training)
  const table = groups.map((list) => routes.map((route) => replay(list, route)))
  const total = training.length
  const name = (id: string) => spec.providers.find((p) => p.id === id)!.name

  // Enumerate small spaces exactly. At 25 providers even two-call routes
  // have 625 choices per segment. Never allocate their Cartesian product.
  const combinations = routes.length ** groups.length, bounded = combinations > 60_000
  const candidates: number[][] = [], indices = new Map<string, number>()
  const index = (pick: number[]) => {
    if (!bounded) return pick.reduce((sum, r, i) => sum + r * routes.length ** i, 0)
    const key = pick.join(',')
    if (!indices.has(key)) { indices.set(key, candidates.length); candidates.push(pick) }
    return indices.get(key)!
  }
  const uniforms = routes.map((_, r) => index(groups.map(() => r)))
  if (bounded) {
    // Keep every uniform policy and vary one segment at a time around
    // inexpensive, high-coverage and locally feasible policies.
    for (const mode of ['cost', 'quality', 'target']) {
      const seed = table.map(row => {
        const score = row.map(cell => {
          const ok = cell.usable >= cell.inputs * goal.minUsable &&
            (!goal.deadlineMs || within(cell.times, goal.deadlineMs) >= ON_TIME * cell.inputs) &&
            (goal.maxCostPer1k == null || cell.micros * 1000 <= toMicros(goal.maxCostPer1k) * cell.inputs)
          return { ...cell, miss: mode === 'target' && !ok ? 1 : 0 }
        })
        return routes.map((_, r) => r).sort((a, b) => score[a].miss - score[b].miss ||
          (mode === 'quality' ? score[b].usable - score[a].usable : score[a].micros - score[b].micros) ||
          score[b].usable - score[a].usable || score[a].micros - score[b].micros)[0]
      })
      for (let s = 0; s < seed.length; s++) for (let r = 0; r < routes.length; r++) {
        const pick = seed.slice()
        pick[s] = r
        index(pick)
      }
    }
  }
  const manual = chosenByHand && spec.segments.map(s => routes.findIndex(r =>
    r.first === chosenByHand[s.id]?.first && r.then === chosenByHand[s.id]?.then))
  if (manual?.includes(-1)) throw new RangeError('This route uses a provider or a second call the goal does not allow.')
  const byHand = manual && index(manual)
  const size = bounded ? candidates.length : combinations
  const usable = new Int32Array(size), micros = new Float64Array(size)
  const over = new Uint8Array(size)
  const each = (visit: (choice: number, pick: number[]) => void) => {
    if (bounded) return candidates.forEach((pick, id) => visit(id, pick))
    const pick = groups.map(() => 0)
    for (let choice = 0; choice < size; choice++) {
      visit(choice, pick)
      for (let s = 0; s < pick.length; s++) { if (++pick[s] < routes.length) break; pick[s] = 0 }
    }
  }
  each((choice, pick) => pick.forEach((r, s) => { usable[choice] += table[s][r].usable; micros[choice] += table[s][r].micros }))
  if (spec.providers.some(p => p.capacity != null)) each((choice, pick) => {
    over[choice] = +exceedsCapacity(spec, pick.map((r,s) => table[s][r]), pick.map(r => routes[r]))
  })
  const onTimeAt = (limit: number) => {
    const cells = table.map((row) => row.map((r) => within(r.times, limit)))
    const count = new Int32Array(size)
    each((choice, pick) => pick.forEach((r, s) => { count[choice] += cells[s][r] }))
    return count
  }
  const digits = (choice: number) => bounded ? candidates[choice] : groups.map((_, s) => Math.floor(choice / routes.length ** s) % routes.length)
  const describe = (choice: number): Candidate => {
    const pick = digits(choice)
    const measured = toMeasured(merge(pick.map((r, s) => table[s][r])), goal, spec.monthlyInputs)
    const ids = pick.map((r) => routeId(routes[r]))
    const misses = missesOf(measured, goal)
    if (over[choice]) misses.push('capacity')
    return { id: ids.join('|'), routes: Object.fromEntries(spec.segments.map((s, i) => [s.id, routes[pick[i]]])), measured, misses }
  }
  const calls = (choice: number) => digits(choice).reduce((n, r) => n + (routes[r].then ? 2 : 1), 0)

  const needUsable = goal.minUsable * total - 1e-9
  const maxMicros = goal.maxCostPer1k === null ? Infinity : (toMicros(goal.maxCostPer1k) / 1000) * total + 1e-6
  const needOnTime = ON_TIME * total - 1e-9
  const onTime = goal.deadlineMs ? onTimeAt(goal.deadlineMs) : null
  const cheaper = (a: number, b: number) => micros[a] - micros[b] || usable[b] - usable[a] || calls(a) - calls(b)
  const better = (a: number, b: number) => usable[b] - usable[a] || micros[a] - micros[b] || calls(a) - calls(b)
  /** The best choice under some limits. Any limit can be lifted to see what it costs. */
  const pickBest = (order: typeof cheaper, limits: { usable?: boolean; cost?: boolean; time?: Int32Array | null }) => {
    let best = -1
    for (let c = 0; c < size; c++) {
      if (over[c]) continue
      if (limits.usable && usable[c] < needUsable) continue
      if (limits.cost && micros[c] > maxMicros) continue
      if (limits.time && limits.time[c] < needOnTime) continue
      if (best < 0 || order(c, best) < 0) best = c
    }
    return best
  }

  const order = goal.objective === 'cost' ? cheaper : better
  const chosen = byHand ?? pickBest(order, { usable: true, cost: true, time: onTime })
  // Nothing fits: show the most usable choice that keeps to the money and time limits.
  let shown = chosen
  if (shown < 0) shown = pickBest(better, { cost: true, time: onTime })
  if (shown < 0) shown = pickBest(better, {})
  if (shown < 0) shown = 0

  const nearest: Found['nearest'] = []
  if (chosen < 0) {
    const relaxed = pickBest(better, { cost: true, time: onTime })
    if (relaxed >= 0 && usable[relaxed]) nearest.push({ change: 'usable', value: Math.floor((usable[relaxed] / total) * 1000) / 1000, candidate: describe(relaxed) })
    const paid = goal.maxCostPer1k === null ? -1 : pickBest(cheaper, { usable: true, time: onTime })
    if (paid >= 0) nearest.push({ change: 'cost', value: Math.ceil(toUsd((micros[paid] / total) * 1000) * 100 - 1e-9) / 100, candidate: describe(paid) })
    if (goal.deadlineMs) {
      const fits = (limit: number) => pickBest(cheaper, { usable: true, cost: true, time: onTimeAt(limit) })
      const longest = Math.ceil(Math.max(0, ...table.flat().map((r) => r.times.at(-1) ?? 0)) / 50)
      let lo = Math.ceil(goal.deadlineMs / 50), hi = longest
      if (hi > lo && fits(hi * 50) >= 0) {
        while (lo < hi) { const mid = (lo + hi) >> 1; if (fits(mid * 50) >= 0) hi = mid; else lo = mid + 1 }
        nearest.push({ change: 'deadline', value: hi * 50, candidate: describe(fits(hi * 50)) })
      }
    }
  }

  // Cheapest first, keeping only choices that improve on everything cheaper.
  const sorted = Array.from({ length: size }, (_, c) => c).sort(cheaper)
  const frontier: number[] = []
  for (const c of sorted) if (!frontier.length || usable[c] > usable[frontier.at(-1)!]) frontier.push(c)
  const onFrontier = new Set(frontier)
  const spots = new Map<string, [number, number]>()
  for (const c of sorted) if (!onFrontier.has(c)) {
    const cost = Math.round((toUsd(micros[c]) / Math.max(1, total)) * 1e4) / 10
    const spot: [number, number] = [cost, usable[c] / Math.max(1, total)]
    spots.set(`${cost}|${Math.round(spot[1] * 200)}`, spot)
  }
  const all = [...spots.values()], every = Math.max(1, Math.ceil(all.length / 400))

  const best = describe(shown), pick = digits(shown)
  const thin = groups.some((g) => g.length < MIN_SEGMENT)
  const segments = spec.segments.map((s, i): SegmentPlan => {
    const route = routes[pick[i]], cell = table[i][pick[i]]
    const alone = table[i][routes.findIndex((r) => r.first === route.first && !r.then)]
    const pct = (n: number) => `${Math.round((n / Math.max(1, cell.inputs)) * 100)}%`
    const reason = groups[i].length < MIN_SEGMENT ? `Only ${groups[i].length} inputs here, which is too few to choose a route.`
      : route.then ? `${name(route.first)} alone gives ${pct(alone.usable)}. Calling ${name(route.then)} when it fails the checks brings that to ${pct(cell.usable)}.`
      : byHand !== undefined ? `${name(route.first)} alone gives ${pct(cell.usable)}.`
      : `${name(route.first)} alone gives ${pct(cell.usable)}. ${goal.maxCalls === 1 ? 'Second calls are turned off.' : 'A second call isn’t needed to meet the goal.'}`
    return {
      segmentId: s.id, inputs: cell.inputs, route, reason,
      measured: toMeasured(cell, goal, Math.round(spec.monthlyInputs * (cell.inputs / Math.max(1, total)))),
      fallback: route.then ? rate(cell.usedSecond, cell.inputs) : null,
    }
  })
  const uniform = uniforms.map(describe)
  const warnings: string[] = []
  if (bounded) warnings.push('This search compares every uniform route and a selection of segment combinations. Other combinations may perform better or meet limits these missed.')
  if (thin) warnings.push('At least one segment has too few inputs to choose a route for it. Add more inputs, or merge segments.')
  if (!spec.holdout) warnings.push('No inputs were set aside, so this route can’t be tested on unseen ones.')

  return {
    goal, best, segments, nearest, uniform, warnings,
    status: thin ? 'not_enough_data' : chosen < 0 || (byHand !== undefined && best.misses.length) ? 'no_route' : 'route_found',
    frontier: frontier.filter((c) => usable[c] > 0 || frontier.length === 1).map(describe),
    others: all.filter((_, i) => i % every === 0),
    compared: size,
  }
}
