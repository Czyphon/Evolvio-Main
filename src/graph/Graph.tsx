'use client'
import { Maximize, Minus, Plus, Sparkles, Trash2, TriangleAlert, Wand2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useSize } from '../ui/measure.ts'
import { around, arrange, heightOf, portAt, WIDTH, type End, type GraphEdge, type GraphNode, type Point, type Port } from './arrange.ts'
import './graph.css'

export type Picked = { node: string } | { edge: string }
export const DRAG_TYPE = 'application/x-evolvio-component'
interface Props {
  /** What the whole picture shows, in words. */
  label: string
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Places that differ from the automatic ones. */
  positions?: Record<string, Point>
  onMove?: (id: string, to: Point) => void
  onTidy?: () => void
  /** Whether cards stay where they were put. Off means the picture rearranges itself as it changes. */
  locked?: boolean
  /** Turns that on or off. `places` is where everything is at that moment. */
  onLock?: (locked: boolean, places: Record<string, Point>) => void
  picked?: Picked
  onPick?: (picked?: Picked) => void
  /** Why two ports can't be connected, or nothing when they can. */
  refuse?: (from: End, to: End) => string | undefined
  onConnect?: (from: End, to: End) => void
  /** May answer with why it has to stay. */
  onRemove?: (picked: Picked) => string | void
  /** Something from a palette was dropped here. `places` is where everything else is. */
  onAdd?: (what: string, at: Point, places: Record<string, Point>) => void
  /** Lights the way one thing went, and nothing else. */
  path?: { cards: string[]; wires: string[] }
  headings?: { x: number; text: string }[]
  /** Lights everything a component is part of while it is hovered or picked. */
  trace?: boolean
  /** Full-screen editors pan with the wheel. Pictures inside a page leave it for scrolling. */
  wheel?: boolean
  /** Space at the left that something else covers. */
  inset?: number
  children?: ReactNode
}
interface Drag { node?: string; from?: End; x: number; y: number; start?: Point; moved: boolean }

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const STEP: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } }
const same = (a?: End, b?: End) => !!a && !!b && a.node === b.node && a.port === b.port
const SNAP = 8, PAD = 28

const bend = (a: Point, b: Point) => { const by = b.x > a.x ? Math.max(24, (b.x - a.x) * 0.5) : 60 + (a.x - b.x) * 0.3; return `C${a.x + by} ${a.y} ${b.x - by} ${b.y} ${b.x} ${b.y}` }
/** From port to port, running level through any column on the way. */
function curve(a: Point, b: Point, via: Point[] = []) {
  let path = `M${a.x} ${a.y}`, at = a
  for (const v of via) { const out = { x: v.x + WIDTH, y: v.y }; path += `${bend(at, v)}H${out.x}`; at = out }
  return path + bend(at, b)
}

/** Components joined by connections. Every graph in the product is this one. */
export function Graph({ label, nodes, edges, positions, onMove, onTidy, locked, onLock, path, picked, onPick, refuse, onConnect, onRemove, onAdd, headings, trace, wheel, inset = 0, children }: Props) {
  const [box, size] = useSize<HTMLDivElement>()
  const [moved, setMoved] = useState<{ x: number; y: number; k: number }>(), [hovered, setHovered] = useState<string>(), [hoveredEdge, setHoveredEdge] = useState<string>()
  const [from, setFrom] = useState<End>(), [cursor, setCursor] = useState<Point>(), [over, setOver] = useState<End>(), [said, setSaid] = useState(''), [dropping, setDropping] = useState(false), [tidied, setTidied] = useState(0)
  const drag = useRef<Drag>(null)
  const shape = nodes.map((n) => `${n.id}:${heightOf(n)}:${n.kind}:${n.off ? 0 : 1}`).join() + '|' + edges.map((e) => `${e.from}.${e.out}>${e.to}${e.gone ? 0 : 1}`).join()
  const auto = useMemo(() => arrange(nodes, edges), [shape]) // eslint-disable-line react-hooks/exhaustive-deps
  const byId = new Map(nodes.map((n) => [n.id, n])), spot = (id: string) => positions?.[id] ?? auto.at[id] ?? { x: 0, y: 0 }
  const name = (id: string) => byId.get(id)?.title ?? id, places = () => Object.fromEntries(nodes.map((n) => [n.id, spot(n.id)]))

  // ------------------------------------------------ The view
  const width = size.width || 900, height = size.height || 460
  const left = Math.min(...nodes.map((n) => spot(n.id).x)), top = Math.min(...nodes.map((n) => spot(n.id).y)) - (headings ? 34 : 0)
  const right = Math.max(...nodes.map((n) => spot(n.id).x + WIDTH)), bottom = Math.max(...nodes.map((n) => spot(n.id).y + heightOf(n)))
  const fit = () => {
    const room = width - inset, k = clamp(Math.min((room - 2 * PAD) / Math.max(1, right - left), (height - 2 * PAD) / Math.max(1, bottom - top)), width < 480 ? 0.6 : 0.5, 1.1)
    // Too big to show whole: start where things start.
    const x = inset + ((right - left) * k > room - PAD ? 16 : (room - (right - left) * k) / 2)
    return { k, x: x - left * k, y: Math.max(16, (height - (bottom - top) * k) / 2) - top * k }
  }
  const view = moved ?? fit()
  // With the layout switched off the view stays put too, so a change never moves what someone is looking at.
  useEffect(() => { if (locked && size.width) setMoved((m) => m ?? fit()) }, [locked, size.width > 0, tidied]) // eslint-disable-line react-hooks/exhaustive-deps
  const inView = (id: string, whole = false) => { const at = spot(id), n = byId.get(id)!, x = at.x * view.k + view.x, y = at.y * view.k + view.y, w = WIDTH * view.k, h = heightOf(n) * view.k; return whole ? x >= inset && y >= 0 && x + w <= width && y + h <= height : x + w > inset + 12 && y + h > 12 && x < width - 12 && y < height - 12 }
  const suggested = nodes.filter((n) => n.fresh).map((n) => n.id).join(), chosenId = picked && 'node' in picked ? picked.node : ''
  useEffect(() => { if (moved && suggested && !suggested.split(',').every((id) => inView(id, true))) setMoved(fit()) }, [suggested]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (moved && chosenId && byId.has(chosenId) && !inView(chosenId)) { const at = spot(chosenId); setMoved({ ...view, x: inset + (width - inset) / 2 - (at.x + WIDTH / 2) * view.k, y: height / 2 - (at.y + 27) * view.k }) } }, [chosenId]) // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (factor: number, cx = width / 2, cy = height / 2) => setMoved((m) => { const v = m ?? fit(), k = clamp(v.k * factor, 0.35, 2); return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k } })
  const pan = (dx: number, dy: number) => setMoved((m) => { const v = m ?? fit(); return { ...v, x: v.x + dx, y: v.y + dy } })
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(''), 3200); return () => clearTimeout(t) }, [said])
  const live = useRef({ zoom, pan })
  live.current = { zoom, pan }
  useEffect(() => {
    const el = box.current
    if (!el) return
    const turn = (e: WheelEvent) => {
      const pinch = e.ctrlKey || e.metaKey
      if (!pinch && !wheel) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (pinch) live.current.zoom(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
      else live.current.pan(-e.deltaX, -e.deltaY)
    }
    el.addEventListener('wheel', turn, { passive: false })
    return () => el.removeEventListener('wheel', turn)
  }, [box, wheel])
  const place = (e: { clientX: number; clientY: number }): Point => { const r = box.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k } }

  const remove = (what: Picked) => { const why = onRemove?.(what); if (why) setSaid(why) }

  // ------------------------------------------------ Connecting
  const refusal = (to: End) => (!from || from.node === to.node ? 'A component can’t feed itself.' : edges.some((e) => !e.gone && !e.off && e.from === from.node && e.out === from.port && e.to === to.node && e.in === to.port) ? 'These are already connected.' : refuse?.(from, to))
  const stop = () => { setFrom(undefined); setCursor(undefined); setOver(undefined) }
  const connect = (to: End) => {
    const why = refusal(to)
    if (why) setSaid(why)
    else { onConnect?.(from!, to); setSaid(`${name(from!.node)} now feeds ${name(to.node)}.`) }
    stop()
  }
  const inputAt = (p: Point): End | undefined => {
    for (const n of nodes) {
      const at = spot(n.id)
      if (!n.inputs?.length || p.x < at.x - 28 || p.x > at.x + WIDTH || p.y < at.y - 10 || p.y > at.y + heightOf(n) + 10) continue
      const near = [...n.inputs].sort((a, b) => Math.abs(at.y + portAt(n, 'inputs', a.id) - p.y) - Math.abs(at.y + portAt(n, 'inputs', b.id) - p.y))[0]
      return { node: n.id, port: near.id }
    }
  }

  /** Moving one card by hand means the rest should stay as well. */
  const put = (id: string, to: Point) => {
    if (locked || !onLock) return onMove!(id, to)
    onLock(true, { ...places(), [id]: to })
    setSaid('Auto layout is off now, so things stay where you put them.')
  }

  // ------------------------------------------------ Pointer
  const down = (e: PointerEvent, what: Pick<Drag, 'node' | 'from'>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    box.current?.setPointerCapture?.(e.pointerId)
    drag.current = { ...what, x: e.clientX, y: e.clientY, start: what.node ? spot(what.node) : undefined, moved: false }
    if (!what.from) stop()
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) { if (from) setCursor(place(e)); return }
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    if (d.from) {
      const at = place(e), to = inputAt(at)
      if (!same(from, d.from)) setFrom(d.from)
      setCursor(at)
      setOver(to)
    } else if (d.node && onMove) put(d.node, { x: Math.round((d.start!.x + dx / view.k) / SNAP) * SNAP, y: Math.round((d.start!.y + dy / view.k) / SNAP) * SNAP })
    else { pan(dx, dy); d.x = e.clientX; d.y = e.clientY }
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.from) {
      if (!d.moved) { const again = same(from, d.from); stop(); if (!again) { setFrom(d.from); setSaid('') } return }
      const to = inputAt(place(e))
      if (to) connect(to)
      else stop()
    } else if (!d.moved) { stop(); onPick?.(d.node ? { node: d.node } : undefined) }
  }
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return
    const arrow = STEP[e.key]
    if (arrow) { e.preventDefault(); pan(arrow.x * -60, arrow.y * -60) }
    else if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (e.key === '0') setMoved(undefined)
    else if (e.key === 'Escape') { stop(); setSaid(''); onPick?.(undefined) }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && picked && onRemove) { e.preventDefault(); remove(picked) }
  }
  const nodeKeys = (e: KeyboardEvent, id: string) => {
    const arrow = STEP[e.key]
    if (!arrow || !onMove) return
    e.preventDefault()
    e.stopPropagation()
    const at = spot(id), by = e.shiftKey ? 40 : SNAP
    put(id, { x: at.x + arrow.x * by, y: at.y + arrow.y * by })
  }
  const accepts = (e: DragEvent) => !!onAdd && e.dataTransfer.types.includes(DRAG_TYPE)

  // ------------------------------------------------ Tracing
  const chosen = picked && 'node' in picked ? picked.node : undefined, chosenEdge = picked && 'edge' in picked ? picked.edge : undefined
  const focus = trace ? hovered ?? chosen : undefined
  const lit = useMemo(() => {
    if (path) return { wires: new Set(edges.filter((e) => path.wires.includes(e.id))), cards: new Set(path.cards) }
    if (!focus) return
    const touching = edges.filter((e) => e.from === focus || e.to === focus), groups = new Set(touching.flatMap((e) => e.by ?? []))
    const wires = new Set(groups.size ? edges.filter((e) => e.by?.some((g) => groups.has(g))) : touching)
    return { wires, cards: new Set([focus, ...[...wires].flatMap((e) => [e.from, e.to])]) }
  }, [focus, edges, path])

  const start = (e: End): Point => { const n = byId.get(e.node)!; return { x: spot(e.node).x + WIDTH, y: spot(e.node).y + portAt(n, 'outputs', e.port) } }
  const end = (e: End): Point => { const n = byId.get(e.node)!; return { x: spot(e.node).x, y: spot(e.node).y + portAt(n, 'inputs', e.port) } }
  const cards = nodes.filter((n) => !n.off).map((n) => ({ ...spot(n.id), height: heightOf(n) })), untouched = nodes.every((n) => { const p = positions?.[n.id], q = auto.at[n.id]; return !p || (p.x === q.x && p.y === q.y) })
  const wires = edges.filter((e) => byId.has(e.from) && byId.has(e.to)).map((e) => {
    // Once a card has been moved by hand, the lanes that were laid no longer apply.
    const a = start({ node: e.from, port: e.out }), b = end({ node: e.to, port: e.in }), via = e.via ?? (untouched ? auto.via[e.id] ?? [] : around(a, b, cards))
    return { e, a, b, via, middle: via.length ? { x: via[Math.floor(via.length / 2)].x + WIDTH / 2, y: via[Math.floor(via.length / 2)].y } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  })
  const wireClass = (e: GraphEdge) => ['wire', e.tone, e.off && 'off', e.problem && 'problem', e.fresh && 'fresh', e.gone && 'gone', lit && !lit.wires.has(e) && 'dim', lit?.wires.has(e) && 'lit', (chosenEdge === e.id || hoveredEdge === e.id) && 'picked'].filter(Boolean).join(' ')
  const target = over ?? undefined, why = target && from ? refusal(target) : undefined

  const port = (n: GraphNode, p: Port, side: 'inputs' | 'outputs') => {
    const me = { node: n.id, port: p.id }, out = side === 'outputs'
    const used = edges.some((e) => !e.gone && !e.off && (out ? e.from === n.id && e.out === p.id : e.to === n.id && e.in === p.id))
    const open = !out && !!from && !refusal(me), style = { top: portAt(n, side, p.id) } as CSSProperties
    const look = `port ${out ? 'out' : 'in'}${used ? ' used' : ''}${open ? ' open' : ''}${same(over, me) ? ' over' : ''}`
    if (!onConnect) return <i key={side + p.id} className={look} style={style} aria-hidden="true" />
    if (out) return <button key={side + p.id} type="button" className={look} style={style} aria-pressed={same(from, me)} aria-label={`Connect from ${n.title}${p.label ? `, ${p.label.toLowerCase()}` : ''}`} onPointerDown={(e) => down(e, { from: me })} onClick={(e) => { if (!e.detail) { const again = same(from, me); stop(); if (!again) setFrom(me) } }} />
    return <button key={side + p.id} type="button" className={look} style={style} disabled={!open} aria-label={`Connect to ${n.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => connect(me)} />
  }

  return (
    <div
      className={`graph${dropping ? ' dropping' : ''}${from ? ' linking' : ''}`} ref={box} role="group" tabIndex={0} aria-label={label} data-ready={size.width > 0 || undefined}
      onPointerDown={(e) => down(e, {})} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; stop() }} onKeyDown={keys}
      onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); setDropping(true) } }} onDragLeave={() => setDropping(false)}
      onDrop={(e) => { setDropping(false); if (accepts(e)) { e.preventDefault(); const at = place(e); onAdd!(e.dataTransfer.getData(DRAG_TYPE), { x: Math.round((at.x - WIDTH / 2) / SNAP) * SNAP, y: Math.round((at.y - 27) / SNAP) * SNAP }, places()) } }}
      style={{ '--grid': `${16 * view.k}px`, '--gx': `${view.x}px`, '--gy': `${view.y}px` } as CSSProperties}
    >
      <div className="graph-plane" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {headings?.map((h) => <span key={h.text} className="graph-heading" style={{ left: h.x, top: top + 6, width: WIDTH }}>{h.text}</span>)}
        <svg className="graph-wires" width="1" height="1" aria-hidden="true">
          {[...wires].sort((a, b) => Number(!a.e.off) - Number(!b.e.off)).map(({ e, a, b, via }) => (
            <g key={e.id} className={wireClass(e)}>
              <path d={curve(a, b, via)} />
              {onPick && !e.off && !e.gone && <path className="hit" d={curve(a, b, via)} onPointerEnter={() => setHoveredEdge(e.id)} onPointerLeave={() => setHoveredEdge(undefined)} onPointerDown={(p) => { if (p.button === 0 && onRemove) { p.stopPropagation(); onPick({ edge: e.id }) } }} />}
            </g>
          ))}
          {from && cursor && byId.has(from.node) && <path className="wire-preview" d={curve(start(from), over && !why ? end(over) : cursor)} />}
        </svg>
        {nodes.map((n) => {
          const at = spot(n.id), side = (list?: Port[]) => list?.filter((p) => p.label) ?? []
          const count = Math.max(side(n.inputs).length, side(n.outputs).length)
          return (
            <article
              key={n.id} data-node={n.id} className={['component', `kind-${n.kind}`, n.slot !== undefined && `line-${n.slot}`, n.off && 'off', n.problem && 'problem', n.fresh && 'fresh', lit && !lit.cards.has(n.id) && 'dim', chosen === n.id && 'picked'].filter(Boolean).join(' ')}
              style={{ left: at.x, top: at.y, width: WIDTH, height: heightOf(n) }}
              onPointerDown={(e) => { if (!(e.target as HTMLElement).closest('.port')) down(e, { node: n.id }) }}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !drag.current) setHovered(n.id) }} onPointerLeave={() => setHovered(undefined)}
            >
              <button type="button" className="component-head" aria-pressed={chosen === n.id} aria-label={n.label ?? `${n.title}${n.off ? ', not in use' : ''}`} tabIndex={onPick ? 0 : -1} onKeyDown={(e) => nodeKeys(e, n.id)} onClick={(e) => { if (!e.detail) onPick?.({ node: n.id }) }}>
                {n.words !== undefined ? <span className="component-words">{n.words}</span> : <>
                  <span className="component-icon" aria-hidden="true">{n.icon}</span>
                  <span className="component-text"><strong>{n.title}</strong>{n.note && <small>{n.note}</small>}</span>
                </>}
                {n.tag && <em className="component-tag">{n.tag}</em>}
                {n.problem && <TriangleAlert className="component-flag" aria-label="Needs attention" />}
                {n.fresh && <Sparkles className="component-flag" aria-label="Suggested" />}
              </button>
              {Array.from({ length: count }, (_, i) => {
                const a = side(n.inputs)[i], b = side(n.outputs)[i]
                return <p key={i} className="component-row"><span>{a?.label}{a?.value && <b>{a.value}</b>}</span><span>{b?.label}{b?.value && <b>{b.value}</b>}</span></p>
              })}
              {n.inputs?.map((p) => port(n, p, 'inputs'))}
              {n.outputs?.map((p) => port(n, p, 'outputs'))}
            </article>
          )
        })}
        {wires.filter(({ e }) => !e.off && !e.gone && (e.label || onRemove)).map(({ e, middle }) => {
          const on = chosenEdge === e.id, style = { left: middle.x, top: middle.y }, words = `${name(e.from)} to ${name(e.to)}${e.label ? `, ${e.label}` : ''}`
          if (!onRemove) return <span key={e.id} className={`wire-chip${lit && !lit.wires.has(e) ? ' dim' : ''}`} style={style}>{e.label}</span>
          return (
            <span key={e.id} className={`wire-chip${on ? ' picked' : ''}${e.label ? '' : ' bare'}${hoveredEdge === e.id ? ' near' : ''}`} style={style} onPointerDown={(p) => p.stopPropagation()} onPointerEnter={() => setHoveredEdge(e.id)} onPointerLeave={() => setHoveredEdge(undefined)}>
              <button type="button" aria-pressed={on} aria-label={`Connection from ${words}`} onClick={() => onPick?.(on ? undefined : { edge: e.id })}>{e.label ?? <i />}</button>
              {on && <button type="button" aria-label={`Remove the connection from ${words}`} title="Remove" onClick={() => remove({ edge: e.id })}><Trash2 aria-hidden /></button>}
            </span>
          )
        })}
      </div>
      {children}
      <p className="graph-said" role="status" data-shown={!!(from || said) || undefined}>{from ? why ?? (over ? `Connect to ${name(over.node)}` : 'Choose an open port. Esc cancels.') : said}</p>
      <div className="graph-tools" role="group" aria-label="View" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <button type="button" className="icon-button" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)}><Minus /></button>
        <button type="button" className="icon-button" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)}><Plus /></button>
        <button type="button" className="icon-button" title="Show everything" aria-label="Show everything" onClick={() => setMoved(locked ? fit() : undefined)}><Maximize /></button>
        {onTidy && (!onLock || locked) && <button type="button" className="icon-button" title="Tidy up" aria-label="Tidy up" onClick={() => { onTidy(); setMoved(undefined); setTidied((n) => n + 1) }}><Wand2 /></button>}
        {onLock && <button type="button" role="switch" className="switch" aria-checked={!locked} title={locked ? 'Rearrange everything whenever something changes' : 'Keep everything where it is'} onClick={() => { onLock(!locked, places()); if (locked) setMoved(undefined); setSaid(locked ? '' : 'Auto layout is off. Nothing moves unless you move it.') }}>Auto layout<i aria-hidden="true" /></button>}
      </div>
    </div>
  )
}
