import { arrange, heightOf, WIDTH, type GraphEdge, type GraphNode } from '../src/graph/arrange.ts'
import { fromBenchmark, improve, price, refuse, routes, wireId, type Evidence } from '../dummy/engine/workflow.ts'
import { Workflow, type Connection } from '../src/workflow/contract.ts'
import { BLANK, TEMPLATES } from '../src/workflow/templates.ts'

const template = (id: string) => structuredClone(TEMPLATES.find((t) => t.id === id)!.workflow)
const stops = (w: Workflow) => price(w).issues.filter((i) => i.level === 'stop')

it.each(TEMPLATES)('the $id template is valid, complete and has something to suggest', ({ workflow }) => {
  expect(Workflow.parse(workflow)).toEqual(workflow)
  expect(stops(workflow)).toEqual([])
  expect(price(workflow).usable).toBeGreaterThan(0.9)
  expect(improve(workflow).length).toBeGreaterThan(0)
})

it('charges once for a request several outputs share', () => {
  const w = template('equity'), now = price(w)
  expect([now.calls, now.totalMicros]).toEqual([60, 120_000])
  const [best] = improve(w)
  expect(best).toMatchObject({ id: 'share', calls: 40, totalMicros: 90_000, deltaMicros: -30_000, usable: 1 })
  expect(best.changes.map((c) => `${c.op} ${wireId(c.connection)}`).sort()).toEqual([
    'add five-api.data>rollup', 'add rollup.data>daily', 'add rollup.data>thirty', 'remove daily-api.data>daily', 'remove thirty-api.data>thirty'])
  // The sources it no longer needs stop costing anything, and it can be undone.
  expect(price(best.workflow).parts['daily-api']).toMatchObject({ on: false, calls: 0, micros: 0 })
  expect(improve(best.workflow).find((p) => p.id === 'separate')).toMatchObject({ calls: 60, totalMicros: 120_000 })
})

it('calls a backup only for what failed, and says how bad it could get', () => {
  const w = template('fx'), q = price(w)
  expect(q.calls).toBeCloseTo(21.6)
  expect(q.callLimit).toBe(40)
  expect(q.usable).toBeCloseTo(0.92 + 0.08 * 0.92)
  expect(q.wires['check.fail>frankfurter']).toBeCloseTo(1.6)
  const alone = { ...w, connections: w.connections.filter((c) => c.to !== 'frankfurter' && c.from !== 'frankfurter') }
  expect(price(alone).issues.map((i) => i.text).join()).toMatch(/dropped/)
  expect(improve(alone, 'make it more reliable')[0]).toMatchObject({ id: 'backup-ecb-frankfurter' })
})

it('uses the measured pair, never two separate scores multiplied together', () => {
  const evidence: Evidence = {
    runId: 'demo', inputs: 1000, sample: 100, provenance: 'measured',
    providers: [{ id: 'a', name: 'First', passed: 70, usable: 65, calls: 110, spendMicros: 110_000 }, { id: 'b', name: 'Backup', passed: 80, usable: 72, calls: 115, spendMicros: 230_000 }],
    recovery: [{ first: 'a', then: 'b', usable: 19 }],
  }
  expect(price(fromBenchmark(evidence, 'a', 'b'))).toMatchObject({ calls: 1445, totalMicros: 1_790_000, usable: 0.84 })
  expect(price(fromBenchmark(evidence, 'a', null))).toMatchObject({ calls: 1100, usable: 0.65 })
  // Nothing was measured for b then a, so it is never offered.
  expect(routes(evidence, ['a', 'b'], 2).map((r) => r.id)).toEqual(['a', 'b', 'a+b'])
  expect(routes(evidence, ['a'], 2).map((r) => r.id)).toEqual(['a'])
  expect(improve(fromBenchmark(evidence, 'a', 'b')).map((p) => p.id)).not.toContain('swap-a')
  const charged = { ...evidence, recovery: [{ first: 'a', then: 'b', usable: 19, calls: 30, spendMicros: 90_000 }] }
  expect(price(fromBenchmark(charged, 'a', 'b'))).toMatchObject({ calls: 1400, totalMicros: 2_000_000 })
})

it('refuses connections that make no sense, and says why', () => {
  const w = template('equity'), no = (from: string, port: Connection['port'], to: string) => refuse(w, { from, port, to })
  expect(no('five-api', 'data', 'rollup')).toBeUndefined()
  expect(no('five-api', 'data', 'daily')).toMatch(/needs Daily bars, not 5 min bars/)
  expect(no('daily-api', 'data', 'rollup')).toMatch(/needs 5 min bars/)
  expect(no('input', 'items', 'five')).toMatch(/through a source/)
  expect(no('five-api', 'data', 'thirty-api')).toMatch(/takes items/)
  const fx = template('fx')
  expect(refuse(fx, { from: 'check', port: 'fail', to: 'ecb' })).toMatch(/loop/)
  expect(refuse(fx, { from: 'check', port: 'fail', to: 'output' })).toMatch(/another source/)
})

it('explains what an unfinished workflow is missing', () => {
  expect(stops(BLANK).map((i) => i.text)).toEqual(['Nothing is connected to Result.'])
  expect(price({ ...BLANK, components: [] }).issues).toHaveLength(2)
  const w = template('fx'), twice = { ...w, connections: [...w.connections.filter((c) => c.port !== 'fail'), { from: 'input', port: 'items' as const, to: 'frankfurter' }] }
  expect(price(twice).issues.map((i) => i.text).join()).toMatch(/sent some items twice/)
  const looped = { ...w, connections: [...w.connections, { from: 'frankfurter', port: 'data' as const, to: 'check' }] }
  expect(stops(looped).map((i) => i.text).join()).toMatch(/loop/)
})

it('lays components out left to right without overlapping', () => {
  for (const { workflow: w } of TEMPLATES) {
    const nodes: GraphNode[] = w.components.map((c) => ({ id: c.id, kind: c.type, title: c.name, icon: null, outputs: c.type === 'check' ? [{ id: 'pass', label: 'Passes' }, { id: 'fail', label: 'Fails' }] : [], off: !price(w).parts[c.id]?.on }))
    const edges: GraphEdge[] = w.connections.map((c) => ({ id: wireId(c), from: c.from, out: c.port, to: c.to, in: 'in' })), { at, via } = arrange(nodes, edges)
    for (const c of w.connections) expect(at[c.to].x).toBeGreaterThan(at[c.from].x)
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => expect(Math.abs(at[a.id].x - at[b.id].x) >= WIDTH || at[a.id].y + heightOf(a) <= at[b.id].y || at[b.id].y + heightOf(b) <= at[a.id].y).toBe(true)))
    // A long connection never runs behind a card.
    for (const v of Object.values(via).flat()) for (const n of nodes) if (at[n.id].x === v.x) expect(v.y < at[n.id].y || v.y > at[n.id].y + heightOf(n)).toBe(true)
  }
})
