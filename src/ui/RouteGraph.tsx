'use client'
import { Check, Layers } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Route } from '../backend/contract.ts'
import { num, plural, price } from '../format.ts'
import { heightOf, WIDTH, type GraphEdge, type GraphNode, type Point } from '../graph/arrange.ts'
import { Graph, type Picked } from '../graph/Graph.tsx'
import { LETTERS } from './bits.tsx'
import { routeText, slotsOf } from './slots.ts'

/** One segment and the calls its inputs go through. `second` is how many of them need the second call, or null when that isn't known. */
export interface Stretch { id: string; label: string; inputs: number; route: Route; second: number | null }
interface Props {
  stretches: Stretch[]
  /** `tag` says how far to trust one, when it wasn't simply measured. */
  providers: { id: string; name: string; pricePerCall?: number; tag?: string }[]
  /** The title of the last component, and a line under it. */
  result: string
  note?: string
  selected?: string
  onSelect: (id?: string) => void
  /** Lets people rewire it. Gets the segments that change, with their new routes. */
  onWire?: (change: Record<string, Route>) => void
}

export const segmentStop = (id: string) => `segment/${id}`, firstStop = (provider: string) => `first/${provider}`, secondStop = (provider: string) => `second/${provider}`
const END = 'end', GAP = 60, HEADINGS = ['Segment', 'First call', 'If that fails', 'Result'].map((text, n) => ({ text, x: n * (WIDTH + GAP) }))

/** Every way the inputs could go, with the chosen one connected. Selecting a component traces it. */
export function RouteGraph({ stretches, providers, result, note, selected, onSelect, onWire }: Props) {
  const { nodes, edges, positions } = useMemo(() => {
    const links: GraphEdge[] = [], link = (from: string, out: string, to: string, by: string[], more: Partial<GraphEdge> = {}) => links.push({ id: `${from}>${to}`, from, out, to, in: 'in', by, off: !by.length, ...more })
    const by = (test: (s: Stretch) => boolean) => stretches.filter(test).map((s) => s.id)
    /** How many go on from `a`, to `b` or to anyone. Missing when it wasn't measured. */
    const goOn = (a: string, b?: string) => { const list = stretches.filter((s) => s.route.first === a && s.route.then && (!b || s.route.then === b)); return list.length && list.every((s) => s.second !== null) ? list.reduce((n, s) => n + s.second!, 0) : undefined }
    for (const s of stretches) for (const p of providers) link(segmentStop(s.id), 'out', firstStop(p.id), s.route.first === p.id ? [s.id] : [])
    for (const a of providers) {
      const several = new Set(stretches.filter((s) => s.route.first === a.id && s.route.then).map((s) => s.route.then)).size > 1
      for (const b of providers) if (b.id !== a.id) { const n = several ? goOn(a.id, b.id) : undefined; link(firstStop(a.id), 'fail', secondStop(b.id), by((s) => s.route.first === a.id && s.route.then === b.id), { tone: 'retry', ...(n !== undefined && { label: num(n) }) }) }
      link(firstStop(a.id), 'pass', END, by((s) => s.route.first === a.id))
      link(secondStop(a.id), 'out', END, by((s) => s.route.then === a.id))
    }
    const used = new Set(links.filter((l) => !l.off).flatMap((l) => [l.from, l.to])), letter = (n: number) => <b>{LETTERS[n]}</b>
    const nodes: GraphNode[] = [
      ...stretches.map((s) => ({ id: segmentStop(s.id), kind: 'segment', title: s.label, note: plural(s.inputs, 'input'), icon: <Layers />, outputs: [{ id: 'out' }], label: `Segment ${s.label}` })),
      ...providers.map((p, slot) => {
        const off = !used.has(firstStop(p.id)), inputs = stretches.filter((s) => s.route.first === p.id).reduce((n, s) => n + s.inputs, 0), backed = stretches.some((s) => s.route.first === p.id && s.route.then), fails = goOn(p.id)
        return {
          id: firstStop(p.id), kind: 'source', ...(slot < 3 && { slot }), tag: p.tag, off, title: p.name, note: p.pricePerCall === undefined ? 'First call' : `${price(p.pricePerCall)} a call`, icon: letter(slot), inputs: [{ id: 'in' }], label: `First call to ${p.name}${off ? ', not used' : ''}`,
          outputs: [{ id: 'pass', label: backed || off ? 'Passes' : 'Every answer', value: off || (backed && fails === undefined) ? undefined : num(inputs - (fails ?? 0)) }, { id: 'fail', label: 'Fails', value: fails === undefined ? undefined : num(fails) }],
        }
      }),
      ...providers.map((p, slot) => ({ id: secondStop(p.id), kind: 'source', ...(slot < 3 && { slot }), tag: p.tag, off: !used.has(secondStop(p.id)), title: p.name, note: 'Second call', icon: letter(slot), inputs: [{ id: 'in' }], outputs: [{ id: 'out' }], label: `Second call to ${p.name}${used.has(secondStop(p.id)) ? '' : ', not used'}` })),
      { id: END, kind: 'output', title: result, note, icon: <Check />, inputs: [{ id: 'in' }], label: `Result ${result}` },
    ]
    // Always the same places, so changing the goal moves the connections and nothing else.
    const column = (list: GraphNode[], x: number, gap: number): [string, Point][] => { let y = -(list.reduce((n, l) => n + heightOf(l), 0) + gap * (list.length - 1)) / 2; return list.map((l) => { const at: [string, Point] = [l.id, { x: x * (WIDTH + GAP), y }]; y += heightOf(l) + gap; return at }) }
    const n = stretches.length, m = providers.length, room = m > 3 ? 56 : 82, at = Object.fromEntries([...column(nodes.slice(0, n), 0, n > 3 ? 24 : 82), ...column(nodes.slice(n, n + m), 1, 24), ...column(nodes.slice(n + m, n + 2 * m), 2, room), ...column(nodes.slice(-1), 3, 0)])
    // An answer that passes goes straight to the result, through the nearest gap between the second calls.
    const seconds = providers.map((p) => at[secondStop(p.id)].y), gaps = [seconds[0] - room / 2, ...seconds.map((y) => y + 54 + room / 2)]
    for (const l of links) if (l.to === END && l.out === 'pass') {
      const middle = (at[l.from].y + 67) * 0.55 + (at[END].y + 27) * 0.45
      l.via = [{ x: 2 * (WIDTH + GAP), y: gaps.reduce((a, b) => (Math.abs(b - middle) < Math.abs(a - middle) ? b : a)) }]
    }
    return { nodes, edges: links, positions: at }
  }, [stretches, providers, result, note])
  const slots = slotsOf(providers), of = (id: string) => id.slice(id.indexOf('/') + 1), through = (id: string) => stretches.filter((s) => s.route.first === of(id))
  /** With a segment picked, only that one changes. Otherwise everything that goes the same way does. */
  const touched = (id: string) => { const all = through(id), one = all.filter((s) => segmentStop(s.id) === selected); return one.length ? one : all }
  const isFirst = (id: string) => id.startsWith('first/'), isSecond = (id: string) => id.startsWith('second/')
  const wiring = onWire && {
    refuse: (from: { node: string; port: string }, to: { node: string }) => {
      if (from.node.startsWith('segment/')) return isFirst(to.node) ? undefined : 'A segment starts with a first call.'
      if (isSecond(from.node) || from.port === 'pass') return to.node === END ? 'This already goes to the result.' : 'An answer that passes is finished.'
      if (!isSecond(to.node)) return 'What fails goes to a second call.'
      if (of(from.node) === of(to.node)) return 'Asking the same one again rarely helps.'
      return through(from.node).length ? undefined : `Connect a segment to ${slots[of(from.node)].name} first.`
    },
    onConnect: (from: { node: string }, to: { node: string }) => {
      if (isFirst(to.node)) { const s = stretches.find((x) => segmentStop(x.id) === from.node)!, first = of(to.node); onWire({ [s.id]: { first, then: s.route.then === first ? null : s.route.then } }) }
      else onWire(Object.fromEntries(touched(from.node).map((s) => [s.id, { first: s.route.first, then: of(to.node) }])))
    },
    onRemove: (p: Picked) => {
      const edge = 'edge' in p ? edges.find((e) => e.id === p.edge) : undefined
      if (edge?.tone !== 'retry') return edge?.from.startsWith('segment/') ? 'Every segment needs a first call. Connect it to another one instead.' : 'Only a second call can be removed.'
      onSelect(undefined)
      onWire(Object.fromEntries(touched(edge.from).filter((s) => s.route.then === of(edge.to)).map((s) => [s.id, { first: s.route.first, then: null }])))
    },
  }
  const [edge, setEdge] = useState<string>(), [moved, setMoved] = useState<Record<string, Point>>({}), free = Object.keys(moved).length > 0
  return (
    <Graph
      label={`The route. ${stretches.map((s) => `${s.label}: ${routeText(s.route, slots)}`).join('. ')}. Arrow keys move the picture, plus and minus zoom.`}
      nodes={nodes} edges={free ? edges.map(({ via: _, ...e }) => e) : edges} positions={{ ...positions, ...moved }} headings={free ? undefined : HEADINGS} trace
      onMove={(id, to) => setMoved((m) => ({ ...m, [id]: to }))} onTidy={free ? () => setMoved({}) : undefined}
      picked={edge ? { edge } : selected ? { node: selected } : undefined} onPick={(p) => { setEdge(p && 'edge' in p ? p.edge : undefined); if (!p || 'node' in p) onSelect(p?.node) }} {...wiring}
    />
  )
}
