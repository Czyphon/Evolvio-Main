import { assemble, compose, type Rough, type Service } from '../dummy/engine/assemble.ts'
import { answerKey, runWorkflow } from '../dummy/engine/run.ts'
import { price } from '../dummy/engine/workflow.ts'
import { Trace, Workflow, type Answer, type TestItem } from '../src/workflow/contract.ts'

const services: Service[] = [{ id: 'a', name: 'Alpha', workload: 'crypto_usd', micros: 1000, live: true }, { id: 'b', name: 'Beta', workload: 'crypto_usd', micros: 3000, live: true }, { id: 'c', name: 'Gamma', workload: 'crypto_usd', micros: 0, live: true }]
const items = (n: number): TestItem[] => Array.from({ length: n }, (_, i) => ({ id: `i${i}`, input: { asset: `A${i}` } }))
const said = (ok: boolean, price: number | null = 10): Answer => ({ ok, values: { price: ok ? price : null }, ms: 100, micros: 1000, outcome: ok ? 'usable' : 'no_match' })
/** Plays every round until nobody is left to ask, and counts who was. */
function play(w: Workflow, list: TestItem[], say: (source: string, item: string) => Answer) {
  const answers: Record<string, Answer> = {}, rounds: string[][] = []
  for (;;) {
    const t = runWorkflow(w, list, answers)
    if (!t.missing.length) return { trace: Trace.parse(t), rounds, asked: Object.keys(answers) }
    rounds.push(t.missing.map((m) => `${m.source}:${m.item}`))
    for (const m of t.missing) answers[answerKey(m.source, m.item)] = say(m.source, m.item)
  }
}

it('asks the backup only for what failed, after it failed', () => {
  const { workflow, problems } = compose({ services: ['a', 'b'] }, services)
  expect(problems).toEqual([])
  const { trace, rounds } = play(workflow, items(4), (s, i) => said(s === 'b' || i !== 'i2'))
  expect(rounds).toEqual([['a:i0', 'a:i1', 'a:i2', 'a:i3'], ['b:i2']])
  expect(trace.items.map((t) => [t.state, t.by.join()])).toEqual([['usable', 'a'], ['usable', 'a'], ['usable', 'a,b'], ['usable', 'a']])
  expect(trace.items[2]).toMatchObject({ ms: 200, micros: 2000 })
  expect(trace.wires['check.fail>b']).toBe(1)
})

it('waits for every voter before deciding, so nobody extra is asked', () => {
  const { workflow } = compose({ services: ['a', 'b', 'c'], vote: true, review: true }, services)
  const { trace, rounds } = play(workflow, items(3), (s, i) => (s === 'c' ? said(false) : said(true, s === 'b' && i === 'i1' ? 99 : s === 'b' ? 10.05 : 10)))
  // Within one percent counts as the same number. Only the real disagreement goes on.
  expect(rounds).toEqual([['a:i0', 'a:i1', 'a:i2', 'b:i0', 'b:i1', 'b:i2'], ['c:i1']])
  expect(trace.items.map((t) => t.state)).toEqual(['usable', 'person', 'usable'])
  expect(trace.items[1].steps.map((s) => s.text)).toEqual(expect.arrayContaining(['They gave different answers.', 'Would go to a person.']))
})

it('remembers, limits, filters and splits', () => {
  const twice = [...items(3), { id: 'again', input: { asset: 'A0' } }], cached = compose({ services: ['a'], cache: true }, services).workflow
  const { trace, asked } = play(cached, twice, () => said(true, 7))
  expect(asked).toHaveLength(3)
  expect(trace.items[3]).toMatchObject({ state: 'usable', values: { price: 7 }, micros: 0 })
  expect(play(cached, twice, (_, i) => said(i !== 'i0')).trace.items[3].state).toBe('failed')

  const limited = compose({ services: ['a'], limit: 2 }, services).workflow
  expect(play(limited, items(5), () => said(true)).trace.items.map((t) => t.state)).toEqual(['usable', 'usable', 'failed', 'failed', 'failed'])

  const rough: Rough = { components: [{ id: 'in', type: 'input' }, { id: 'only', type: 'filter', field: 'asset', is: 'contains', value: 'A1' }, { id: 'half', type: 'split', share: 50 }, { id: 'a', type: 'source', service: 'a' }, { id: 'b', type: 'source', service: 'b' }, { id: 'out', type: 'output' }],
    connections: [{ from: 'in', to: 'only' }, { from: 'only', to: 'half' }, { from: 'half', port: 'a', to: 'a' }, { from: 'half', port: 'b', to: 'b' }, { from: 'a', to: 'out' }, { from: 'b', to: 'out' }] }
  const both = assemble(rough, services)
  expect(both.problems).toEqual([])
  const run = play(both.workflow, items(20), () => said(true))
  expect(run.trace.items.filter((t) => t.state === 'usable')).toHaveLength(11)
  expect(run.trace.items.filter((t) => t.state === 'skipped')).toHaveLength(9)
  expect(run.asked).toHaveLength(11)
  // Leaving items out on purpose isn't a failure.
  expect(price(both.workflow).usable).toBeCloseTo(0.95)
})

it('prices every new component', () => {
  const cached = price(compose({ services: ['a'], items: 1000, cache: true }, services).workflow), plain = price(compose({ services: ['a'], items: 1000 }, services).workflow)
  expect([plain.calls, cached.calls]).toEqual([1000, 700])
  expect(cached.callLimit).toBe(1000)
  const vote = price(compose({ services: ['a', 'b'], items: 1000, vote: true }, services).workflow)
  expect(vote).toMatchObject({ calls: 2000, totalMicros: 4_000_000 })
  expect(vote.usable).toBeCloseTo(0.95 * 0.95 * 0.9)
  expect(vote.issues.map((i) => i.text).join()).toMatch(/no agreement are dropped/)
  const person = price(compose({ services: ['a'], items: 1000, review: true }, services).workflow)
  expect(person.workMicros).toBeCloseTo(50 * 500_000, -2)
  expect(person.usable).toBeCloseTo(0.95 + 0.05 * 0.98)
})

it('rehearses without asking anyone, the same way every time', () => {
  const { workflow } = compose({ services: ['a', 'b'] }, services), run = () => runWorkflow(workflow, items(200), {}, { a: 0.8, b: 0.5 })
  expect(run()).toEqual(run())
  expect(run().missing).toEqual([])
  expect(run().items.filter((t) => t.state === 'usable').length / 200).toBeCloseTo(0.9, 1)
  expect(run().parts.a.calls).toBe(0)
  expect(run().items.every((t) => t.made)).toBe(true)
})

describe('assembling a draft', () => {
  it('fills in what was left out, and picks the only port that fits', () => {
    const { workflow, problems } = assemble({ name: 'Prices', components: [{ id: 'In Put', type: 'input', items: 50 }, { id: 'x', type: 'source', service: 'b' }, { id: 'ok', type: 'check' }, { id: 'out', type: 'output' }, { id: 'n', type: 'note', note: 'Ask Sam about limits' }], connections: [{ from: 'In Put', to: 'x' }, { from: 'x', port: 'items', to: 'ok' }, { from: 'ok', to: 'out' }] }, services)
    expect(problems).toEqual([])
    expect(Workflow.parse(workflow)).toEqual(workflow)
    expect(workflow.components[1]).toMatchObject({ name: 'Beta', provider: 'b', unitMicros: 3000, gives: ['Crypto price'] })
    expect(workflow.connections.map((c) => c.port)).toEqual(['items', 'data', 'pass'])
  })
  it('says what is wrong in words a model can act on', () => {
    const { problems } = assemble({ components: [{ id: 'in', type: 'input' }, { id: 'x', type: 'source', service: 'nope' }, { id: 'y', type: 'magic' }, { id: 'lost', type: 'cache' }, { id: 'out', type: 'output' }], connections: [{ from: 'in', to: 'out' }, { from: 'x', to: 'gone' }] }, services)
    expect(problems.join(' | ')).toMatch(/no service "nope".*"magic" is not a kind.*in can’t feed out.*isn’t there.*lost isn’t on a way/)
  })
  it('keeps the names and numbers of parts that stay', () => {
    const on = compose({ services: ['a', 'b'] }, services).workflow, mine = { ...on, components: on.components.map((c) => (c.id === 'a' && c.type === 'source' ? { ...c, name: 'Our contract', passRate: 0.71, measured: true } : c)) }
    const { workflow } = assemble({ components: [{ id: 'input', type: 'input' }, { id: 'a', type: 'source', service: 'a', name: 'Alpha', share: 0.99 }, { id: 'output', type: 'output' }], connections: [{ from: 'input', to: 'a' }, { from: 'a', to: 'output' }] }, services, mine)
    expect(workflow.components[1]).toMatchObject({ name: 'Our contract', passRate: 0.71 })
  })
})
