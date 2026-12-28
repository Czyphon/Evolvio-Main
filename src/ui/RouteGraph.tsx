'use client'
import { Check, LayoutGrid, Layers, Minus, Plus, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Route } from '../backend/contract.ts'
import { num, plural } from '../format.ts'
import { LETTERS } from './bits.tsx'
import { useSize } from './measure.ts'
import { routeText, slotsOf } from './slots.ts'

/** One segment and the calls its inputs go through. `second` is how many of them need the second call, or null when that isn't known. */
export interface Stretch { id: string; label: string; inputs: number; route: Route; second: number | null }
interface Props {
  stretches: Stretch[]
  providers: { id: string; name: string }[]
  /** Written under the last stop. */
  result: string
  selected?: string
  onSelect: (id?: string) => void
}
interface Stop { id: string; column: number; at: number; name: string; what: string; slot?: number; Icon?: LucideIcon }
/** `by` lists the segments that go this way. Empty means it was possible, but not chosen. */
interface Link { from: string; to: string; label: string; by: string[] }

export const segmentStop = (id: string) => `segment/${id}`, firstStop = (provider: string) => `first/${provider}`, secondStop = (provider: string) => `second/${provider}`
const COLUMNS = ['Segment', 'First call', 'If that fails', 'Result']
const END = 'end', clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const STEPS: Record<string, [number, number]> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }

/** Every way the inputs could go, with the chosen one lit. Stops can be dragged, and selecting one traces it. */
export function RouteGraph({ stretches, providers, result, selected, onSelect }: Props) {
  const [box, size] = useSize<HTMLDivElement>()
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({}), [view, setView] = useState({ x: 0, y: 0, k: 1 }), [hovered, setHovered] = useState<string>()
  const drag = useRef<{ id?: string; x: number; y: number; moved: boolean }>(null)
  const slots = slotsOf(providers)

  const row = (n: number, of: number) => (n + 0.5) / of
  const stops: Stop[] = [
    ...stretches.map((s, n) => ({ id: segmentStop(s.id), column: 0, at: row(n, stretches.length), name: s.label, what: 'Segment', Icon: Layers })),
    ...providers.map((p, n) => ({ id: firstStop(p.id), column: 1, at: row(n, providers.length), name: p.name, what: 'First call to', slot: n })),
    ...providers.map((p, n) => ({ id: secondStop(p.id), column: 2, at: row(n, providers.length), name: p.name, what: 'Second call to', slot: n })),
    // Off the middle, so lines from the first call pass between the second ones.
    { id: END, column: 3, at: providers.length % 2 ? 0.66 : 0.5, name: result, what: 'Result', Icon: Check },
  ]
  const by = (test: (s: Stretch) => boolean) => stretches.filter(test).map((s) => s.id)
  const goOn = (a: string, b: string) => {
    const known = stretches.filter((s) => s.route.first === a && s.route.then === b).map((s) => s.second)
    return known.includes(null) ? '' : `${num(known.reduce<number>((n, s) => n + s!, 0))} fail the checks`
  }
  const links: Link[] = [
    ...stretches.flatMap((s) => providers.map((p) => ({ from: segmentStop(s.id), to: firstStop(p.id), label: plural(s.inputs, 'input'), by: s.route.first === p.id ? [s.id] : [] }))),
    ...providers.flatMap((a) => providers.filter((b) => b.id !== a.id).map((b) => ({ from: firstStop(a.id), to: secondStop(b.id), label: goOn(a.id, b.id), by: by((s) => s.route.first === a.id && s.route.then === b.id) }))),
    ...providers.map((p) => ({ from: firstStop(p.id), to: END, label: '', by: by((s) => s.route.first === p.id) })),
    ...providers.map((p) => ({ from: secondStop(p.id), to: END, label: '', by: by((s) => s.route.then === p.id) })),
  ]
  const used = new Set(links.filter((l) => l.by.length).flatMap((l) => [l.from, l.to]))
  /** The whole way of every segment that passes a stop. For an unused stop, just the lines that touch it. */
  const trace = (id: string) => {
    const touching = links.filter((l) => l.from === id || l.to === id), passing = new Set(touching.flatMap((l) => l.by))
    return new Set(passing.size ? links.filter((l) => l.by.some((s) => passing.has(s))) : touching)
  }
  const focus = hovered ?? selected, lit = focus && stops.some((s) => s.id === focus) ? trace(focus) : undefined
  const bright = lit && new Set([focus!, ...[...lit].flatMap((l) => [l.from, l.to])])

  // Laid out in the space there is, so names stay readable at any size.
  const width = size.width || 900, height = size.height || 480, unit = clamp(Math.min(width / 860, height / 440), 0.92, 1.5), W = width / unit, H = height / unit
  const side = clamp(W * 0.1, 48, 130), top = 58, bottom = 92, column = (n: number) => side + (n * (W - 2 * side)) / 3
  const spot = new Map(stops.map((s) => [s.id, { x: column(s.column) + (moved[s.id]?.x ?? 0), y: top + s.at * (H - top - bottom) + (moved[s.id]?.y ?? 0) }]))

  const zoom = (factor: number, cx = width / 2, cy = height / 2) => setView((v) => { const k = clamp(v.k * factor, 0.5, 2.5); return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k } })
  const tidy = () => { setMoved({}); setView({ x: 0, y: 0, k: 1 }) }
  const zoomer = useRef(zoom)
  zoomer.current = zoom
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomer.current(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [box])

  const down = (e: PointerEvent, id?: string) => {
    if (e.button !== 0) return
    e.stopPropagation()
    box.current?.setPointerCapture?.(e.pointerId)
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y, { id } = d
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    Object.assign(d, { moved: true, x: e.clientX, y: e.clientY })
    if (id) setMoved((m) => ({ ...m, [id]: { x: (m[id]?.x ?? 0) + dx / view.k / unit, y: (m[id]?.y ?? 0) + dy / view.k / unit } }))
    else setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) onSelect(d.id)
  }
  const keys = (e: KeyboardEvent) => {
    const step = STEPS[e.key]
    if (step) { e.preventDefault(); setView((v) => ({ ...v, x: v.x + step[0], y: v.y + step[1] })) }
    else if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === '0') tidy()
    else if (e.key === 'Escape') onSelect(undefined)
  }

  return (
    <div className="canvas" ref={box} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null }} onKeyDown={keys}>
      <svg role="group" tabIndex={0} aria-label={`The route. ${stretches.map((s) => `${s.label}: ${routeText(s.route, slots)}`).join('. ')}. Arrow keys move the picture, plus and minus zoom.`}>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k * unit})`}>
          {COLUMNS.map((name, n) => <text key={name} className="column" x={column(n)} y="24">{name}</text>)}
          {/* Chosen lines go last, so nothing covers them. */}
          {[...links].sort((a, b) => a.by.length - b.by.length).map((l) => {
            const a = spot.get(l.from)!, b = spot.get(l.to)!, bend = (b.x - a.x) * 0.45
            return (
              <g key={`${l.from}>${l.to}`} className={`link${l.by.length ? ' hot' : ''}${lit && !lit.has(l) ? ' dim' : ''}`}>
                <path d={`M${a.x} ${a.y}C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`} />
                {lit?.has(l) && l.by.length > 0 && l.label && <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 7}>{l.label}</text>}
              </g>
            )
          })}
          {stops.map((s) => {
            const { x, y } = spot.get(s.id)!, hot = used.has(s.id)
            return (
              <g
                key={s.id} role="button" tabIndex={0} aria-pressed={s.id === selected} aria-label={`${s.what} ${s.name}${hot ? '' : ', not used'}`}
                className={`node${s.slot === undefined ? '' : ` provider line-${s.slot}`}${hot ? ' hot' : ''}${bright && !bright.has(s.id) ? ' dim' : ''}`} transform={`translate(${x} ${y})`}
                onPointerDown={(e) => down(e, s.id)} onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !drag.current) setHovered(s.id) }} onPointerLeave={() => setHovered(undefined)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.id) } }}
              >
                <circle className="ring" r="29" /><circle className="disc" r="22" />
                {s.Icon ? <s.Icon x={-10} y={-10} width={20} height={20} strokeWidth={1.9} aria-hidden /> : <text className="letter" y="6">{LETTERS[s.slot!]}</text>}
                <text y="42">{s.name}</text>
              </g>
            )
          })}
        </g>
      </svg>
      <div className="canvas-tools" role="group" aria-label="Picture controls" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)}><Minus /></button>
        <button type="button" title="Put everything back" aria-label="Put everything back" onClick={tidy}><LayoutGrid /></button>
      </div>
    </div>
  )
}
