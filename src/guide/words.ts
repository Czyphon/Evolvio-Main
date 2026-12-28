// The same facts as the technical view, in words that need no background. Nothing here rounds in a result's favor.

import type { Evaluation, Measured, Rate, Route, SegmentPlan, Spec } from '../backend/contract.ts'
import { num, share, usd } from '../format.ts'

/** "96 out of 100", rounded down. Small samples keep their own numbers, so they don't sound surer than they are. */
export const outOf = (r: Rate) => (!r.of ? 'not measured' : r.count === r.of ? `all ${num(r.of)}` : r.of < 100 ? `${num(r.count)} out of ${num(r.of)}` : `${Math.floor(share(r) * 100)} out of 100`)
export const hundred = (n: number) => `${Math.floor(n * 100 + 1e-9)} out of 100`
export const seconds = (ms: number | null) => (ms === null ? 'Not measured' : ms < 1000 ? 'Under a second' : `About ${(ms / 1000).toFixed(1)} seconds`)
export const wait = (s: number) => (s < 50 ? 'less than a minute' : s < 90 ? 'about a minute' : `about ${Math.round(s / 60)} minutes`)
export const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)
export const cost = (n: number) => (n === 0 ? 'Nothing' : n < 0.01 ? 'Less than a cent' : usd(n))

export const nameIn = (spec: Spec) => (id: string) => spec.providers.find((p) => p.id === id)?.name ?? id
export const sameEverywhere = (segments: SegmentPlan[]) => segments.every((s) => s.route.first === segments[0].route.first && s.route.then === segments[0].route.then)
export function advice(route: Route, name: (id: string) => string) {
  return route.then ? `Ask ${name(route.first)} first, and ${name(route.then)} when it can’t answer` : `Use ${name(route.first)}`
}
/** What the inputs were split by, when that is a word people use. */
export const grouping = (spec: Spec) => (spec.segmentBy && !/segment/i.test(spec.segmentBy) ? spec.segmentBy : 'group')
/** Whether answers were compared with known ones, or only looked at for gaps. */
export const verb = (spec: Spec) => (spec.acceptance === 'checks_and_truth' ? 'right' : 'answered')
export const figures = (m: Measured, spec: Spec): [string, string][] => [
  [spec.acceptance === 'checks_and_truth' ? 'Right' : 'Answered', outOf(m.usable)],
  [`Cost for ${num(spec.monthlyInputs)} a month`, cost(m.monthlyCost)],
  ['Wait for an answer', seconds(m.p95Ms)],
]

/** One line on where a plan stands, for lists and headings. */
export const STANDING: Record<Evaluation['result'], string> = {
  ready: 'Waiting for your go-ahead', running: 'Testing now', stopped: 'Stopped early', failed: 'Something went wrong', route_found: 'I have an answer', untested: 'Ready for a double-check',
  no_route: 'None are good enough yet', not_enough_data: 'Not enough to be sure', holds: 'Done, and double-checked', missed: 'The answer didn’t hold up',
}

const KEY = 'evolvio.guided'
/** Plans started here. The agent only finishes those by itself, and never one someone is working on in the technical view. */
export const mine = {
  has: (id: string) => { try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]).includes(id) } catch { return false } },
  add: (id: string) => { try { localStorage.setItem(KEY, JSON.stringify([id, ...(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[])].slice(0, 200))) } catch { /* They finish with a button instead. */ } },
}
