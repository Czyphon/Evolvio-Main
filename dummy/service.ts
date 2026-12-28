// A stand-in for the real backend. It keeps everything in memory and follows the same contract.
// The sample adapter runs it inside the browser; dummy/server puts it behind HTTP.

import {
  BackendError, isActive, NewEvaluation, ProviderDraft,
  type Additions, type Benchmark, type CaseRecord, type Cases, type Evaluation, type EvaluationSummary, type Goal, type Info, type NewCase,
  type Observation, type Optimization, type OptimizeRequest, type Policy, type Provider, type Result, type Run, type RunStatus, type Spec, type TestCall, type TestCallRequest,
} from '../src/backend/contract.ts'
import { measure } from './engine/benchmark.ts'
import { chargeFor, mapValues, pathsIn, readAttempt, type RawResponse } from './engine/judge.ts'
import { optimize, routeId, type Found } from './engine/optimize.ts'
import { shuffle, toMicros, toUsd } from './engine/stats.ts'
import { policyDocument, validate } from './engine/validate.ts'
import { simulate, type Finished, type Job, type Request, type StoredCase } from './runner.ts'
import { SEEDS } from './seeds.ts'
import { answer, COMPANIES, fakeFor, seedProviders, toCase } from './world.ts'
import { STANDARD_FIELDS } from '../src/fields.ts'

export const LIMITS = { providers: 3, segments: 5, inputs: 1000 }
export const PROJECT = { id: 'customer-data', name: 'Customer data' }
/** How long a simulated run takes on screen. */
const RUN_MS = 9000
/** Inputs for a provider that is benchmarked without an evaluation. */
const ALONE = 200

interface StoredEvaluation { id: string; createdAt: string; spec: Spec; cases: StoredCase[]; runId: string | null; policies: Policy[]; /** Holds one provider for a workflow or a finished run, so it isn't listed. */ aside?: { base: string | null } }
interface StoredRun {
  id: string; evaluationId: string; spendCap: number; startedAt: number; finishedAt: number | null
  status: RunStatus; stopReason: Run['stopReason']; error: string | null
  observed: Map<string, Observation[]>; done: number; micros: number
  /** Set while real calls are going out. */
  live?: { stop: () => Promise<void> }
  /** Its answers were recorded by another run and the ones added to it. */
  copied?: { from: string; providers: string[] }
}
/** What the sample adapter keeps so a reload doesn't lose work. Answers are worked out again. */
interface Saved {
  providers: Provider[]
  evaluations: StoredEvaluation[]
  runs: Pick<StoredRun, 'id' | 'evaluationId' | 'spendCap' | 'startedAt' | 'finishedAt' | 'stopReason' | 'copied'>[]
}

export interface LiveRunner {
  call(request: Request, key: string | undefined): Promise<RawResponse>
  start(job: Job, keys: Map<string, string>, onFinished: (f: Finished) => void): { ended: Promise<'done' | 'spend_cap' | 'cancelled'>; stop: () => void }
}
export interface Options {
  now?: () => number
  /** Where the fake provider APIs live. */
  host: string
  /** Makes real HTTP calls. Without it, answers come straight from the made-up world. */
  live?: LiveRunner
  storage?: Pick<Storage, 'getItem' | 'setItem'>
}

const refuse = (message: string): never => { throw new BackendError(message, 'refused') }
const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (n: number) => `${(n * 100).toFixed(1).replace('.0', '')}%`
const KEY = 'evolvio.sample'

export function createService({ now = Date.now, host, live, storage }: Options) {
  const providers = new Map(seedProviders(host).map((p) => [p.id, p]))
  /** Kept apart from everything that can be sent back. */
  const keys = new Map([...providers.keys()].map((id) => [id, 'fake-key']))
  const evaluations = new Map<string, StoredEvaluation>()
  const runs = new Map<string, StoredRun>()
  const seeded = new Set([...providers.keys()])
  const measured = new WeakMap<StoredRun, Benchmark>()
  const found = new WeakMap<StoredRun, Map<string, Found>>()
  let serial = 0
  const newId = (kind: string) => `${kind}-${now().toString(36)}${(++serial).toString(36)}`

  // ---------------------------------------------------------------- Made-up answers

  /** A provider's own answer, cut off at its timeout like a real call would be. */
  const fromWorld = ({ provider, input, attempt }: Request): RawResponse => {
    const fake = fakeFor(provider.endpoint, host)
    if (!fake) return { status: 404, body: '{"error":"No match"}', latencyMs: 5 }
    const response = answer(fake, input.domain ?? '', attempt)
    return response.latencyMs > provider.timeoutMs ? { status: null, body: '', latencyMs: provider.timeoutMs } : response
  }
  const jobFor = (run: Pick<StoredRun, 'id' | 'spendCap'>, e: StoredEvaluation): Job => ({ spec: e.spec, cases: e.cases, seed: run.id, capMicros: toMicros(run.spendCap) })
  const record = (run: StoredRun, { caseId, observation }: Finished) => {
    run.observed.set(caseId, [...(run.observed.get(caseId) ?? []), observation])
    run.done++
    run.micros += toMicros(observation.cost)
  }
  const traces = new WeakMap<StoredRun, ReturnType<typeof simulate>>()
  /** Brings a simulated run up to the current time. */
  function catchUp(run: StoredRun) {
    if (run.live || !isActive(run.status)) return
    if (run.copied) {
      for (const { id, observations } of answersFor(runOf(run.copied.from), run.copied.providers)) run.observed.set(id, observations)
      run.status = 'done'
      run.done = [...run.observed.values()].flat().length
      return
    }
    const e = evaluations.get(run.evaluationId)!
    if (!traces.has(run)) traces.set(run, simulate(jobFor(run, e), fromWorld, run.startedAt, RUN_MS))
    const { finished, ending } = traces.get(run)!
    const total = e.cases.length * e.spec.providers.length
    const share = Math.min(1, ((run.finishedAt ?? now()) - run.startedAt) / RUN_MS)
    for (const f of finished.slice(run.done, Math.floor(share * total))) record(run, f)
    if (run.finishedAt !== null && run.stopReason === 'cancelled') run.status = 'stopped'
    else if (run.done === finished.length) {
      run.status = ending === 'done' ? 'done' : 'stopped'
      run.stopReason = ending === 'done' ? null : 'spend_cap'
      run.finishedAt = Math.round(run.startedAt + (finished.length / total) * RUN_MS)
    } else run.status = 'running'
  }

  // ---------------------------------------------------------------- Lookups

  const evaluationOf = (id: string) => evaluations.get(id) ?? (() => { throw new BackendError('This evaluation does not exist.', 'not_found') })()
  const runOf = (id: string) => {
    const run = runs.get(id)
    if (!run) throw new BackendError('This run does not exist.', 'not_found')
    catchUp(run)
    return run
  }
  const policyOf = (id: string) => {
    for (const e of evaluations.values()) {
      const at = e.policies.findIndex((p) => p.id === id)
      if (at >= 0) return { e, at, policy: e.policies[at] }
    }
    throw new BackendError('This route does not exist.', 'not_found')
  }
  const recordsFor = (run: StoredRun): CaseRecord[] => {
    const { cases, spec } = evaluationOf(run.evaluationId)
    const order = spec.providers.map((p) => p.id)
    return cases.map(({ id, segmentId, split, input, truth }) => ({
      id, segmentId, split, input, truth,
      observations: [...(run.observed.get(id) ?? [])].sort((a, b) => order.indexOf(a.providerId) - order.indexOf(b.providerId)),
    }))
  }
  // ---------------------------------------------------------------- Providers added after a run

  /** What was added to a run, oldest first. */
  const addedTo = (run: StoredRun) => [...evaluations.values()].filter((e) => e.aside?.base === run.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((e) => ({ e, run: runOf(e.runId!) }))
  const finishedFor = (run: StoredRun) => addedTo(run).filter((x) => x.run.status === 'done')
  const providersFor = (run: StoredRun) => [...evaluationOf(run.evaluationId).spec.providers, ...finishedFor(run).map((x) => x.e.spec.providers[0])]
  /** Every input with the answers of the run and everything added to it, from these providers only. */
  const answersFor = (run: StoredRun, ids: string[]): CaseRecord[] => {
    const more = finishedFor(run).map((x) => x.run)
    return recordsFor(run).map((c) => ({ ...c, observations: [...c.observations, ...more.flatMap((r) => r.observed.get(c.id) ?? [])].filter((o) => ids.includes(o.providerId)).sort((a, b) => ids.indexOf(a.providerId) - ids.indexOf(b.providerId)) }))
  }
  const doneRun = (id: string) => { const run = runOf(id); if (run.status !== 'done') refuse('This needs a finished run.'); return run }
  function startAside(provider: Provider, base: StoredRun | null, from: { spec: Spec; cases: StoredCase[] }, spendCap: number): Run {
    if (!(spendCap >= 0)) refuse('Set a spend cap before any call is made.')
    if (provider.credential === 'missing') refuse(`${provider.name} has no key yet.`)
    for (const f of from.spec.fields) if (f.required && !provider.mapping[f.id]) refuse(`${provider.name} has no mapping for ${f.label}, which is required.`)
    if ([...evaluations.values()].some((e) => e.aside && e.runId && isActive(runOf(e.runId).status))) refuse('Another service is being benchmarked. Wait for it to finish, or stop it.')
    const n = from.cases.length, createdAt = new Date(now()).toISOString()
    const e: StoredEvaluation = { id: newId('aside'), createdAt, cases: from.cases, runId: null, policies: [], aside: { base: base?.id ?? null }, spec: { ...from.spec, frozenAt: createdAt, providers: [structuredClone(provider)], goal: { ...from.spec.goal, allowed: [provider.id] }, estimate: { calls: n, usd: toUsd(toMicros(provider.pricePerCall) * n) } } }
    evaluations.set(e.id, e)
    const run = begin(e, spendCap)
    save()
    return toRun(run)
  }

  function optimizeRun(run: StoredRun, goal: Goal): Found {
    const cache = found.get(run) ?? new Map<string, Found>()
    found.set(run, cache)
    const key = JSON.stringify(goal)
    if (!cache.has(key)) {
      if (cache.size > 40) cache.clear()
      cache.set(key, optimize(evaluationOf(run.evaluationId).spec, recordsFor(run), goal))
    }
    return cache.get(key)!
  }

  function standing(e: StoredEvaluation): { result: Result; headline: string } {
    const run = e.runId ? runOf(e.runId) : null
    if (!run) return { result: 'ready', headline: `${e.spec.inputs.toLocaleString('en-US')} inputs are ready. Nothing has been spent.` }
    if (isActive(run.status)) return { result: 'running', headline: `${run.done.toLocaleString('en-US')} of ${e.spec.estimate.calls.toLocaleString('en-US')} calls are finished.` }
    if (run.status === 'failed') return { result: 'failed', headline: run.error! }
    if (run.status === 'stopped') return { result: 'stopped', headline: run.stopReason === 'spend_cap' ? `It reached the ${usd(run.spendCap)} spend cap before every input was tested.` : `It was cancelled after ${run.done.toLocaleString('en-US')} calls.` }
    const policy = e.policies[0]
    if (policy?.validation) {
      const { verdict, reasons } = policy.validation
      return { result: verdict === 'inconclusive' ? 'not_enough_data' : verdict, headline: reasons[0] }
    }
    const { goal } = e.spec, f = optimizeRun(run, goal), { usable, costPer1k } = f.best.measured
    const figures = `${pct(usable.count / Math.max(1, usable.of))} usable at ${usd(costPer1k)} per 1,000 inputs`
    if (policy) return { result: 'untested', headline: `Version ${policy.version} is frozen but not tested on unseen inputs yet.` }
    if (f.status === 'not_enough_data') return { result: 'not_enough_data', headline: f.warnings[0] }
    if (f.status === 'no_route') return { result: 'no_route', headline: f.best.misses.includes('usable') ? `Nothing reaches ${pct(goal.minUsable)}. The closest is ${figures}.` : 'No route stays within every limit.' }
    return { result: 'route_found', headline: `Best route so far: ${figures}.` }
  }

  const save = () => {
    if (!storage) return
    const mine = <T extends { id: string }>(items: Iterable<T>) => [...items].filter((x) => !seeded.has(x.id))
    const saved: Saved = {
      providers: mine(providers.values()),
      // Policies can be added to a seeded evaluation too, so those are kept as well.
      evaluations: [...evaluations.values()].filter((e) => !seeded.has(e.id) || (e.runId && !seeded.has(e.runId)) || e.policies.some((p) => !seeded.has(p.id) || p.validation)),
      runs: mine(runs.values()).map(({ id, evaluationId, spendCap, startedAt, finishedAt, stopReason, copied }) => ({ id, evaluationId, spendCap, startedAt, finishedAt: stopReason === 'cancelled' || copied ? finishedAt : null, stopReason, copied })),
    }
    try {
      storage.setItem(KEY, JSON.stringify(saved))
    } catch {
      // Storage is full or blocked: work lasts until the page is closed.
    }
  }

  // ---------------------------------------------------------------- Actions

  const toEvaluation = (e: StoredEvaluation): Evaluation => ({
    id: e.id, projectId: PROJECT.id, createdAt: e.createdAt, result: standing(e).result, spec: e.spec, runId: e.runId,
    policies: e.policies.map(({ id, version, status, createdAt }) => ({ id, version, status, createdAt })),
  })

  function checkProvider(draft: ProviderDraft) {
    if (!fakeFor(draft.endpoint, host)) refuse(`This is a dummy backend, so it only calls its own fake APIs. Use an address that starts with ${host}/.`)
    if ((draft.auth === 'header' || draft.auth === 'query') && !draft.authName.trim()) refuse('Say which header or parameter the key goes in.')
  }

  function splitCases(request: NewEvaluation, cases: NewCase[], segments: string[]): StoredCase[] {
    const withSegment = cases.map((c) => ({ ...c, segmentId: `s${segments.indexOf(c.segment) + 1}` }))
    let holdout: Set<string>
    if (request.splitBy === 'time') {
      if (cases.some((c) => !c.at || Number.isNaN(Date.parse(c.at)))) refuse('Splitting by time needs a date for every input.')
      const sorted = [...cases].sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!))
      holdout = new Set(sorted.slice(cases.length - Math.round(cases.length * request.holdoutShare)).map((c) => c.id))
    } else {
      // Every segment gives up the same share, so both halves look alike.
      holdout = new Set(segments.flatMap((s) => {
        const list = shuffle(cases.filter((c) => c.segment === s), (c) => `split/${c.id}`)
        return list.slice(0, Math.round(list.length * request.holdoutShare)).map((c) => c.id)
      }))
    }
    return withSegment.map((c) => ({ ...c, split: holdout.has(c.id) ? 'holdout' : 'training' }))
  }

  function create(request: NewEvaluation, id = newId('eval')): StoredEvaluation {
    const chosen = request.providerIds.map((p) => providers.get(p) ?? refuse('One of these providers does not exist.'))
    if (chosen.length > LIMITS.providers) refuse(`Choose up to ${LIMITS.providers} providers.`)
    if (new Set(request.providerIds).size !== chosen.length) refuse('Each provider can only be chosen once.')
    if (request.goal.allowed.some((p) => !request.providerIds.includes(p))) refuse('The goal names a provider that is not part of this evaluation.')
    const required = request.fields.filter((f) => f.required)
    if (!required.length) refuse('Mark at least one field as required. Otherwise every answer would count.')
    for (const p of chosen) {
      for (const f of required) if (!p.mapping[f.id]) refuse(`${p.name} has no mapping for ${f.label}, which is required.`)
      for (const [, column] of p.endpoint.matchAll(/\{(\w+)\}/g)) if (!request.cases.every((c) => c.input[column])) refuse(`${p.name} needs a "${column}" value for every input.`)
    }
    const seen = new Set<string>()
    const cases = request.cases.filter((c) => {
      const key = JSON.stringify(Object.entries(c.input).map(([k, v]) => [k, v.trim().toLowerCase()]).sort())
      return !seen.has(key) && seen.add(key)
    })
    if (new Set(cases.map((c) => c.id)).size !== cases.length) refuse('Every input needs its own id.')
    if (cases.length > LIMITS.inputs) refuse(`This version tests up to ${LIMITS.inputs.toLocaleString('en-US')} inputs at a time. This file has ${cases.length.toLocaleString('en-US')}.`)
    const labels = [...new Set(cases.map((c) => c.segment))].sort()
    if (labels.length > LIMITS.segments) refuse(`Use up to ${LIMITS.segments} segments. This column has ${labels.length} different values.`)
    const withoutTruth = cases.filter((c) => !c.truth || required.some((f) => c.truth![f.id] === undefined)).length
    if (request.acceptance === 'checks_and_truth' && withoutTruth === cases.length) refuse('None of these inputs has a known answer, so nothing could be marked as right. Add known answers, or only check that fields are filled in.')

    const stored = splitCases(request, cases, labels)
    const count = (split: StoredCase['split'], segment?: string) => stored.filter((c) => c.split === split && (!segment || c.segmentId === segment)).length
    const createdAt = new Date(now()).toISOString()
    const { name, useCase, fields, acceptance, segmentBy, monthlyInputs, goal, splitBy } = request
    return {
      id, createdAt, cases: stored, runId: null, policies: [],
      spec: {
        version: 1, frozenAt: createdAt, name, useCase, fields, acceptance, segmentBy, monthlyInputs, goal, splitBy, withoutTruth,
        providers: structuredClone(chosen),
        segments: labels.map((label, i) => ({ id: `s${i + 1}`, label, inputs: stored.filter((c) => c.segmentId === `s${i + 1}`).length, training: count('training', `s${i + 1}`), holdout: count('holdout', `s${i + 1}`) })),
        inputs: stored.length, training: count('training'), holdout: count('holdout'), duplicatesRemoved: request.cases.length - cases.length,
        estimate: { calls: stored.length * chosen.length, usd: toUsd(chosen.reduce((sum, p) => sum + toMicros(p.pricePerCall) * stored.length, 0)) },
        preview: request.cases.slice(0, 5),
      },
    }
  }

  function begin(e: StoredEvaluation, spendCap: number, id = newId('run'), simulated = !live): StoredRun {
    const run: StoredRun = { id, evaluationId: e.id, spendCap, startedAt: now(), finishedAt: null, status: 'queued', stopReason: null, error: null, observed: new Map(), done: 0, micros: 0 }
    runs.set(id, run)
    e.runId = id
    if (!simulated && live) {
      const { ended, stop } = live.start(jobFor(run, e), keys, (f) => record(run, f))
      run.status = 'running'
      const settled = ended.then((how) => {
        run.status = how === 'done' ? 'done' : 'stopped'
        run.stopReason = how === 'done' ? null : how
      }, (error) => {
        console.error(error)
        run.status = 'failed'
        run.error = 'The runner stopped unexpectedly. Start the run again.'
      }).then(() => { run.finishedAt = now() })
      run.live = { stop: () => { stop(); return settled } }
    }
    return run
  }

  function freeze(e: StoredEvaluation, run: StoredRun, f: Found, id = newId('policy')): Policy {
    const routes = (x: { segments: Policy['segments'] }) => x.segments.map((s) => routeId(s.route)).join('|')
    const same = e.policies.find((p) => p.runId === run.id && routes(p) === routes(f) && JSON.stringify(p.goal) === JSON.stringify(f.goal))
    if (same) return same
    const version = (e.policies[0]?.version ?? 0) + 1
    const base = { id, version, evaluationId: e.id, runId: run.id, createdAt: new Date(now()).toISOString(), status: 'untested' as const, goal: f.goal, measured: f.best.measured, segments: f.segments, validation: null }
    const policy: Policy = { ...base, document: policyDocument(e.spec, e.id, base, f.segments, f.uniform) }
    e.policies.unshift(policy)
    return policy
  }

  function test(policyId: string): Policy {
    const { e, at, policy } = policyOf(policyId)
    if (policy.validation) return policy
    if (!e.spec.holdout) refuse('No inputs were set aside, so there is nothing unseen to test on. Create an evaluation that sets some aside.')
    const run = runOf(policy.runId), f = optimizeRun(run, policy.goal)
    const routes = Object.fromEntries(policy.segments.map((s) => [s.segmentId, s.route]))
    const validation = validate(e.spec, recordsFor(run), routes, policy.goal, f.uniform, new Date(now()).toISOString())
    const before = e.policies.find((p) => p.validation)
    if (before) validation.reasons.push(`The same set-aside inputs already tested version ${before.version}, so they are no longer fully unseen. Use fresh inputs to be sure.`)
    const tested: Policy = { ...policy, status: validation.verdict, validation }
    tested.document = policyDocument(e.spec, e.id, tested, policy.segments, f.uniform)
    e.policies[at] = tested
    return tested
  }

  function toRun(run: StoredRun): Run {
    const e = evaluationOf(run.evaluationId)
    const finished = !isActive(run.status) && run.status !== 'failed'
    if (finished && !measured.has(run)) measured.set(run, measure(e.spec, recordsFor(run), 'sample'))
    const list = [...run.observed.values()].flat()
    return {
      id: run.id, evaluationId: e.id, specVersion: e.spec.version, status: run.status, stopReason: run.stopReason, spendCap: run.spendCap, error: run.error,
      startedAt: new Date(run.startedAt).toISOString(), finishedAt: run.finishedAt === null ? null : new Date(run.finishedAt).toISOString(),
      benchmark: finished ? measured.get(run)! : null,
      progress: {
        callsDone: run.done, callsTotal: e.spec.estimate.calls, spend: toUsd(run.micros),
        providers: e.spec.providers.map((p) => {
          const own = list.filter((o) => o.providerId === p.id)
          return { providerId: p.id, done: own.length, total: e.spec.inputs, usable: own.filter((o) => o.outcome === 'usable').length }
        }),
      },
    }
  }

  // ---------------------------------------------------------------- Starting state

  {
    const clock = now
    for (const s of SEEDS) {
      now = () => Date.parse(s.at)
      const e = create(s.request, s.id)
      evaluations.set(e.id, e)
      seeded.add(e.id)
      if (s.spendCap === undefined) continue
      const run = begin(e, s.spendCap, `run-${s.id}`, true)
      seeded.add(run.id)
      now = () => Date.parse(s.at) + RUN_MS * 2
      catchUp(run)
      if (!s.freeze) continue
      const policy = freeze(e, run, optimizeRun(run, e.spec.goal), `policy-${s.id}`)
      seeded.add(policy.id)
      if (s.freeze === 'tested') test(policy.id)
    }
    now = clock
    try {
      const saved = JSON.parse(storage?.getItem(KEY) ?? 'null') as Saved | null
      for (const p of saved?.providers ?? []) providers.set(p.id, p)
      for (const e of saved?.evaluations ?? []) evaluations.set(e.id, e)
      for (const r of saved?.runs ?? []) runs.set(r.id, { ...r, status: 'queued', error: null, observed: new Map(), done: 0, micros: 0 })
    } catch {
      // Damaged storage: start from the examples.
    }
  }

  return {
    info: (): Info => ({ name: live ? 'Dummy backend' : 'Sample data', version: '0.1', fake: true, projects: [PROJECT], limits: LIMITS, ownApis: true }),
    listProviders: () => [...providers.values()].filter((p) => !p.id.startsWith('provider-')),
    addProvider(input: ProviderDraft): Provider {
      const { key, workload: _kind, ...draft } = ProviderDraft.parse(input)
      checkProvider(draft)
      if ([...providers.values()].some((p) => p.name.toLowerCase() === draft.name.toLowerCase())) refuse(`There is already a provider called ${draft.name}.`)
      const id = newId('api')
      if (key) keys.set(id, key)
      const provider: Provider = { ...draft, own: true, id, apiVersion: '', mappingVersion: 1, credential: draft.auth === 'none' ? 'not_needed' : key ? 'set' : 'missing' }
      providers.set(id, provider)
      save()
      return provider
    },
    async testCall({ provider, input, fields }: TestCallRequest): Promise<TestCall> {
      checkProvider(provider)
      const { key, ...draft } = provider
      const request: Request = { provider: { ...draft, id: 'draft', apiVersion: '', mappingVersion: 0, credential: 'set' }, input, attempt: 2 }
      const response = live ? await live.call(request, key) : fromWorld(request)
      const { result, json } = readAttempt(response)
      return {
        httpStatus: response.status, result, latencyMs: Math.round(response.latencyMs), cost: chargeFor(draft, result),
        body: response.body.slice(0, 4000), paths: json ? pathsIn(json) : [], values: json ? mapValues(json, fields, draft.mapping) : {},
      }
    },
    listEvaluations(projectId: string): EvaluationSummary[] {
      if (projectId !== PROJECT.id) throw new BackendError('This project does not exist.', 'not_found')
      return [...evaluations.values()].filter((e) => !e.aside).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((e) => ({
        id: e.id, name: e.spec.name, createdAt: e.createdAt, ...standing(e), inputs: e.spec.inputs,
        providers: e.spec.providers.map(({ id, name }) => ({ id, name })), spend: e.runId ? toUsd(runOf(e.runId).micros) : null,
      }))
    },
    createEvaluation(projectId: string, request: NewEvaluation): Evaluation {
      if (projectId !== PROJECT.id) throw new BackendError('This project does not exist.', 'not_found')
      const e = create(NewEvaluation.parse(request))
      evaluations.set(e.id, e)
      save()
      return toEvaluation(e)
    },
    getEvaluation: (id: string) => toEvaluation(evaluationOf(id)),
    startRun(evaluationId: string, spendCap: number): Run {
      const e = evaluationOf(evaluationId)
      if (!(spendCap > 0)) refuse('Set a spend cap above zero before any paid call is made.')
      const last = e.runId ? runOf(e.runId) : null
      if (last && isActive(last.status)) refuse('This evaluation is already running.')
      if (last?.status === 'done') refuse('This evaluation already has a finished run. Create a new evaluation to test again.')
      // It could be saved without a key. It can't be run without one.
      const locked = e.spec.providers.filter((p) => p.credential === 'missing' && !keys.has(p.id)).map((p) => p.name)
      if (locked.length) refuse(`Add a key for ${locked.join(' and ')} to run this. The evaluation is saved.`)
      const run = begin(e, spendCap)
      save()
      return toRun(run)
    },
    getRun: (id: string) => toRun(runOf(id)),
    async cancelRun(id: string): Promise<Run> {
      const run = runOf(id)
      if (isActive(run.status)) {
        if (run.live) await run.live.stop()
        else {
          run.finishedAt = now()
          run.stopReason = 'cancelled'
          catchUp(run)
        }
        save()
      }
      return toRun(run)
    },
    getCases(runId: string): Cases {
      const run = runOf(runId), e = evaluationOf(run.evaluationId)
      if (isActive(run.status)) refuse('Test cases are available when the run has finished.')
      const all = recordsFor(run)
      if (e.policies.some((p) => p.validation)) return { cases: all, withheld: 0 }
      const cases = all.filter((c) => c.split === 'training')
      return { cases, withheld: all.length - cases.length }
    },
    optimize(runId: string, { goal, save: keep, routes }: OptimizeRequest): Optimization {
      const run = runOf(runId), e = evaluationOf(run.evaluationId)
      if (run.status !== 'done') refuse('A route needs a finished run. This one stopped before every input was tested.')
      if (goal.allowed.some((id) => !e.spec.providers.some((p) => p.id === id))) refuse('The goal names a provider that is not part of this evaluation.')
      if (routes && e.spec.segments.some((s) => !routes[s.id])) refuse('Choose a route for every segment.')
      const f = routes ? optimize(e.spec, recordsFor(run), goal, routes) : optimizeRun(run, goal)
      if (keep && f.status !== 'route_found') refuse(routes ? 'This route doesn’t meet the goal, so it can’t be frozen.' : 'There is no route to freeze, because nothing meets this goal yet.')
      const policy = keep ? freeze(e, run, f) : null
      if (keep) save()
      return { ...f, runId, policy }
    },
    getPolicy: (id: string) => policyOf(id).policy,
    validatePolicy(id: string): Policy {
      const policy = test(id)
      save()
      return policy
    },
    getAdditions(runId: string): Additions {
      const run = runOf(runId), { spec } = evaluationOf(run.evaluationId), going = addedTo(run).find((x) => isActive(x.run.status))?.run ?? (isActive(run.status) ? run : null)
      if (run.status !== 'done') return { providers: [], running: going && toRun(going), benchmark: null, cases: [] }
      const providers = providersFor(run), all = answersFor(run, providers.map((p) => p.id))
      return { providers: providers.slice(spec.providers.length), running: going && toRun(going), benchmark: measure({ ...spec, providers }, all, 'sample'), cases: all.filter((c) => c.split === 'training') }
    },
    addToRun(runId: string, providerId: string, spendCap: number): Run {
      const run = doneRun(runId), e = evaluationOf(run.evaluationId), provider = providers.get(providerId) ?? refuse('This provider does not exist.')
      if (providersFor(run).some((p) => p.id === providerId)) refuse(`${provider.name} has already been benchmarked on these inputs.`)
      return startAside(provider, run, e, spendCap)
    },
    benchmarkAlone(providerId: string, spendCap: number): Run {
      const provider = providers.get(providerId) ?? refuse('This provider does not exist.')
      const inputs = shuffle(COMPANIES, (c) => `alone/${c.domain}`).slice(0, ALONE).map(toCase), real = seedProviders(host)[0].id
      return startAside(provider, null, create({
        name: provider.name, useCase: '', providerIds: [real], fields: STANDARD_FIELDS, acceptance: 'checks_and_truth', segmentBy: null, monthlyInputs: 10_000, holdoutShare: 0, splitBy: 'entity',
        goal: { objective: 'cost', minUsable: 0.9, maxCostPer1k: null, deadlineMs: null, allowed: [real], maxCalls: 1 }, cases: inputs.map((c) => ({ ...c, segment: 'All' })),
      }), spendCap)
    },
    branch(runId: string, providerIds: string[]): Evaluation {
      const run = doneRun(runId), e = evaluationOf(run.evaluationId), chosen = providersFor(run).filter((p) => providerIds.includes(p.id))
      if (chosen.length !== new Set(providerIds).size) refuse('Benchmark every service on these inputs first.')
      if (chosen.length < 2 || chosen.length > LIMITS.providers) refuse(`Keep two or ${LIMITS.providers} services.`)
      // Once set-aside inputs have been looked at they can't be a fair test again, so they join the others.
      const seen = e.policies.some((p) => p.validation), cases = seen ? e.cases.map((c) => ({ ...c, split: 'training' as const })) : e.cases, ids = chosen.map((p) => p.id), createdAt = new Date(now()).toISOString()
      const next: StoredEvaluation = {
        id: newId('eval'), createdAt, cases, runId: null, policies: [],
        spec: {
          ...e.spec, frozenAt: createdAt, name: `${e.spec.name} with ${chosen.filter((p) => !e.spec.providers.some((x) => x.id === p.id)).map((p) => p.name).join(' and ') || 'fewer services'}`.slice(0, 80), providers: chosen, goal: { ...e.spec.goal, allowed: ids },
          ...(seen && { training: e.spec.inputs, holdout: 0, segments: e.spec.segments.map((s) => ({ ...s, training: s.inputs, holdout: 0 })) }),
          estimate: { calls: cases.length * chosen.length, usd: toUsd(chosen.reduce((sum, p) => sum + toMicros(p.pricePerCall) * cases.length, 0)) },
        },
      }
      evaluations.set(next.id, next)
      const spent = answersFor(run, ids).flatMap((c) => c.observations).reduce((sum, o) => sum + toMicros(o.cost), 0)
      const copy: StoredRun = { id: newId('run'), evaluationId: next.id, spendCap: toUsd(spent), startedAt: now(), finishedAt: now(), status: 'queued', stopReason: null, error: null, observed: new Map(), done: 0, micros: 0, copied: { from: run.id, providers: ids } }
      runs.set(copy.id, copy)
      next.runId = copy.id
      save()
      return toEvaluation(next)
    },
  }
}
export type Service = ReturnType<typeof createService>
