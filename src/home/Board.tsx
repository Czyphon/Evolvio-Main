'use client'
import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { num, pct, usd } from '../format.ts'
import { useCalm, useWidth } from '../ui/measure.ts'
import { RouteChip } from '../ui/RouteLine.tsx'
import type { Example, Plan } from './data.ts'

/** Answered by A, by B, or by neither. */
type State = 0 | 1 | 2
const GAP = 24, MOVE_MS = 620, SPREAD_MS = 260

function answeredBy(plan: Plan, lookups: string, slots: Example['slots']): State[] {
  return [...lookups].map((d) => {
    const bits = Number(d), route = plan.routes[bits & 1]
    for (const id of [route.first, route.then]) if (id && bits & (slots[id].slot === 0 ? 2 : 4)) return slots[id].slot as State
    return 2
  })
}

/** Four plans for the same 1,000 lookups, and who ends up answering each one. */
export function Board({ example: { slots, goal, plans, lookups } }: { example: Example }) {
  const [chosen, setChosen] = useState(plans.findIndex((p) => p.best))
  const [ref, width] = useWidth<HTMLDivElement>()
  const canvas = useRef<HTMLCanvasElement>(null), calm = useCalm()
  const dots = useRef<{ x: Float32Array; y: Float32Array }>(null)
  const states = useMemo(() => plans.map((p) => answeredBy(p, lookups, slots)), [plans, lookups, slots])

  const size = lookups.length / 2, cols = width > 520 ? 40 : 25, pitch = width / cols, rows = Math.ceil(size / cols)
  const block = GAP + pitch * rows, height = Math.round(block * 2 + 8)
  const spot = (segment: number, place: number) => ({ x: (place % cols + 0.5) * pitch, y: (block + 8) * segment + GAP + (Math.floor(place / cols) + 0.5) * pitch })

  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d')
    if (!el || !ctx || !width) return
    const css = getComputedStyle(el), [colorA, colorB, noAnswer] = ['--line-a', '--line-b', '--soft'].map((name) => css.getPropertyValue(name))
    const scale = devicePixelRatio || 1, n = lookups.length, state = states[chosen]
    el.width = width * scale
    el.height = height * scale
    // Dots line up by who answered them, so each count is an area you can compare.
    const toX = new Float32Array(n), toY = new Float32Array(n), order = new Float32Array(n)
    for (const segment of [0, 1]) {
      const own = [...lookups].flatMap((d, i) => ((Number(d) & 1) === segment ? [i] : []))
      own.sort((a, b) => state[a] - state[b] || a - b).forEach((i, place) => { const s = spot(segment, place); toX[i] = s.x; toY[i] = s.y; order[i] = place / size })
    }
    const first = !dots.current
    if (!dots.current) {
      // They start in the order they came in.
      const count = [0, 0], x = new Float32Array(n), y = new Float32Array(n)
      for (let i = 0; i < n; i++) { const segment = Number(lookups[i]) & 1, s = spot(segment, count[segment]++); x[i] = s.x; y[i] = s.y }
      dots.current = { x, y }
    }
    const at = dots.current, fromX = at.x.slice(), fromY = at.y.slice(), r = pitch * 0.38
    const draw = (elapsed: number) => {
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const solid = [new Path2D(), new Path2D()], empty = new Path2D()
      for (let i = 0; i < n; i++) {
        const t = Math.min(1, Math.max(0, (elapsed - order[i] * SPREAD_MS) / MOVE_MS)), eased = 1 - (1 - t) ** 3
        const x = (at.x[i] = fromX[i] + (toX[i] - fromX[i]) * eased), y = (at.y[i] = fromY[i] + (toY[i] - fromY[i]) * eased)
        const path = state[i] === 2 ? empty : solid[state[i]], radius = state[i] === 2 ? r - 0.75 : r
        path.moveTo(x + radius, y)
        path.arc(x, y, radius, 0, Math.PI * 2)
      }
      solid.forEach((p, i) => { ctx.fillStyle = i ? colorB : colorA; ctx.fill(p) })
      ctx.strokeStyle = noAnswer
      ctx.lineWidth = 1.5
      ctx.stroke(empty)
    }
    if (calm) { draw(Infinity); return }
    let frame = 0, start = 0
    const tick = (now: number) => {
      start ||= now + (first ? 450 : 0)
      draw(now - start)
      if (now - start < MOVE_MS + SPREAD_MS) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [chosen, width, height, calm]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="board-hero">
      <fieldset>
        <legend>Four ways to make the same 1,000 lookups. The goal is {pct(goal, 0)} usable, for the least money.</legend>
        {plans.map((p, i) => {
          const same = p.routes[0].first === p.routes[1].first && p.routes[0].then === p.routes[1].then
          return (
            <label key={p.id} className={`plan${i === chosen ? ' on' : ''}${p.best ? ' best' : ''}`}>
              <input className="sr-only" type="radio" name="plan" checked={i === chosen} onChange={() => setChosen(i)} />
              <span className="plan-chips">{(same ? [p.routes[0]] : p.routes).map((r, n) => <RouteChip key={n} route={r} slots={slots} />)}</span>
              <strong>{p.name}</strong>
              <span className="plan-usable">{num(p.usable)}<small>usable</small></span>
              <span className="plan-cost">{usd(p.cost)}<small>per 1,000</small></span>
              <span className="plan-meets">{p.meets ? <Check aria-hidden /> : <X aria-hidden />}{p.best ? 'Cheapest that meets the goal' : p.meets ? 'Meets the goal' : 'Misses the goal'}</span>
            </label>
          )
        })}
      </fieldset>
      <div className="board-dots">
        <div ref={ref} style={{ minHeight: height }}>
          {width > 0 && (
            <>
              <canvas ref={canvas} style={{ width, height }} role="img" aria-label={`${num(plans[chosen].usable)} of ${num(lookups.length)} lookups get a usable answer.`} />
              <span style={{ top: 0 }}>Segment 1</span><span style={{ top: block + 8 }}>Segment 2</span>
            </>
          )}
        </div>
        <ul className="legend"><li><i className="key usable line-0" />A answered</li><li><i className="key usable line-1" />B answered</li><li><i className="key returned" />No usable answer</li></ul>
      </div>
    </div>
  )
}
