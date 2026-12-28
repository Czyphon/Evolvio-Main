// Where components and their ports sit. Card sizes follow from what a card holds, so wires can be drawn without measuring the page.

import type { ReactNode } from 'react'

export interface Point { x: number; y: number }
/** One place a connection can start or end. A port with a label gets its own row on the card. */
export interface Port { id: string; label?: string; value?: string }
export interface GraphNode {
  id: string
  /** What sort of component it is, for the icon's color and for screen readers. */
  kind: string
  title: string
  note?: string
  icon: ReactNode
  /** A provider's letter and color. */
  slot?: number
  inputs?: Port[]
  outputs?: Port[]
  /** Available, but not part of what is chosen. */
  off?: boolean
  problem?: boolean
  /** Just proposed, so it stands out. */
  fresh?: boolean
  /** A word or two on how far to trust it, such as "est.". */
  tag?: string
  /** Its full name for screen readers, when the title isn't enough. */
  label?: string
  /** Words for people. The card is only these, and nothing connects to it. */
  words?: string
}
export interface GraphEdge {
  id: string
  from: string
  out: string
  to: string
  in: string
  /** `retry` carries what failed a check. */
  tone?: 'retry'
  off?: boolean
  problem?: boolean
  fresh?: boolean
  gone?: boolean
  label?: string
  /** Left ends of the level stretches it takes through columns on the way. */
  via?: Point[]
  /** Groups that go this way. Tracing one lights every connection with the same group. */
  by?: string[]
}
export interface End { node: string; port: string }

export const WIDTH = 192, HEAD = 54, ROW = 26, FOOT = 6
const rows = (n: GraphNode) => Math.max(...[n.inputs, n.outputs].map((list) => list?.filter((p) => p.label).length ?? 0))
/** Lines a text takes on a card, near enough to size the card before it is drawn. */
const linesOf = (text: string) => text.split('\n').reduce((sum, part) => { let lines = 1, used = 0; for (const word of part.split(' ')) { if (used && used + word.length + 1 > 25) { lines++; used = word.length } else used += word.length + +!!used; lines += Math.max(0, Math.ceil(word.length / 25) - 1) } return sum + lines }, 0)
export const heightOf = (n: GraphNode) => (n.words !== undefined ? 24 + linesOf(n.words) * 18 : HEAD + (rows(n) ? rows(n) * ROW + FOOT : 0))
/** How far down a card a port sits. */
export function portAt(node: GraphNode, side: 'inputs' | 'outputs', id: string) {
  const list = node[side] ?? [], n = list.filter((p) => p.label).findIndex((p) => p.id === id)
  return n < 0 ? HEAD / 2 : HEAD + (n + 0.5) * ROW
}

export interface Layout { at: Record<string, Point>; /** Where a long connection crosses each column between its ends, so it never runs behind a card. */ via: Record<string, Point[]> }
interface Item { id: string; height: number; kind: string; off: boolean; node?: GraphNode }
interface Link { from: string; out: number; to: string; in: number }
const LANE = 10

/** Lays components out from left to right in the order things flow, with as few crossings and bends as a few passes can find. */
export function arrange(nodes: GraphNode[], edges: GraphEdge[], gapX = 58, gapY = 30): Layout {
  const byId = new Map(nodes.map((n) => [n.id, n])), real = edges.filter((e) => !e.gone && byId.has(e.from) && byId.has(e.to))
  const layer = new Map(nodes.map((n) => [n.id, 0]))
  // Longest path. Bounded, so a loop can't hang it.
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false
    for (const e of real) if (layer.get(e.to)! < layer.get(e.from)! + 1 && layer.get(e.from)! < nodes.length) { layer.set(e.to, layer.get(e.from)! + 1); changed = true }
    if (!changed) break
  }
  const last = Math.max(0, ...layer.values()), touches = (id: string) => real.some((e) => e.from === id || e.to === id)
  // Results line up at the end, and unconnected components sit with the ones they are like.
  for (const n of nodes) {
    if (n.kind === 'output' && !real.some((e) => e.from === n.id)) layer.set(n.id, Math.max(last, 1))
    else if (!touches(n.id)) layer.set(n.id, Math.max(...nodes.filter((o) => o.kind === n.kind && touches(o.id)).map((o) => layer.get(o.id)!), n.kind === 'input' ? 0 : 1))
  }
  const columns = new Map<number, Item[]>(), put = (column: number, item: Item) => columns.set(column, [...(columns.get(column) ?? []), item])
  for (const n of nodes) put(layer.get(n.id)!, { id: n.id, height: heightOf(n), kind: n.kind, off: !!n.off || n.words !== undefined, node: n })
  // A connection that skips columns gets a lane of its own in each one.
  const links: Link[] = [], lanes = new Map<string, string[]>()
  for (const e of real) {
    const start = layer.get(e.from)!, end = layer.get(e.to)!, out = portAt(byId.get(e.from)!, 'outputs', e.out), into = portAt(byId.get(e.to)!, 'inputs', e.in)
    let from = e.from, at = out
    for (let c = start + 1; c < end; c++) {
      const id = `${e.id}@${c}`
      put(c, { id, height: LANE, kind: 'lane', off: false })
      lanes.set(e.id, [...(lanes.get(e.id) ?? []), id])
      links.push({ from, out: at, to: id, in: LANE / 2 })
      from = id
      at = LANE / 2
    }
    links.push({ from, out: at, to: e.to, in: into })
  }
  const y = new Map<string, number>(), order = [...columns.keys()].sort((a, b) => a - b)
  const space = (a: Item, b: Item) => (a.kind === 'lane' || b.kind === 'lane' ? 20 : gapY)
  for (const c of order) { let at = 0; columns.get(c)!.forEach((n, i, list) => { y.set(n.id, at); at += n.height + (list[i + 1] ? space(n, list[i + 1]) : 0) }) }
  /** Where an item would have to sit for its wires to run level. */
  const wanted = (id: string, side: 'from' | 'to') => {
    const near = links.filter((l) => l[side === 'from' ? 'to' : 'from'] === id)
    return near.length ? near.reduce((sum, l) => sum + y.get(l[side])! + (side === 'from' ? l.out - l.in : l.in - l.out), 0) / near.length : undefined
  }
  for (let pass = 0; pass < 8; pass++) {
    const side = pass % 2 ? 'to' : 'from'
    for (const c of pass % 2 ? [...order].reverse() : order) {
      const list = columns.get(c)!.map((n, i) => ({ n, i, want: wanted(n.id, side) ?? y.get(n.id)! })).sort((a, b) => Number(a.n.off) - Number(b.n.off) || a.want - b.want || a.i - b.i)
      const spots = list.map((l) => l.want)
      for (let i = 1; i < list.length; i++) spots[i] = Math.max(spots[i], spots[i - 1] + list[i - 1].n.height + space(list[i - 1].n, list[i].n))
      // Pushing down moved the group, so bring it back to where it wanted to be on average.
      const drift = spots.reduce((sum, s, i) => sum + s - list[i].want, 0) / Math.max(1, list.length)
      list.forEach((l, i) => y.set(l.n.id, spots[i] - drift))
      columns.set(c, list.map((l) => l.n))
    }
  }
  const top = Math.min(...nodes.map((n) => y.get(n.id)!)), x = (column: number) => order.indexOf(column) * (WIDTH + gapX)
  return {
    at: Object.fromEntries(nodes.map((n) => [n.id, { x: x(layer.get(n.id)!), y: Math.round(y.get(n.id)! - top) }])),
    via: Object.fromEntries([...lanes].map(([id, list]) => [id, list.map((lane) => ({ x: x(Number(lane.slice(lane.lastIndexOf('@') + 1))), y: Math.round(y.get(lane)! - top + LANE / 2) }))])),
  }
}

/** Finds room for components that have no place yet, next to what feeds them. Everything that has one stays exactly where it is. */
export function settle(nodes: GraphNode[], edges: GraphEdge[], positions: Record<string, Point>): Record<string, Point> {
  const waiting = nodes.filter((n) => !positions[n.id])
  if (!waiting.length) return positions
  if (waiting.length === nodes.length) return arrange(nodes, edges).at
  const at = { ...positions }, placed = () => nodes.filter((n) => at[n.id]), step = WIDTH + 58
  // Whoever is fed by something already placed goes first, so a chain of new ones follows on.
  while (waiting.length) {
    const next = Math.max(0, waiting.findIndex((n) => edges.some((e) => !e.gone && e.to === n.id && at[e.from]))), [n] = waiting.splice(next, 1), others = placed()
    const from = edges.find((e) => !e.gone && e.to === n.id && at[e.from]), to = edges.find((e) => !e.gone && e.from === n.id && at[e.to])
    const spot = from ? { x: at[from.from].x + step, y: at[from.from].y } : to ? { x: at[to.to].x - step, y: at[to.to].y } : { x: Math.min(...others.map((o) => at[o.id].x)) + step, y: Math.max(...others.map((o) => at[o.id].y + heightOf(o))) + 30 }
    for (;;) {
      const under = others.filter((o) => Math.abs(at[o.id].x - spot.x) < WIDTH + 16 && spot.y < at[o.id].y + heightOf(o) + 16 && at[o.id].y < spot.y + heightOf(n) + 16)
      if (!under.length) break
      spot.y = Math.max(...under.map((o) => at[o.id].y + heightOf(o))) + 30
    }
    at[n.id] = spot
  }
  return at
}

/** Level stretches that take a connection past the cards in its way, for cards that were placed by hand. */
export function around(a: Point, b: Point, cards: { x: number; y: number; height: number }[]): Point[] {
  const via: Point[] = [], ahead = cards.filter((c) => c.x > a.x && c.x + WIDTH < b.x).sort((p, q) => p.x - q.x)
  let at = a, past = -Infinity
  for (const c of ahead) {
    if (c.x < past) continue
    const y = at.y + ((b.y - at.y) * (c.x + WIDTH / 2 - at.x)) / Math.max(1, b.x - at.x), column = ahead.filter((o) => Math.abs(o.x - c.x) < WIDTH), blocked = (level: number) => column.some((o) => level > o.y - 11 && level < o.y + o.height + 11)
    if (!blocked(y)) continue
    const level = column.flatMap((o) => [o.y - 14, o.y + o.height + 14]).filter((l) => !blocked(l)).sort((p, q) => Math.abs(p - y) - Math.abs(q - y))[0]
    if (level === undefined) continue
    via.push({ x: c.x, y: level })
    at = { x: c.x + WIDTH, y: level }
    past = at.x
  }
  return via
}
