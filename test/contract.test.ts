// Every adapter must pass the same tests. The HTTP one runs against the real dummy server,
// which in turn makes real HTTP calls to the fake provider APIs.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApi } from '../dummy/server/api.ts'
import { createFakeApis } from '../dummy/server/fakes.ts'
import { createLiveRunner } from '../dummy/server/live.ts'
import { SEEDS } from '../dummy/seeds.ts'
import { createService } from '../dummy/service.ts'
import { Additions, Cases, Evaluation, isActive, Optimization, Policy, Run, type Backend, type ProviderDraft } from '../src/backend/contract.ts'
import { createHttpBackend } from '../src/backend/http.ts'
import { parseBackendUrl } from '../src/backend/index.ts'
import { createSampleBackend } from '../src/backend/sample.ts'

const PROJECT = 'customer-data'
const listen = (server: Server) => new Promise<string>((done) => server.listen(0, 'localhost', () => done(`http://localhost:${(server.address() as AddressInfo).port}`)))
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const SCALE = 0.05
const servers: Server[] = []
afterAll(() => servers.forEach((s) => { s.closeAllConnections(); s.close() }))

const adapters: { name: string; host: string; make: () => Promise<{ backend: Backend; host: string; wait: (ms: number) => Promise<void> }> }[] = [
  {
    name: 'sample', host: 'https://fake-apis.example',
    make: async () => {
      let clock = Date.parse('2026-12-27T12:00:00Z')
      return { backend: createSampleBackend({ now: () => clock, storage: memory() }), host: 'https://fake-apis.example', wait: async (ms) => { clock += ms * 40 } }
    },
  },
  {
    name: 'http', host: '',
    make: async () => {
      const fakes = createFakeApis({ scale: SCALE })
      const host = await listen(fakes)
      const api = createApi(createService({ host, live: createLiveRunner({ scale: SCALE }) }), [])
      servers.push(fakes, api)
      return { backend: createHttpBackend(await listen(api)), host, wait: (ms) => new Promise((r) => setTimeout(r, ms)) }
    },
  },
]

describe.each(adapters)('$name adapter', ({ name, make }) => {
  let backend: Backend, host: string, wait: (ms: number) => Promise<void>
  beforeAll(async () => { ({ backend, host, wait } = await make()) })
  const finish = async (id: string) => {
    for (;;) {
      const run = await backend.getRun(id)
      if (!isActive(run.status)) return run
      await wait(50)
    }
  }
  const request = SEEDS.find((s) => s.id === 'lead-scoring')!.request
  const small = { ...request, name: 'Small', cases: request.cases.slice(0, 240) }

  it('says what it is', async () => {
    expect(backend.kind).toBe(name)
    expect(await backend.info()).toMatchObject({ fake: true, projects: [{ id: PROJECT }] })
  })

  it('goes from a new evaluation to a tested route', async () => {
    const created = await backend.createEvaluation(PROJECT, small)
    expect(created).toMatchObject({ result: 'ready', runId: null, spec: { inputs: 240, estimate: { calls: 720 } } })
    const started = await backend.startRun(created.id, 20)
    expect(isActive(started.status)).toBe(true)
    await expect(backend.getCases(started.id)).rejects.toThrow(/when the run has finished/)

    const run = Run.parse(await finish(started.id))
    expect(run).toMatchObject({ status: 'done', progress: { callsDone: 720 } })
    expect(run.progress.spend).toBeLessThanOrEqual(20)
    expect(run.benchmark!.providers.map((p) => p.providerId)).toEqual(small.providerIds)
    for (const p of run.benchmark!.providers) expect(Object.values(p.outcomes).reduce((a, b) => a + b, 0)).toBe(run.benchmark!.inputs)

    const goal = { ...small.goal, minUsable: 0.8 }
    const preview = Optimization.parse(await backend.optimize(run.id, { goal, save: false }))
    expect(preview).toMatchObject({ status: 'route_found', policy: null })
    const { policy } = await backend.optimize(run.id, { goal, save: true })
    expect(policy).toMatchObject({ version: 1, status: 'untested', validation: null })
    expect((await backend.optimize(run.id, { goal, save: true })).policy!.id).toBe(policy!.id)

    const { cases, withheld } = Cases.parse(await backend.getCases(run.id))
    expect(cases.length + withheld).toBe(240)
    const tested = Policy.parse(await backend.validatePolicy(policy!.id))
    expect(tested.validation!.measured.usable.of).toBe(withheld)
    expect(await backend.getPolicy(policy!.id)).toEqual(tested)
    expect(Evaluation.parse(await backend.getEvaluation(created.id)).policies).toMatchObject([{ version: 1, status: tested.status }])
    expect((await backend.listEvaluations(PROJECT))[0]).toMatchObject({ id: created.id, name: 'Small' })
  })

  it('gets the same answers from the fake APIs', async () => {
    const { id } = await backend.createEvaluation(PROJECT, { ...small, name: 'Same answers' })
    const run = await finish((await backend.startRun(id, 20)).id)
    let clock = 0
    const direct = createService({ host, now: () => clock })
    const { id: runId } = direct.startRun(direct.createEvaluation(PROJECT, small).id, 20)
    clock = 60_000
    const expected = direct.getRun(runId).benchmark!.providers
    // Over real HTTP a slow answer can land on either side of its timeout, so allow for a couple.
    for (const [i, p] of run.benchmark!.providers.entries()) expect(Math.abs(p.usable.count - expected[i].usable.count)).toBeLessThanOrEqual(3)
  })

  it('stops at the spend cap', async () => {
    const { id } = await backend.createEvaluation(PROJECT, { ...small, name: 'Capped' })
    const run = await finish((await backend.startRun(id, 1)).id)
    expect(run).toMatchObject({ status: 'stopped', stopReason: 'spend_cap' })
    expect(run.progress.spend).toBeLessThanOrEqual(1)
    await expect(backend.optimize(run.id, { goal: small.goal, save: false })).rejects.toThrow(/needs a finished run/)
  })

  it('can be cancelled', async () => {
    const { id } = await backend.createEvaluation(PROJECT, { ...request, name: 'Cancelled' })
    const { id: runId } = await backend.startRun(id, 50)
    await wait(60)
    const run = await backend.cancelRun(runId)
    expect(run).toMatchObject({ status: 'stopped', stopReason: 'cancelled' })
    expect(run.progress.callsDone).toBeLessThan(run.progress.callsTotal)
    const later = await backend.getRun(runId)
    expect(later.progress).toEqual(run.progress)
  })

  it('tests and adds a provider without ever sending its key back', async () => {
    const draft: ProviderDraft = {
      name: 'Quillgate', endpoint: `${host}/quillgate/lookup?domain={domain}`, auth: 'bearer', authName: '', key: 'made-up-key', pricePerCall: 0.012, billsFailures: false, timeoutMs: 1500,
      mapping: { legal_name: 'organisation.title', employee_count: 'organisation.people', country: 'organisation.country' },
    }
    const tried = await backend.testCall({ provider: draft, input: request.cases[0].input, fields: request.fields.map(({ id, kind }) => ({ id, kind })) })
    expect(tried).toMatchObject({ httpStatus: 200, result: 'answered', cost: 0.012, values: { country: expect.any(String) } })
    expect(tried.paths).toContain('organisation.people')
    const added = await backend.addProvider(draft)
    expect(added).toMatchObject({ name: 'Quillgate', credential: 'set' })
    expect(JSON.stringify([added, tried, await backend.listProviders()])).not.toContain('made-up-key')
    await expect(backend.addProvider(draft)).rejects.toThrow(/already a provider/)
  })

  it('saves an evaluation before a key is there, and refuses to run it until then', async () => {
    const locked = await backend.addProvider({ name: 'Keyless', endpoint: `${host}/quillgate/lookup?domain={domain}`, auth: 'bearer', authName: '', pricePerCall: 0, billsFailures: false, timeoutMs: 1500, mapping: { legal_name: 'a', employee_count: 'b', country: 'c' } })
    expect(locked.credential).toBe('missing')
    const { id } = await backend.createEvaluation(PROJECT, { ...small, name: 'No key yet', providerIds: ['larkfield', locked.id], goal: { ...small.goal, allowed: ['larkfield', locked.id] } })
    expect((await backend.listEvaluations(PROJECT)).some((e) => e.id === id)).toBe(true)
    await expect(backend.startRun(id, 20)).rejects.toThrow('Add a key for Keyless to run this. The evaluation is saved.')
    expect((await backend.getEvaluation(id)).runId).toBeNull()
  })

  it('benchmarks one more provider on a finished run, and keeps the run as it was', async () => {
    const { id } = await backend.createEvaluation(PROJECT, { ...small, name: 'Room for one more', providerIds: ['larkfield', 'ternway'], goal: { ...small.goal, allowed: ['larkfield', 'ternway'] } })
    const base = await finish((await backend.startRun(id, 20)).id), before = await backend.getRun(base.id)
    expect(Additions.parse(await backend.getAdditions(base.id))).toMatchObject({ providers: [], running: null, benchmark: { inputs: base.benchmark!.inputs } })
    await expect(backend.addToRun(base.id, 'larkfield', 5)).rejects.toThrow(/already been benchmarked/)
    const one = await backend.addToRun(base.id, 'mossbank', 20)
    expect((await backend.getAdditions(base.id)).running?.id ?? one.id).toBe(one.id)
    expect(await finish(one.id)).toMatchObject({ status: 'done', progress: { callsDone: 240 } })

    const more = Additions.parse(await backend.getAdditions(base.id))
    expect(more.providers.map((p) => p.id)).toEqual(['mossbank'])
    // The same inputs, so every pair is a fair comparison, and nothing set aside has leaked.
    expect(more.benchmark!.inputs).toBe(base.benchmark!.inputs)
    expect(more.benchmark!.recovery).toHaveLength(6)
    expect(more.cases.every((c) => c.split === 'training' && c.observations.length === 3)).toBe(true)
    expect(await backend.getRun(base.id)).toEqual(before)
    expect((await backend.listEvaluations(PROJECT)).map((e) => e.name)).not.toContain('Mossbank')

    // Kept as an evaluation of its own, from what was recorded, with its unseen inputs still unseen.
    const next = Evaluation.parse(await backend.branch(base.id, ['larkfield', 'mossbank'])), run = await backend.getRun(next.runId!)
    expect(next.spec.providers.map((p) => p.id)).toEqual(['larkfield', 'mossbank'])
    expect(run).toMatchObject({ status: 'done', progress: { callsDone: 480 } })
    expect((await backend.getCases(run.id)).withheld).toBe(next.spec.holdout)
    const goal = { ...next.spec.goal, minUsable: 0.6, maxCostPer1k: null }, routes = Object.fromEntries(next.spec.segments.map((s) => [s.id, { first: 'mossbank', then: 'larkfield' }]))
    const { policy, segments } = await backend.optimize(run.id, { goal, save: true, routes })
    expect(segments.map((s) => s.route)).toEqual(Object.values(routes))
    expect((await backend.validatePolicy(policy!.id)).validation!.measured.usable.of).toBe(next.spec.holdout)
    await expect(backend.optimize(run.id, { goal: { ...goal, minUsable: 1 }, save: true, routes })).rejects.toThrow(/doesn’t meet the goal/)
  })

  it('benchmarks one provider by itself', async () => {
    const run = await finish((await backend.benchmarkAlone('ternway', 10)).id)
    expect(run).toMatchObject({ status: 'done', benchmark: { setAside: 0, providers: [{ providerId: 'ternway' }] } })
    expect((await backend.getAdditions(run.id)).benchmark!.providers).toHaveLength(1)
  })

  it('explains what is missing', async () => {
    await expect(backend.getEvaluation('nope')).rejects.toMatchObject({ code: 'not_found', message: 'This evaluation does not exist.' })
    await expect(backend.startRun('lead-scoring', 0)).rejects.toMatchObject({ code: 'refused' })
    await expect(backend.validatePolicy('policy-worked-example')).rejects.toThrow(/No inputs were set aside/)
  })
})

it('keeps sample work after a reload', async () => {
  const storage = memory(), options = { now: () => Date.parse('2026-12-27T12:00:00Z'), storage }
  const { id } = await createSampleBackend(options).createEvaluation(PROJECT, SEEDS.at(-1)!.request)
  const { id: runId } = await createSampleBackend(options).startRun(id, 40)
  expect(await createSampleBackend({ ...options, now: () => Date.parse('2026-12-27T12:01:00Z') }).getRun(runId)).toMatchObject({ status: 'done' })
})

describe('when a server misbehaves', () => {
  const reply = async (status: number, body: string) => {
    const server = createServer((_, res) => { res.writeHead(status).end(body) })
    servers.push(server)
    return createHttpBackend(await listen(server))
  }
  it('names the field that is wrong', async () => {
    await expect((await reply(200, '{"name":"x","version":"1","fake":"yes","projects":[{"id":"p","name":"P"}],"limits":{"providers":3,"segments":5,"inputs":10}}')).info())
      .rejects.toMatchObject({ code: 'bad_response', message: expect.stringContaining('"fake"') })
  })
  it('shows its error message, or the status when there is none', async () => {
    await expect((await reply(422, '{"error":{"message":"Pick two providers."}}')).info()).rejects.toMatchObject({ code: 'refused', message: 'Pick two providers.' })
    await expect((await reply(502, '<html>')).info()).rejects.toThrow('HTTP 502')
  })
  it('says so when nothing answers, and never falls back to sample data', async () => {
    await expect(createHttpBackend('http://localhost:9').listEvaluations(PROJECT)).rejects.toMatchObject({ code: 'unreachable' })
  })
})

it('accepts only plain web addresses for a backend', () => {
  expect(parseBackendUrl(' http://localhost:8787/ ')).toBe('http://localhost:8787')
  for (const bad of ['', 'localhost', 'javascript:alert(1)', 'https://user:pass@x.com', 'https://x.com/?key=1']) expect(parseBackendUrl(bad)).toBeUndefined()
})
