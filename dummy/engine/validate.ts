// Tests a frozen route on inputs that played no part in choosing it.

import type { Candidate, CaseRecord, Comparison, Goal, Policy, PolicyDocument, Route, SegmentPlan, Spec, Validation } from '../../src/backend/contract.ts'
import { bySegment, exceedsCapacity, missesOf, ON_TIME, replay, replayAll, step, toMeasured, type Routes } from './optimize.ts'
import { bootstrapMean } from './stats.ts'

/** How far under the target the low end of the 95% interval may fall before the result is too weak. */
const SLACK = 0.03
const pct = (n: number) => `${(n * 100).toFixed(1)}%`

/** The best uniform route of a kind on the training inputs: cheapest that meets the goal, else most usable. */
export function bestUniform(uniform: Candidate[], kind: Comparison['kind']) {
  const list = uniform.filter((c) => !!Object.values(c.routes)[0].then === (kind === 'fallback'))
  const met = list.filter((c) => !c.misses.length).sort((a, b) => a.measured.costPer1k - b.measured.costPer1k)
  return met[0] ?? list.sort((a, b) => b.measured.usable.count - a.measured.usable.count)[0]
}

export function validate(spec: Spec, cases: readonly CaseRecord[], routes: Routes, goal: Goal, uniform: Candidate[], at: string): Validation {
  const holdout = cases.filter((c) => c.split === 'holdout')
  const measured = toMeasured(replayAll(spec, holdout, routes), goal, spec.monthlyInputs)
  const own = holdout.map((c) => step(c, routes[c.segmentId]))

  const comparisons = (['single', 'fallback'] as const).flatMap((kind): Comparison[] => {
    const best = bestUniform(uniform, kind)
    if (!best) return []
    const route: Route = Object.values(best.routes)[0]
    const other = holdout.map((c) => step(c, route))
    return [{
      kind, route, metGoal: !best.misses.length,
      measured: toMeasured(replay(holdout, route), goal, spec.monthlyInputs),
      costPer1k: bootstrapMean(own.map((s, i) => (s.micros - other[i].micros) / 1000)),
      usable: bootstrapMean(own.map((s, i) => +s.usable - +other[i].usable)),
    }]
  })

  const misses = missesOf(measured, goal)
  const selected = spec.segments.map(s => routes[s.id])
  const cells = bySegment(spec, holdout).map((list, i) => replay(list, selected[i]))
  if (exceedsCapacity(spec, cells, selected)) misses.push('capacity')
  const { count, of, low } = measured.usable
  const reasons: string[] = []
  if (misses.includes('capacity')) reasons.push('Projected demand exceeds a provider’s monthly capacity.')
  if (misses.includes('usable')) reasons.push(`${pct(count / of)} were usable. The target is ${pct(goal.minUsable)}.`)
  if (misses.includes('cost')) reasons.push(`It cost $${measured.costPer1k.toFixed(2)} per 1,000 inputs. The limit is $${goal.maxCostPer1k!.toFixed(2)}.`)
  if (misses.includes('deadline')) reasons.push(`${pct(measured.onTime!.count / measured.onTime!.of)} were answered in time. It needs ${pct(ON_TIME)}.`)
  const weak = low < goal.minUsable - SLACK || cells.some(c => !c.inputs)
  if (cells.some(c => !c.inputs)) reasons.push('A segment had no holdout observations.')
  if (!misses.length) reasons.push(weak
    ? `${pct(count / of)} were usable, but with only ${of} inputs the real figure could be as low as ${pct(low)}. Test more inputs before relying on it.`
    : `${count} of ${of} unseen inputs were usable. The target is ${pct(goal.minUsable)}.`)
  return {
    at, measured, comparisons, reasons,
    verdict: misses.length ? 'missed' : weak ? 'inconclusive' : 'holds',
    segments: bySegment(spec, holdout).map((list, i) => {
      const { id } = spec.segments[i]
      return { segmentId: id, measured: toMeasured(replay(list, routes[id]), goal, Math.round(spec.monthlyInputs * (list.length / Math.max(1, holdout.length)))) }
    }),
  }
}

const TRIGGER = 'primary_failed_checks'
export function policyDocument(spec: Spec, evaluationId: string, policy: Pick<Policy, 'id' | 'version' | 'runId' | 'status' | 'goal'>, segments: SegmentPlan[], uniform: Candidate[]): PolicyDocument {
  const { goal } = policy
  const fallback = bestUniform(uniform, 'fallback') ?? bestUniform(uniform, 'single')
  const rest = Object.values(fallback.routes)[0]
  const used = new Set([...segments.map((s) => s.route), rest].flatMap((r) => [r.first, r.then]))
  return {
    schema_version: '0.1',
    policy_id: policy.id, policy_version: policy.version, spec_version: spec.version, run_id: policy.runId,
    training_case_set_id: `${evaluationId}:v${spec.version}:training`,
    validation_case_set_id: spec.holdout ? `${evaluationId}:v${spec.version}:holdout` : null,
    eligibility: { requires: Object.keys(spec.preview[0]?.input ?? {}), segment_by: spec.segmentBy },
    default_route: { primary: rest.first, fallback: rest.then },
    segment_rules: segments.map((s) => ({
      predicate: { field: spec.segmentBy, equals: spec.segments.find((x) => x.id === s.segmentId)!.label },
      primary: s.route.first, fallback: s.route.then, trigger: s.route.then ? TRIGGER : null,
    })),
    cost_assumptions: spec.providers.filter((p) => used.has(p.id)).map((p) => ({ provider: p.id, usd_per_call: p.pricePerCall, charges_failures: p.billsFailures })),
    constraints: { objective: goal.objective, min_usable_share: goal.minUsable, max_usd_per_1000: goal.maxCostPer1k, deadline_ms: goal.deadlineMs, max_calls: goal.maxCalls,
      monthly_call_limits: Object.fromEntries(spec.providers.flatMap(p => p.capacity == null ? [] : [[p.id,p.capacity]])) },
    status: policy.status,
    evidence: [`/runs/${policy.runId}`, `/runs/${policy.runId}/cases`],
  }
}
