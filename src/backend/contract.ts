// The contract between this site and any Evolvio backend.
//
// Every response is checked against these schemas before a screen sees it, and the
// types the screens use are derived from them, so the two can't drift apart.
// `npm run generate` writes the same thing as JSON Schema to contract.schema.json.

import { z } from 'zod'

const id = z.string().min(1)
const date = z.iso.datetime({ offset: true })
const count = z.int().nonnegative()
const usd = z.number().nonnegative()
const share = z.number().min(0).max(1)
const scalar = z.union([z.string(), z.number()])

/** `count` out of `of`, with a 95% interval for the share. */
export const Rate = z.object({ count, of: count, low: share, high: share })
export type Rate = z.infer<typeof Rate>

// ---------------------------------------------------------------- What a call can come back as

/** What one HTTP attempt did. */
export const AttemptResult = z.enum(['answered', 'no_match', 'malformed', 'rate_limited', 'timeout', 'unavailable', 'rejected'])
export type AttemptResult = z.infer<typeof AttemptResult>

/** What one provider's answer to one input was worth. Only `usable` counts toward a target. */
export const Outcome = z.enum([
  'usable', 'wrong_value', 'missing_field', 'unverified',
  'no_match', 'malformed', 'rate_limited', 'timeout', 'unavailable', 'rejected',
])
export type Outcome = z.infer<typeof Outcome>

// ---------------------------------------------------------------- Providers

const providerFields = {
  name: z.string().trim().min(1).max(60),
  /** Read-only address with {column} placeholders, such as https://host/companies?domain={domain} */
  endpoint: z.string().min(1).max(500),
  auth: z.enum(['none', 'bearer', 'header', 'query']),
  /** Header or query parameter name. Empty for `none` and `bearer`. */
  authName: z.string().max(60),
  pricePerCall: usd,
  /** Whether calls that return nothing useful are still charged. */
  billsFailures: z.boolean(),
  timeoutMs: z.int().min(100).max(30_000),
  /** Output field id to the place it sits in this provider's response, such as data.name */
  mapping: z.record(z.string(), z.string()),
}
/** `key` goes to the backend once. No response ever contains it. */
export const ProviderDraft = z.object({ ...providerFields, key: z.string().max(500).optional(), /** The kind of data it gives, on a backend that tests more than one. */ workload: z.string().max(60).optional() })
export type ProviderDraft = z.infer<typeof ProviderDraft>

export const Provider = z.object({
  ...providerFields,
  id,
  /** Empty when nobody has said which version it is. */
  apiVersion: z.string(),
  mappingVersion: count,
  intervals: z.array(z.string()).optional(),
  workload: z.string().optional(),
  /** Added by a person, so they can take it away again. */
  own: z.boolean().optional(),
  capacity: count.nullable().optional(),
  credential: z.enum(['set', 'missing', 'not_needed']),
})
export type Provider = z.infer<typeof Provider>

export const TestCallRequest = z.object({
  provider: ProviderDraft,
  input: z.record(z.string(), z.string()),
  /** The fields to read with the mapping. */
  fields: z.array(z.object({ id, kind: z.enum(['text', 'number']) })),
})
export type TestCallRequest = z.infer<typeof TestCallRequest>
export const TestCall = z.object({
  httpStatus: z.int().nullable(),
  result: AttemptResult,
  latencyMs: z.number().nonnegative(),
  cost: usd,
  /** The response as text, cut short if long. */
  body: z.string(),
  /** Every place a value was found, to choose a mapping from. */
  paths: z.array(z.string()),
  /** What the current mapping reads. */
  values: z.record(z.string(), scalar.nullable()),
})
export type TestCall = z.infer<typeof TestCall>

// ---------------------------------------------------------------- Evaluations

export const FieldRule = z.object({
  id,
  label: z.string().min(1),
  kind: z.enum(['text', 'number']),
  required: z.boolean(),
  /** How a value is compared with the known answer. `any` only needs a value to be there. */
  compare: z.enum(['exact', 'within', 'any']),
  /** For `within`: how far off a number may be, as a share. */
  tolerance: share,
})
export type FieldRule = z.infer<typeof FieldRule>

export const Goal = z.object({
  /** `cost`: cheapest route that reaches the target. `quality`: most usable results within the limits. */
  objective: z.enum(['cost', 'quality']),
  minUsable: share,
  maxCostPer1k: usd.nullable(),
  /** 95% of inputs must be answered within this time, counting both calls. */
  deadlineMs: z.int().positive().nullable(),
  allowed: z.array(id).min(1),
  maxCalls: z.union([z.literal(1), z.literal(2)]),
})
export type Goal = z.infer<typeof Goal>

export const Acceptance = z.enum(['checks', 'checks_and_truth'])
export type Acceptance = z.infer<typeof Acceptance>

export const NewCase = z.object({
  id,
  input: z.record(z.string(), z.string()),
  segment: z.string().min(1),
  /** When the input was recorded. Needed to split by time. */
  at: z.string().nullable(),
  /** Known answers by field id, or null. */
  truth: z.record(z.string(), scalar).nullable(),
})
export type NewCase = z.infer<typeof NewCase>

export const NewEvaluation = z.object({
  name: z.string().trim().min(1).max(80),
  useCase: z.string().max(300),
  providerIds: z.array(id).min(2),
  fields: z.array(FieldRule).min(1),
  acceptance: Acceptance,
  segmentBy: z.string().nullable(),
  monthlyInputs: count,
  goal: Goal,
  /** Share of inputs set aside to test the chosen route. */
  holdoutShare: z.number().min(0).max(0.5),
  splitBy: z.enum(['entity', 'time']),
  cases: z.array(NewCase).min(1),
})
export type NewEvaluation = z.infer<typeof NewEvaluation>

export const Segment = z.object({ id, label: z.string(), inputs: count, training: count, holdout: count })
export type Segment = z.infer<typeof Segment>

/** Frozen when the evaluation is created. Changing anything means a new version. */
export const Spec = z.object({
  version: count,
  frozenAt: date,
  name: z.string(),
  useCase: z.string(),
  providers: z.array(Provider).min(1),
  fields: z.array(FieldRule),
  acceptance: Acceptance,
  segmentBy: z.string().nullable(),
  segments: z.array(Segment).min(1),
  monthlyInputs: count,
  goal: Goal,
  splitBy: z.enum(['entity', 'time']),
  inputs: count,
  training: count,
  holdout: count,
  duplicatesRemoved: count,
  withoutTruth: count,
  /** The most a full run can cost if every call is charged once. */
  estimate: z.object({ calls: count, usd }),
  preview: z.array(NewCase),
})
export type Spec = z.infer<typeof Spec>

export const RunProgress = z.object({
  activity: z.string().optional(),
  callsDone: count,
  callsTotal: count,
  spend: usd,
  providers: z.array(z.object({ providerId: id, done: count, total: count, usable: count })),
})
export type RunProgress = z.infer<typeof RunProgress>

// ---------------------------------------------------------------- Benchmark

export const ProviderMetrics = z.object({
  providerId: id,
  usable: Rate,
  /** Gave a readable answer with every required field, right or wrong. */
  coverage: Rate,
  /** Of the values that could be checked against a known answer, how many were right. */
  accuracy: Rate,
  fields: z.array(z.object({ fieldId: id, filled: Rate, correct: Rate })),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  /** [milliseconds, share of all inputs answered by then], rising. */
  answeredBy: z.array(z.tuple([z.number(), share])),
  outcomes: z.partialRecord(Outcome, count),
  calls: count,
  retries: count,
  spend: usd,
  costPerUsable: usd.nullable(),
  segments: z.array(z.object({ segmentId: id, usable: Rate })),
})
export type ProviderMetrics = z.infer<typeof ProviderMetrics>

export const Benchmark = z.object({
  /** `sample`: made-up answers. `measured`: a real provider was called. */
  provenance: z.enum(['sample', 'measured']),
  /** Inputs every provider was measured on. Set-aside inputs are never included. */
  inputs: count,
  setAside: count,
  providers: z.array(ProviderMetrics),
  /** When `first` fails the checks, how often `then` has a usable result for the same input. */
  recovery: z.array(z.object({ first: id, then: id, usable: Rate, calls: count.optional(), spendMicros: count.optional() })),
  checks: z.array(z.object({ id, label: z.string(), results: z.array(z.object({ providerId: id, passed: Rate })) })),
  warnings: z.array(z.string()),
})
export type Benchmark = z.infer<typeof Benchmark>

export const RunStatus = z.enum(['queued', 'running', 'done', 'stopped', 'failed'])
export type RunStatus = z.infer<typeof RunStatus>

export const Run = z.object({
  id,
  evaluationId: id,
  specVersion: count,
  status: RunStatus,
  /** Set when stopped. */
  stopReason: z.enum(['cancelled', 'spend_cap', 'call_cap']).nullable(),
  callCap: count.optional(),
  spendCap: usd,
  startedAt: date,
  finishedAt: date.nullable(),
  progress: RunProgress,
  /** Set when done. May be set when stopped, from the inputs that finished. */
  benchmark: Benchmark.nullable(),
  /** Set when failed: what went wrong, in words a user can act on. */
  error: z.string().nullable(),
}).refine((r) => r.status !== 'done' || r.benchmark, { path: ['benchmark'], message: 'must be set when the status is done' })
  .refine((r) => r.status !== 'failed' || r.error, { path: ['error'], message: 'must be set when the status is failed' })
export type Run = z.infer<typeof Run>

// ---------------------------------------------------------------- Test cases

export const Attempt = z.object({
  at: date,
  httpStatus: z.int().nullable(),
  result: AttemptResult,
  latencyMs: z.number().nonnegative(),
  cost: usd,
})
export type Attempt = z.infer<typeof Attempt>

export const Observation = z.object({
  providerId: id,
  outcome: Outcome,
  /** Whether it passes the checks that also work in production, without knowing the answer.
   *  This, and never the known answer, decides whether a second provider is called. */
  passedChecks: z.boolean(),
  values: z.record(z.string(), scalar.nullable()),
  wrong: z.array(z.string()),
  missing: z.array(z.string()),
  /** All attempts together. */
  latencyMs: z.number().nonnegative(),
  cost: usd,
  attempts: z.array(Attempt).min(1),
})
export type Observation = z.infer<typeof Observation>

export const CaseRecord = z.object({
  id,
  segmentId: id,
  split: z.enum(['training', 'holdout']),
  input: z.record(z.string(), z.string()),
  truth: z.record(z.string(), scalar).nullable(),
  observations: z.array(Observation),
})
export type CaseRecord = z.infer<typeof CaseRecord>
/** `withheld` counts set-aside inputs that stay hidden until a frozen route is tested on them. */
export const Cases = z.object({ cases: z.array(CaseRecord), withheld: count })
export type Cases = z.infer<typeof Cases>

// ---------------------------------------------------------------- Routes

export const Route = z.object({ first: id, then: id.nullable() })
export type Route = z.infer<typeof Route>

export const Measured = z.object({
  usable: Rate,
  costPer1k: usd,
  costPerUsable: usd.nullable(),
  p95Ms: z.number().nullable(),
  /** Share of inputs answered within the deadline, when there is one. */
  onTime: Rate.nullable(),
  /** An estimate: cost per input times the expected monthly volume. */
  monthlyCost: usd,
})
export type Measured = z.infer<typeof Measured>

export const Limit = z.enum(['usable', 'cost', 'deadline', 'capacity'])
export type Limit = z.infer<typeof Limit>

export const Candidate = z.object({
  id,
  /** Segment id to route. */
  routes: z.record(z.string(), Route),
  measured: Measured,
  /** Limits of the goal this misses. Empty means it meets the goal. */
  misses: z.array(Limit),
})
export type Candidate = z.infer<typeof Candidate>

export const SegmentPlan = z.object({
  segmentId: id,
  inputs: count,
  route: Route,
  measured: Measured,
  /** How often the second provider was needed. */
  fallback: Rate.nullable(),
  reason: z.string(),
})
export type SegmentPlan = z.infer<typeof SegmentPlan>

export const PolicyStatus = z.enum(['untested', 'holds', 'missed', 'inconclusive'])
export type PolicyStatus = z.infer<typeof PolicyStatus>

/** What a customer downloads and deploys themselves. Field names follow the product brief. */
export const PolicyDocument = z.object({
  schema_version: z.string(),
  policy_id: id,
  policy_version: count,
  spec_version: count,
  run_id: id,
  training_case_set_id: id,
  validation_case_set_id: id.nullable(),
  eligibility: z.object({ requires: z.array(z.string()), segment_by: z.string().nullable() }),
  default_route: z.object({ primary: z.string(), fallback: z.string().nullable() }),
  segment_rules: z.array(z.object({
    predicate: z.object({ field: z.string().nullable(), equals: z.string() }),
    primary: z.string(),
    fallback: z.string().nullable(),
    trigger: z.string().nullable(),
  })),
  cost_assumptions: z.array(z.object({ provider: z.string(), usd_per_call: usd, charges_failures: z.boolean() })),
  constraints: z.object({
    monthly_call_limits: z.record(z.string(), count).optional(),
    objective: z.string(), min_usable_share: share, max_usd_per_1000: usd.nullable(), deadline_ms: z.number().nullable(), max_calls: count,
  }),
  status: PolicyStatus,
  evidence: z.array(z.string()),
})
export type PolicyDocument = z.infer<typeof PolicyDocument>

const Delta = z.object({ value: z.number(), low: z.number(), high: z.number() })
export const Comparison = z.object({
  kind: z.enum(['single', 'fallback']),
  route: Route,
  /** Whether it met the goal on the inputs the route was chosen from. */
  metGoal: z.boolean(),
  measured: Measured,
  /** The route minus this one, on the same inputs, with 95% intervals. */
  costPer1k: Delta,
  usable: Delta,
})
export type Comparison = z.infer<typeof Comparison>

export const Validation = z.object({
  at: date,
  verdict: z.enum(['holds', 'missed', 'inconclusive']),
  reasons: z.array(z.string()).min(1),
  measured: Measured,
  segments: z.array(z.object({ segmentId: id, measured: Measured })),
  comparisons: z.array(Comparison),
})
export type Validation = z.infer<typeof Validation>

export const Policy = z.object({
  id,
  version: count,
  evaluationId: id,
  runId: id,
  createdAt: date,
  status: PolicyStatus,
  goal: Goal,
  /** On the inputs it was chosen from. */
  measured: Measured,
  segments: z.array(SegmentPlan),
  validation: Validation.nullable(),
  document: PolicyDocument,
}).refine((p) => (p.status === 'untested') === !p.validation && (!p.validation || p.validation.verdict === p.status),
  { path: ['status'], message: 'must match the validation' })
export type Policy = z.infer<typeof Policy>

export const OptimizeRequest = z.object({
  goal: Goal, /** Freeze the result as a new policy version. */ save: z.boolean(),
  /** Segment id to route, chosen by hand. The answer is then about this choice, whatever else is better. */
  routes: z.record(z.string(), Route).optional(),
})
export type OptimizeRequest = z.infer<typeof OptimizeRequest>

export const Optimization = z.object({
  runId: id,
  goal: Goal,
  status: z.enum(['route_found', 'no_route', 'not_enough_data']),
  /** The recommendation, or the closest one when nothing meets the goal. */
  best: Candidate,
  segments: z.array(SegmentPlan),
  /** Choices where nothing is both cheaper and better, cheapest first. */
  frontier: z.array(Candidate).min(1),
  /** Everything else that was compared, as [cost per 1,000, usable share]. May be thinned out. */
  others: z.array(z.tuple([usd, share])),
  /** One route for every input: each provider alone and each ordered pair. */
  uniform: z.array(Candidate),
  /** For `no_route`: single changes to the goal that would make it reachable. */
  nearest: z.array(z.object({ change: Limit, value: z.number(), candidate: Candidate })),
  compared: count,
  warnings: z.array(z.string()),
  /** Set when `save` was true and a route was found. */
  policy: Policy.nullable(),
})
export type Optimization = z.infer<typeof Optimization>

// ---------------------------------------------------------------- Providers benchmarked after the run

/** What is known about a run once more providers have answered the same inputs. The run itself never changes. */
export const Additions = z.object({
  /** Finished, in the order they were added. */
  providers: z.array(Provider),
  /** The one going on now. */
  running: Run.nullable(),
  /** The run's own providers and the added ones, on the same training inputs. Null while the first of them is still running. */
  benchmark: Benchmark.nullable(),
  /** Training inputs with every answer. Set-aside ones are never included. */
  cases: z.array(CaseRecord),
})
export type Additions = z.infer<typeof Additions>

// ---------------------------------------------------------------- Evaluation, as a whole

export const Result = z.enum(['ready', 'running', 'stopped', 'failed', 'route_found', 'no_route', 'not_enough_data', 'untested', 'holds', 'missed'])
export type Result = z.infer<typeof Result>

export const EvaluationSummary = z.object({
  id,
  name: z.string(),
  createdAt: date,
  result: Result,
  /** One sentence on where it stands. */
  headline: z.string(),
  providers: z.array(z.object({ id, name: z.string() })),
  inputs: count,
  spend: usd.nullable(),
})
export type EvaluationSummary = z.infer<typeof EvaluationSummary>

export const Evaluation = z.object({
  id,
  projectId: id,
  createdAt: date,
  result: Result,
  spec: Spec,
  runId: id.nullable(),
  /** Newest first. */
  policies: z.array(z.object({ id, version: count, status: PolicyStatus, createdAt: date })),
})
export type Evaluation = z.infer<typeof Evaluation>

const TierPlan = z.object({
  name: z.string(), monthlyUSD: count, providers: count, components: count, connections: count,
  inputs: count, segments: count, rehearsal: count, testItems: count, agentRequests: count, restricted: z.array(z.string()),
})
export type TierPlan = z.infer<typeof TierPlan>
export const Subscription = z.object({
  tier: z.enum(['free', 'pro']), plans: z.object({ free: TierPlan, pro: TierPlan }), agentUsed: count, date: z.string(),
})
export type Subscription = z.infer<typeof Subscription>

export const Info = z.object({
  subscription: Subscription.optional(),
  name: z.string(),
  version: z.string(),
  /** True when every provider behind this backend is fake. The site says so on every screen. */
  fake: z.boolean(),
  projects: z.array(z.object({ id, name: z.string() })).min(1),
  limits: z.object({ providers: count, segments: count, inputs: count }),
  /** Whether people can add an API that isn't in the catalog. */
  ownApis: z.boolean().optional(),
})
export type Info = z.infer<typeof Info>

// ---------------------------------------------------------------- The adapter interface

/** The only thing the screens know about a backend. */
export interface Backend {
  kind: 'sample' | 'http'
  info(signal?: AbortSignal): Promise<Info>
  listProviders(signal?: AbortSignal): Promise<Provider[]>
  addProvider(draft: ProviderDraft): Promise<Provider>
  testCall(request: TestCallRequest): Promise<TestCall>
  /** Newest first. */
  listEvaluations(projectId: string, signal?: AbortSignal): Promise<EvaluationSummary[]>
  createEvaluation(projectId: string, request: NewEvaluation): Promise<Evaluation>
  getEvaluation(id: string, signal?: AbortSignal): Promise<Evaluation>
  /** Starts paid calls. `spendCap` is the most the user agreed to spend. */
  startRun(evaluationId: string, spendCap: number, callCap?: number): Promise<Run>
  getRun(id: string, signal?: AbortSignal): Promise<Run>
  cancelRun(id: string): Promise<Run>
  getCases(runId: string, signal?: AbortSignal): Promise<Cases>
  optimize(runId: string, request: OptimizeRequest, signal?: AbortSignal): Promise<Optimization>
  getPolicy(id: string, signal?: AbortSignal): Promise<Policy>
  getAdditions(runId: string, signal?: AbortSignal): Promise<Additions>
  /** Starts paid calls to one more provider, with exactly the inputs a finished run used. */
  addToRun(runId: string, providerId: string, spendCap: number, callCap?: number): Promise<Run>
  /** Starts paid calls to one provider on ordinary sample inputs, for a workflow with no run behind it. */
  benchmarkAlone(providerId: string, spendCap: number, callCap?: number): Promise<Run>
  /** A new evaluation from answers that were already recorded. Calls nobody. */
  branch(runId: string, providerIds: string[]): Promise<Evaluation>
  /** Tests a frozen route on the set-aside inputs. */
  validatePolicy(id: string): Promise<Policy>
}

/** An error whose message is safe and useful to show. */
export class BackendError extends Error {
  readonly code: 'not_found' | 'refused' | 'unreachable' | 'bad_response'
  constructor(message: string, code: BackendError['code']) {
    super(message)
    this.code = code
  }
}

export const isActive = (status: RunStatus) => status === 'queued' || status === 'running'
