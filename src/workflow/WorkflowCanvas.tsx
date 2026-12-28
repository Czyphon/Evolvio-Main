'use client'

import { GripVertical, LayoutGrid, Plus, Check, LockKeyhole } from 'lucide-react'
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { Estimate } from './contract.ts'

type Node = Estimate['nodes'][number]
export type Point = { x: number; y: number }
type Positions = Record<string, Point>
type Drag = { id: string; mode: 'move' | 'wire' | 'add'; pointer: number; start: Point; origin: Point; cursor: Point }
type Palette = { items: { id: string; name: string; missing: boolean; selected: boolean }[]; toggle: (id: string, at?: Point) => void }
const initial = (node: Node) => ({ x: 160 + 340 * node.column, y: 175 + 325 * node.row })
const clamp = ({ x, y }: Point) => ({ x: Math.max(145, Math.min(855, x)), y: Math.max(145, Math.min(855, y)) })
const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= 1000 && p.y <= 1000
const step: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }

export function useGraphLayout(scope?: string) {
  const key = scope && scope + '.layout'
  const [positions, setPositions] = useState<Positions>(() => {
    if (key) try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? '{}')
      return Object.fromEntries(Object.entries<Point>(saved).filter(([, p]) => p && Number.isFinite(p.x) && Number.isFinite(p.y)))
    } catch { /* Use the default grid. */ }
    return {}
  })
  useEffect(() => {
    if (key) try { sessionStorage.setItem(key, JSON.stringify(positions)) } catch { /* Storage may be disabled. */ }
  }, [key, positions])
  return { positions, setPositions }
}

// All positions are centers on a normalized 1000 × 1000 board, including after resize.
function wire(from: Point, to: Point, preview = false) {
  if (!preview && Math.abs(from.x - to.x) < 240 && Math.abs(from.y - to.y) > 260) {
    const sign = Math.sign(to.y - from.y)
    const mid = (from.y + to.y) / 2
    return 'M' + from.x + ',' + (from.y + sign * 130) + ' C' + from.x + ',' + mid + ' ' + to.x + ',' + mid + ' ' + to.x + ',' + (to.y - sign * 130)
  }
  const sign = preview || from.x < to.x ? 1 : -1
  const start = from.x + sign * 130, end = preview ? to.x : to.x - sign * 130
  const mid = (start + end) / 2
  return 'M' + start + ',' + from.y + ' C' + mid + ',' + from.y + ' ' + mid + ',' + to.y + ' ' + end + ',' + to.y
}

export function WorkflowCanvas({ estimate, layout, ports, onConnect, targets, palette, hint }: {
  estimate: Pick<Estimate, 'nodes' | 'edges'>
  layout: ReturnType<typeof useGraphLayout>
  ports?: (node: Node) => ReactNode
  onConnect?: (source: string, target: string) => void
  targets?: (source: string) => string[]
  palette?: Palette
  hint: string
}) {
  const marker = useId(), board = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag>()
  const [link, setLink] = useState('')
  const [status, setStatus] = useState('')
  const ignoreClick = useRef(false)
  const { positions, setPositions } = layout
  const { nodes, edges } = estimate
  const source = drag?.mode === 'wire' ? drag.id : link
  const eligible = source ? targets?.(source) ?? [] : []
  const point = (node: Node) => clamp(positions[node.id] ?? initial(node))
  const preview = drag && clamp({ x: drag.origin.x + drag.cursor.x - drag.start.x, y: drag.origin.y + drag.cursor.y - drag.start.y })
  const places = new Map(nodes.map(n => [n.id, drag?.mode === 'move' && drag.id === n.id && preview ? preview : point(n)]))
  const label = (id: string) => nodes.find(n => n.id === id)?.label
  function location(event: PointerEvent): Point {
    const r = board.current!.getBoundingClientRect()
    return { x: (event.clientX - r.left) * 1000 / r.width, y: (event.clientY - r.top) * 1000 / r.height }
  }
  function down(event: PointerEvent, mode: Drag['mode'], id: string) {
    if (!event.isPrimary || event.button !== 0) return
    event.stopPropagation()
    ignoreClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = location(event)
    setDrag({ id, mode, pointer: event.pointerId, start, cursor: start, origin: places.get(id) ?? start })
    setStatus('')
    if (mode !== 'wire') setLink('')
  }
  function move(event: PointerEvent) {
    if (event.pointerId !== drag?.pointer) return
    const cursor = location(event)
    if (Math.hypot(cursor.x - drag.start.x, cursor.y - drag.start.y) > 6) ignoreClick.current = true
    setDrag({ ...drag, cursor })
  }
  function targetAt(p: Point) {
    return eligible.find(id => {
      const pos = places.get(id)
      return pos && Math.abs(pos.x - p.x) <= 150 && Math.abs(pos.y - p.y) <= 150
    })
  }
  function connect(from: string, to: string) {
    onConnect?.(from, to)
    setStatus('Connected ' + label(from) + ' to ' + label(to) + '.')
    setLink('')
  }
  function finish(event: PointerEvent) {
    if (event.pointerId !== drag?.pointer) return
    const cursor = location(event)
    setDrag(undefined)
    if (!ignoreClick.current) return
    if (drag.mode === 'wire') {
      const target = targetAt(cursor)
      if (target) connect(drag.id, target)
      else { setLink(''); setStatus('Drop on a highlighted destination.') }
    } else if (drag.mode === 'add') {
      if (inside(cursor)) palette?.toggle(drag.id, clamp(cursor))
    } else if (preview) {
      setPositions({ ...positions, [drag.id]: preview })
    }
  }
  const hovered = drag?.mode === 'wire' && targetAt(drag.cursor)
  return <div className="graph-editor" onPointerMove={move} onPointerUp={finish}
    onPointerCancel={() => { setDrag(undefined); setLink('') }}
    onKeyDown={e => { if (e.key === 'Escape') { setDrag(undefined); setLink(''); setStatus('') } }}>
    {palette && <div className="source-tray" aria-label="Data sources">{palette.items.map(item =>
      <button key={item.id} type="button" aria-pressed={item.selected} data-source={item.id}
        onPointerDown={e => { ignoreClick.current = false; if (!item.selected) down(e, 'add', item.id) }}
        onClick={e => { if (!e.detail || !ignoreClick.current) palette.toggle(item.id) }}>
        {item.selected ? <Check /> : item.missing ? <LockKeyhole /> : <Plus />}{item.name}
        {item.missing && <small>Add key</small>}
      </button>)}</div>}
    <div className="graph-tools">
      <span className="hint" role="status">{source ? 'Connect ' + label(source) + ' to a highlighted card. Esc cancels.' : status || hint}</span>
      <button type="button" className="button small" onClick={() => { setPositions({}); setStatus(''); setLink('') }}><LayoutGrid />Reset layout</button>
    </div>
    <div className="scroll-x" aria-label={palette ? 'Benchmark graph' : 'Workflow graph'}>
      <div ref={board} className="workflow-map" data-adding={drag?.mode === 'add' && inside(drag.cursor)}>
        <svg className="graph-wires" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path className="workflow-arrow" d="M0 0 10 5 0 10Z" />
          </marker></defs>
          {edges.map(({source, target, label}) => <path key={source + '>' + target} className="workflow-wire"
            vectorEffect="non-scaling-stroke" markerEnd={'url(#' + marker + ')'} d={wire(places.get(source)!, places.get(target)!)}>
            {label && <title>{label}</title>}
          </path>)}
          {drag?.mode === 'wire' && <path className="workflow-wire" strokeDasharray="6 4" vectorEffect="non-scaling-stroke"
            d={wire(places.get(drag.id)!, drag.cursor, true)} />}
        </svg>
        {palette && nodes.length === 2 && <span className="empty-drop">Drop sources here</span>}
        {nodes.map(item => {
          const { x, y } = places.get(item.id)!
          const accept = eligible.includes(item.id)
          return <article key={item.id} className="workflow-node" data-node={item.id} data-active={item.active}
            data-moving={drag?.mode === 'move' && drag.id === item.id} data-target={accept} data-over={hovered === item.id}
            style={{ left: x / 10 + '%', top: y / 10 + '%' }}
            onPointerDown={e => {
              if (!accept && !(e.target as HTMLElement).closest('input,select,label,button,a')) down(e, 'move', item.id)
            }}>
            <button type="button" className="move-node" aria-label={'Move ' + item.label} title="Drag to move or use arrow keys"
              onPointerDown={e => down(e, 'move', item.id)}
              onKeyDown={e => {
                const delta = step[e.key]
                if (delta) {
                  e.preventDefault()
                  setPositions({ ...positions, [item.id]: clamp({ x: x + delta[0], y: y + delta[1] }) })
                }
              }}><GripVertical />{item.id === 'input' ? 'Inputs' : item.kind === 'source' ? 'API' : item.kind}</button>
            <h3>{item.label}</h3>
            {ports?.(item) ?? <p>{item.detail}</p>}
            {!!targets?.(item.id).length && <button type="button" className="wire-handle" title="Drag or select to connect"
              aria-label={'Connect from ' + item.label} aria-pressed={source === item.id}
              onPointerDown={e => down(e, 'wire', item.id)}
              onClick={e => { if (!e.detail || !ignoreClick.current) setLink(link === item.id ? '' : item.id) }} />}
            {accept && <button type="button" className="wire-target" aria-label={'Connect to ' + item.label}
              onClick={() => connect(source, item.id)} />}
          </article>
        })}
        {drag?.mode === 'add' && inside(drag.cursor) && <span className="add-preview" style={{ left: drag.cursor.x / 10 + '%', top: drag.cursor.y / 10 + '%' }}>
          {palette?.items.find(p => p.id === drag.id)?.name}
        </span>}
        <ul className="sr-only">{edges.map(e => <li key={e.source + '>' + e.target}>{label(e.source)} to {label(e.target)} {e.label}</li>)}</ul>
      </div>
    </div>
  </div>
}
