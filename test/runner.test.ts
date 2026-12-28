// Gate A1 in the brief: every way a call can end, plus deduplication, cancelling and the spend cap.

import type { NewEvaluation, Provider, Spec } from '../src/backend/contract.ts'
import type { RawResponse } from '../dummy/engine/judge.ts'
import { runLive, simulate, type Finished, type Job, type StoredCase } from '../dummy/runner.ts'
import { FIELDS, SEEDS } from '../dummy/seeds.ts'
import { createService } from '../dummy/service.ts'

const provider = (id: string, more: Partial<Provider> = {}): Provider => ({
  id, name: id, endpoint: 'http://fake/x?domain={domain}', auth: 'none', authName: '', pricePerCall: 0.01, billsFailures: false, timeoutMs: 1000,
  mapping: { legal_name: 'name', employee_count: 'size' }, apiVersion: '1', mappingVersion: 1, credential: 'not_needed', ...more,
})
const input = (id: string, truth: StoredCase['truth'] = { legal_name: 'Aldmoor Foods', employee_count: 100 }): StoredCase =>
  ({ id, input: { domain: id }, segment: 'All', segmentId: 's1', split: 'training', at: null, truth })
const job = (cases: StoredCase[], providers = [provider('a')], capMicros = 1e9, acceptance: Spec['acceptance'] = 'checks_and_truth'): Job =>
  ({ seed: 'test', cases, capMicros, spec: { providers, acceptance, fields: [FIELDS[0], FIELDS[1]] } as unknown as Spec })
const ok = (body: unknown, status = 200): RawResponse => ({ status, body: typeof body === 'string' ? body : JSON.stringify(body), latencyMs: 50 })
const one = (response: RawResponse | RawResponse[], providers?: Provider[], truth?: StoredCase['truth'], acceptance?: Spec['acceptance']) => {
  const list = [response].flat()
  return simulate(job([input('x', truth)], providers, undefined, acceptance), ({ attempt }) => list[attempt - 1] ?? list.at(-1)!, 0, 0).finished[0].observation
}

describe('what an answer counts as', () => {
  it.each<[string, RawResponse, string, boolean, number]>([
    ['right values', ok({ name: 'ALDMOOR FOODS', size: 110 }), 'usable', true, 0.01],
    ['a number too far off', ok({ name: 'Aldmoor Foods', size: 200 }), 'wrong_value', true, 0.01],
    ['a required field missing', ok({ name: 'Aldmoor Foods', size: null }), 'missing_field', false, 0.01],
    ['text where a number belongs', ok({ name: 'Aldmoor Foods', size: '51-200' }), 'missing_field', false, 0.01],
    ['half a JSON file', ok('{"name":"Aldm'), 'malformed', false, 0],
    ['a web page with status 200', ok('<html>Sorry</html>'), 'malformed', false, 0],
    ['no match', ok({ error: 'No match' }, 404), 'no_match', false, 0],
    ['a server error', ok('', 503), 'unavailable', false, 0],
    ['a refused key', ok({ error: 'Bad key' }, 401), 'rejected', false, 0],
    ['no answer in time', { status: null, body: '', latencyMs: 1000 }, 'timeout', false, 0],
  ])('%s', (_, response, outcome, passedChecks, cost) => {
    expect(one(response)).toMatchObject({ outcome, passedChecks, cost })
  })

  it('never calls an unknown answer correct', () => {
    expect(one(ok({ name: 'Aldmoor Foods', size: 100 }), undefined, null)).toMatchObject({ outcome: 'unverified', passedChecks: true })
    expect(one(ok({ name: 'Aldmoor Foods', size: 100 }), undefined, null, 'checks').outcome).toBe('usable')
  })
  it('charges for failures when the provider does', () => {
    expect(one(ok('', 503), [provider('a', { billsFailures: true })]).cost).toBe(0.01)
  })
})

describe('rate limits', () => {
  const slow = ok({ error: 'Slow down' }, 429)
  it('tries once more and keeps both attempts', () => {
    const seen = one([slow, ok({ name: 'Aldmoor Foods', size: 100 })])
    expect(seen).toMatchObject({ outcome: 'usable', latencyMs: 100, cost: 0.01 })
    expect(seen.attempts.map((a) => a.result)).toEqual(['rate_limited', 'answered'])
  })
  it('gives up after the second', () => {
    const seen = one([slow, slow, ok({ name: 'Aldmoor Foods', size: 100 })])
    expect(seen.outcome).toBe('rate_limited')
    expect(seen.attempts).toHaveLength(2)
  })
})

describe('the spend cap', () => {
  const cases = Array.from({ length: 50 }, (_, i) => input(`c${i}`))
  const good = ok({ name: 'Aldmoor Foods', size: 100 })

  it('stops before the call that would go over it', () => {
    const { finished, ending } = simulate(job(cases, undefined, 105_000), () => good, 0, 0)
    expect(ending).toBe('spend_cap')
    expect(finished).toHaveLength(10)
  })
  it('holds with many calls in flight at once', async () => {
    const finished: Finished[] = []
    let sent = 0
    const ending = await runLive(job(cases, undefined, 105_000), async () => { sent++; await new Promise((r) => setTimeout(r, 2)); return good },
      { concurrency: 20, signal: new AbortController().signal, onFinished: (f) => finished.push(f) })
    expect(ending).toBe('spend_cap')
    expect(sent).toBe(10)
    expect(finished.reduce((sum, f) => sum + f.observation.cost, 0)).toBeCloseTo(0.1, 9)
  })
  it('stops sending when cancelled, and records the calls already out', async () => {
    const stop = new AbortController(), finished: Finished[] = []
    let sent = 0
    const ending = await runLive(job(cases), async () => { if (++sent === 8) stop.abort(); await new Promise((r) => setTimeout(r, 2)); return good },
      { concurrency: 4, signal: stop.signal, onFinished: (f) => finished.push(f) })
    expect(ending).toBe('cancelled')
    expect(sent).toBeLessThan(12)
    expect(finished).toHaveLength(sent)
  })
})

it('sends every provider the same inputs, taking turns to go first', () => {
  const order: string[] = []
  simulate(job(Array.from({ length: 40 }, (_, i) => input(`c${i}`)), [provider('a'), provider('b')]), ({ provider: p, input: i }) => { order.push(`${i.domain}/${p.id}`); return ok({}) }, 0, 0)
  expect(new Set(order).size).toBe(80)
  const firsts = order.filter((_, i) => i % 2 === 0).map((x) => x.split('/')[1])
  expect(firsts.filter((x) => x === 'a').length).toBeGreaterThan(8)
  expect(firsts.filter((x) => x === 'b').length).toBeGreaterThan(8)
})

describe('checking an evaluation before it is saved', () => {
  const service = createService({ host: 'http://fake' })
  const request = SEEDS.find((s) => s.id === 'lead-scoring')!.request
  const create = (more: Partial<NewEvaluation>) => service.createEvaluation('customer-data', { ...request, ...more })

  it('removes repeated inputs, so none can land on both sides of the split', () => {
    const [first] = request.cases
    const e = create({ cases: [...request.cases, { ...first, id: 'again', input: { domain: first.input.domain.toUpperCase() } }] })
    expect(e.spec).toMatchObject({ inputs: request.cases.length, duplicatesRemoved: 1 })
  })
  it('sets the same share aside in every segment', () => {
    for (const s of create({}).spec.segments) expect(s.holdout / s.inputs).toBeCloseTo(0.3, 1)
  })
  it.each<[string, Partial<NewEvaluation>, RegExp]>([
    ['a missing mapping', { fields: [...FIELDS, { ...FIELDS[0], id: 'phone', label: 'Phone' }] }, /Larkfield has no mapping for Phone/],
    ['no required field', { fields: FIELDS.map((f) => ({ ...f, required: false })) }, /at least one field as required/],
    ['no known answers', { cases: request.cases.map((c) => ({ ...c, truth: null })) }, /None of these inputs has a known answer/],
    ['too many segments', { cases: request.cases.map((c, i) => ({ ...c, segment: `s${i % 9}` })) }, /up to 5 segments/],
    ['dates missing for a time split', { splitBy: 'time', cases: request.cases.map((c) => ({ ...c, at: null })) }, /needs a date for every input/],
  ])('refuses %s', (_, more, message) => {
    expect(() => create(more)).toThrow(message)
  })
  it('refuses to call anything but its own fake APIs', () => {
    const [{ id: _id, apiVersion: _a, mappingVersion: _m, credential: _c, ...draft }] = service.listProviders()
    for (const endpoint of ['https://real-provider.com/x?domain={domain}', 'http://169.254.169.254/latest', 'http://fake.evil.com/larkfield/v2/companies', 'http://fake/unknown'])
      expect(() => service.addProvider({ ...draft, name: 'New', endpoint }), endpoint).toThrow(/only calls its own fake APIs/)
  })
})
