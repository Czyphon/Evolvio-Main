// What a route wired by hand would have done. Recorded answers are replayed. A provider without them only counts as the estimate someone gave it.

import type { CaseRecord, Goal, Limit, Measured, Provider, Spec } from '../../src/backend/contract.ts'
import { bySegment, exceedsCapacity, missesOf, replay, toMeasured, type Routes } from './optimize.ts'
import { rate, toMicros, toUsd } from './stats.ts'

export interface Tried {
  measured: Measured
  misses: Limit[]
  /** Per segment, how many need the second call. Null when that is a guess. */
  second: Record<string, number | null>
  /** Providers whose share of this is an estimate. Empty means every number was measured. */
  guessed: string[]
}

/** `guesses` holds the share of answers that would pass, for providers with no benchmark or whose benchmark is being ignored. */
export function tryRoute(spec: Spec, providers: Provider[], cases: readonly CaseRecord[], routes: Routes, goal: Goal, guesses: Record<string, number>): Tried {
  const price = (id: string) => toMicros(providers.find((p) => p.id === id)?.pricePerCall ?? 0), seen = (c: CaseRecord, id: string) => c.observations.find((o) => o.providerId === id)
  const guessed = new Set<string>(), second: Tried['second'] = {}, groups = bySegment(spec, cases), exact: Parameters<typeof exceedsCapacity>[1] = []
  let usable = 0, micros = 0, inputs = 0
  const times: number[] = []
  spec.segments.forEach((s, i) => {
    const list = groups[i], { first, then } = routes[s.id], n = list.length, guess = (id: string | null) => id !== null && id in guesses
    inputs += n
    if (!guess(first) && !guess(then)) {
      const r = replay(list, { first, then })
      usable += r.usable; micros += r.micros; times.push(...r.times)
      second[s.id] = then ? r.usedSecond : null
      exact.push(r)
      return
    }
    for (const id of [first, then]) if (guess(id)) guessed.add(id!)
    // Which inputs a guessed provider would fail is unknown, so the other one counts at its usual rate for the segment.
    const good = (id: string, on: readonly CaseRecord[]) => (guess(id) ? guesses[id] : on.filter((c) => seen(c, id)?.outcome === 'usable').length / Math.max(1, on.length))
    const each = (id: string, on: readonly CaseRecord[]) => (guess(id) ? price(id) : on.reduce((sum, c) => sum + toMicros(seen(c, id)?.cost ?? 0), 0) / Math.max(1, on.length))
    const failed = guess(first) ? undefined : list.filter((c) => !seen(c, first)?.passedChecks), left = then === null ? 0 : failed ? failed.length : n * (1 - guesses[first])
    usable += n * good(first, list) + (then === null ? 0 : left * good(then, failed ?? list))
    micros += n * each(first, list) + (then === null ? 0 : left * each(then, failed ?? list))
    second[s.id] = then && failed ? left : null
    exact.push({ inputs: n, usable: 0, micros: 0, usedSecond: left, times: [] })
  })
  const whole = guessed.size === 0, sorted = times.sort((a, b) => a - b)
  const measured: Measured = whole ? toMeasured({ inputs, usable, micros, usedSecond: 0, times: sorted }, goal, spec.monthlyInputs) : {
    usable: rate(Math.min(inputs, Math.round(usable)), inputs), costPer1k: toUsd((micros / Math.max(1, inputs)) * 1000), costPerUsable: usable ? toUsd(micros / usable) : null,
    p95Ms: null, onTime: null, monthlyCost: toUsd((micros / Math.max(1, inputs)) * spec.monthlyInputs),
  }
  const misses = missesOf(measured, goal)
  if (exceedsCapacity({ ...spec, providers }, exact, spec.segments.map((s) => routes[s.id]))) misses.push('capacity')
  return { measured, misses, second, guessed: [...guessed] }
}
