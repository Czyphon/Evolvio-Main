// How a workflow looks on the canvas.

import { Combine, Flag, Gauge, Globe, History, ListFilter, Merge, Scale, ShieldCheck, Split, StickyNote, Table2, UserCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { PORTS, trusted, wireId } from '../../dummy/engine/workflow.ts'
import { num, pct } from '../format.ts'
import { arrange, heightOf, portAt, WIDTH, type GraphEdge, type GraphNode } from '../graph/arrange.ts'
import { LETTERS } from '../ui/bits.tsx'
import type { Change, Component, Kind, Quote, Trace, Workflow } from './contract.ts'

export const ICONS: Record<Kind, ReactNode> = {
  input: <Table2 />, source: <Globe />, check: <ShieldCheck />, transform: <Combine />, output: <Flag />, cache: <History />, split: <Split />, filter: <ListFilter />, limit: <Gauge />, merge: <Merge />, vote: <Scale />, review: <UserCheck />, note: <StickyNote />,
}
export const KIND: Record<Kind, { name: string; about: string }> = {
  input: { name: 'Input', about: 'What goes through' }, output: { name: 'Output', about: 'What you need at the end' }, note: { name: 'Note', about: 'Words for whoever reads this' },
  filter: { name: 'Filter', about: 'Leaves out what you don’t need' }, cache: { name: 'Memory', about: 'Never asks for the same thing twice' }, limit: { name: 'Limit', about: 'Stops at a number of items' }, split: { name: 'Split', about: 'Sends a share each way' },
  source: { name: 'Source', about: 'A service to ask' }, check: { name: 'Check', about: 'Sorts good answers from bad' }, vote: { name: 'Compare', about: 'Keeps what sources agree on' }, merge: { name: 'Join', about: 'Puts answers together' },
  transform: { name: 'Transform', about: 'Works something out locally' }, review: { name: 'Person', about: 'Someone answers what is left' },
}
const small = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }), whole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const money = (micros: number) => (micros && Math.abs(micros) < 1_000_000 ? small : whole).format(micros / 1e6)
export const about = (n: number) => (n < 100 && n % 1 ? n.toFixed(1) : num(Math.round(n)))

/** What a card says under its name: what is expected, or what a test saw. */
function noteOf(c: Component, w: Workflow, quote: Quote, trace?: Trace) {
  const part = quote.parts[c.id], seen = trace?.parts[c.id]
  if (c.type === 'note') return ''
  if (trace) {
    if (!seen) return 'Not in use'
    if (c.type === 'source') return seen.items ? `${num(seen.passed)} of ${num(seen.items)} passed` : 'Never asked'
    if (c.type === 'output') return `${num(seen.passed)} of ${num(trace.items.filter((i) => i.state !== 'skipped').length)} usable`
    return c.type === 'input' ? `${num(seen.items)} tested` : `${num(seen.items)} came through`
  }
  if (c.type === 'input') return `${num(c.items)} a ${w.per}`
  if (!part?.on) return 'Not in use'
  switch (c.type) {
    case 'source': return `${about(part.calls)} calls, ${money(part.micros)}`
    case 'check': return 'Before it counts'
    case 'transform': return part.micros ? money(part.micros) : 'No extra calls'
    case 'cache': return `${pct(c.hitRate, 0)} already known`
    case 'split': return `${pct(c.share, 0)} and ${pct(1 - c.share, 0)}`
    case 'filter': return `Keeps ${pct(c.keepRate, 0)}`
    case 'limit': return `At most ${num(c.max)}`
    case 'merge': return 'Waits for every source'
    case 'vote': return `${pct(c.agreeRate, 0)} agree`
    case 'review': return `${about(part.items)} items, ${money(part.micros)}`
    case 'output': return `${pct(quote.outputs.find((o) => o.id === c.id)?.usable ?? 0)} usable`
  }
}

/** `changes` draws a proposal over what is there: new connections stand out and old ones fade. `trace` shows what a test saw in place of what is expected. */
export function toGraph(w: Workflow, quote: Quote, changes: Change[] = [], existing?: Workflow, trace?: Trace): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const letters = w.evidence ? w.components.filter((c) => c.type === 'source').map((c) => c.id) : []
  const byId = new Map(w.components.map((c) => [c.id, c])), added = new Set(changes.filter((c) => c.op === 'add').map((c) => wireId(c.connection)))
  const nodes = w.components.map((c): GraphNode => {
    const part = quote.parts[c.id], on = !!part?.on || c.type === 'note', slot = letters.indexOf(c.id), note = noteOf(c, w, quote, trace)
    const out = (port: string) => { const n = part && w.connections.filter((x) => x.from === c.id && x.port === port).map((x) => (trace ? trace.wires[wireId(x)] ?? 0 : quote.wires[wireId(x)])); return on && n?.length ? about(Math.max(...n)) : undefined }
    return {
      id: c.id, kind: c.type, title: c.name, note, off: !on, icon: slot >= 0 ? <b>{LETTERS[slot] ?? '?'}</b> : ICONS[c.type], ...(slot >= 0 && slot < 3 && { slot }), ...(c.type === 'note' && { words: c.name }),
      ...(c.type === 'source' && w.evidence && !trusted(c) && { tag: 'est.' }),
      inputs: c.type === 'input' || c.type === 'note' ? [] : [{ id: 'in' }], outputs: PORTS[c.type].map((p) => (p.label ? { id: p.port, label: p.label, value: out(p.port) } : { id: p.port })),
      problem: quote.issues.some((i) => i.at === c.id && i.level === 'stop'), fresh: !!existing && !existing.components.some((x) => x.id === c.id),
      label: `${KIND[c.type].name}: ${c.name}${note && `, ${note}`}`,
    }
  })
  const edge = (x: Workflow['connections'][number], more: Partial<GraphEdge> = {}): GraphEdge => ({ id: wireId(x), from: x.from, out: x.port, to: x.to, in: 'in', ...(x.port === 'fail' && { tone: 'retry' as const }), ...more })
  return {
    nodes,
    edges: [
      ...w.connections.map((x) => edge(x, { fresh: added.has(wireId(x)), problem: !quote.parts[x.from]?.on || !quote.parts[x.to]?.on })),
      ...changes.filter((c) => c.op === 'remove' && byId.has(c.connection.from) && byId.has(c.connection.to)).map((c) => edge(c.connection, { gone: true })),
    ],
  }
}

/** A workflow at a glance, for choosing one. */
export function Thumbnail({ workflow, quote }: { workflow: Workflow; quote: Quote }) {
  const { nodes, edges } = toGraph(workflow, quote), { at } = arrange(nodes, edges), byId = new Map(nodes.map((n) => [n.id, n]))
  const right = Math.max(...nodes.map((n) => at[n.id].x + WIDTH)), bottom = Math.max(...nodes.map((n) => at[n.id].y + heightOf(n)))
  return (
    <svg viewBox={`-6 -6 ${right + 12} ${bottom + 12}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {edges.map((e) => { const a = { x: at[e.from].x + WIDTH, y: at[e.from].y + portAt(byId.get(e.from)!, 'outputs', e.out) }, b = { x: at[e.to].x, y: at[e.to].y + portAt(byId.get(e.to)!, 'inputs', e.in) }; return <path key={e.id} d={`M${a.x} ${a.y}C${a.x + 40} ${a.y} ${b.x - 40} ${b.y} ${b.x} ${b.y}`} strokeDasharray={e.tone ? '14 10' : undefined} /> })}
      {nodes.map((n) => <rect key={n.id} className={n.off ? 'off' : undefined} x={at[n.id].x} y={at[n.id].y} width={WIDTH} height={heightOf(n)} rx="12" strokeWidth="4" />)}
    </svg>
  )
}
