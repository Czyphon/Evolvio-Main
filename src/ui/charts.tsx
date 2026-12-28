'use client'
import { useMemo, useState, type PointerEvent } from 'react'
import type { Candidate, Optimization, ProviderMetrics, Spec } from '../backend/contract.ts'
import { ms, pct, share, usd } from '../format.ts'
import { Bullet, LETTERS } from './bits.tsx'
import { useWidth } from './measure.ts'
import { routeText, slotsOf } from './RouteLine.tsx'

const PAD = { top: 16, right: 20, bottom: 44, left: 52 }
/** Round tick values that cover a range. */
export function ticks(from: number, to: number, about: number) {
  const raw = (to - from) / Math.max(1, about), power = 10 ** Math.floor(Math.log10(raw || 1))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw - 1e-12) ?? raw
  const list: number[] = []
  for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + step * 1e-6; t += step) list.push(Number(t.toPrecision(10)))
  return list
}
const scale = (from: number, to: number, a: number, b: number) => (v: number) => a + ((v - from) / (to - from || 1)) * (b - a)

/** How many inputs have a response by each moment. A line that never reaches the top has timeouts. */
export function LatencyChart({ metrics, spec, deadline }: { metrics: ProviderMetrics[]; spec: Spec; deadline: number | null }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number>()
  const height = 300
  const longest = Math.max(deadline ?? 0, ...metrics.map((m) => m.answeredBy.at(-1)?.[0] ?? 0), 100)
  // The slowest few calls would squeeze everything else, so the axis ends a little past the slowest p95.
  const end = Math.min(longest, Math.max((deadline ?? 0) * 1.1, ...metrics.map((m) => (m.p95Ms ?? 0) * 1.5)))
  const x = scale(0, end, PAD.left, width - PAD.right), y = scale(0, 1, height - PAD.bottom, PAD.top)
  const byThen = (m: ProviderMetrics, t: number) => m.answeredBy.findLast(([at]) => at <= t)?.[1] ?? 0
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const t = ((e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left) / (width - PAD.left - PAD.right)) * end
    setHover(t < 0 || t > end ? undefined : t)
  }
  return (
    <figure className="chart" ref={ref}>
      <ul className="legend">{metrics.map((m, slot) => <li key={m.providerId}><Bullet slot={slot} />{spec.providers[slot].name}</li>)}</ul>
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={move} onPointerLeave={() => setHover(undefined)} role="img" aria-label={metrics.map((m, i) => `${spec.providers[i].name}: half answered in ${ms(m.p50Ms)}, 95% in ${ms(m.p95Ms)}`).join('. ')}>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} /><text x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{pct(t, 0)}</text></g>)}
          {ticks(0, end, Math.min(7, width / 110)).map((t) => <text key={t} x={x(t)} y={height - PAD.bottom + 20} textAnchor="middle">{ms(t)}</text>)}
          <text x={(PAD.left + width - PAD.right) / 2} y={height - 6} textAnchor="middle">Time since the call was sent</text>
          {deadline && deadline <= end && <g><line className="limit" x1={x(deadline)} x2={x(deadline)} y1={PAD.top} y2={height - PAD.bottom} /><text className="limit-name" x={x(deadline) - 6} y={y(0) - 8} textAnchor="end">Time limit {ms(deadline)}</text></g>}
          {metrics.map((m, slot) => <path key={m.providerId} className={`curve line-${slot}`} d={`M${x(0)} ${y(0)}${m.answeredBy.filter(([t]) => t <= end).map(([t, s]) => `H${x(t).toFixed(1)}V${y(s).toFixed(1)}`).join('')}H${x(end)}`} />)}
          {hover !== undefined && <g><line className="cross" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={height - PAD.bottom} />{metrics.map((m, slot) => <circle key={m.providerId} className={`end line-${slot}`} cx={x(hover)} cy={y(byThen(m, hover))} r="5" />)}</g>}
        </svg>
      )}
      <figcaption>{hover === undefined ? 'Point at the chart to compare providers at one moment. Timeouts never count as answered.'
        : <><strong>After {ms(hover)}</strong>{metrics.map((m, i) => <span key={m.providerId}>{spec.providers[i].name}: {pct(byThen(m, hover), 0)}</span>)}</>}</figcaption>
    </figure>
  )
}

interface Spot { c: Candidate; x: number; y: number }
/** Cost against quality for everything that was compared. The line joins the choices nothing else beats. */
export function FrontierChart({ result, spec }: { result: Optimization; spec: Spec }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<Spot>()
  const height = 400, slots = slotsOf(spec.providers)
  const { goal, frontier, uniform, best, others } = result
  const singles = uniform.filter((c) => !Object.values(c.routes)[0].then)
  const shown = [...frontier, ...singles, best]
  const costs = shown.map((c) => c.measured.costPer1k), rates = shown.map((c) => share(c.measured.usable))
  const spread = Math.max(...costs) - Math.min(...costs) || 1
  const x0 = Math.max(0, Math.min(...costs) - spread * 0.06), x1 = Math.max(...costs) + spread * 0.08
  const y0 = Math.max(0, Math.floor((Math.min(...rates, goal.minUsable) - 0.03) * 20) / 20)
  const x = scale(x0, x1, PAD.left, width - PAD.right), y = scale(y0, 1, height - PAD.bottom, PAD.top)
  const at = (c: Candidate): Spot => ({ c, x: x(c.measured.costPer1k), y: y(share(c.measured.usable)) })
  const cloud = useMemo(() => others.filter(([c, s]) => c >= x0 && c <= x1 && s >= y0).map(([c, s]) => `M${x(c).toFixed(1)} ${y(s).toFixed(1)}h0`).join(''), [others, width, x0, x1, y0]) // eslint-disable-line react-hooks/exhaustive-deps
  const line = frontier.map(at), chosen = at(best)
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top
    const near = [...line, ...singles.map(at), chosen].map((s) => ({ s, d: Math.hypot(s.x - px, s.y - py) })).sort((a, b) => a.d - b.d)[0]
    setHover(near.d < 60 ? near.s : undefined)
  }
  const target = y(goal.minUsable), limit = goal.maxCostPer1k
  // Nothing is both cheaper and better than a stop on the line, so the space above and to its left is free.
  const left = chosen.x > PAD.left + 170
  // The target's label sits at the right, unless a provider's marker would cover it there.
  const covered = singles.map(at).some((s) => s.x > width - PAD.right - 170 && Math.abs(s.y - target - 11) < 24)
  return (
    <figure className="chart" ref={ref}>
      <ul className="legend">
        <li><i className="key chosen" />{result.status === 'route_found' ? 'Recommended' : 'Closest'}</li><li><i className="key best-line" />Nothing is cheaper and better</li><li><i className="key other" />Everything else compared</li><li><b className="bullet ink">{LETTERS[0]}</b>One provider for everything</li>
      </ul>
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={move} onPointerLeave={() => setHover(undefined)} role="img" aria-label={`${result.compared} choices compared. ${frontier.length} of them are not beaten on both cost and quality. The table below lists them.`}>
          {ticks(y0, 1, 5).map((t) => <g key={t}><line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} /><text x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{pct(t, 0)}</text></g>)}
          {ticks(x0, x1, Math.min(8, width / 90)).map((t) => <text key={t} x={x(t)} y={height - PAD.bottom + 20} textAnchor="middle">{usd(t)}</text>)}
          <text x={(PAD.left + width - PAD.right) / 2} y={height - 6} textAnchor="middle">Cost per 1,000 inputs</text>
          <path className="cloud" d={cloud} />
          <line className="limit" x1={PAD.left} x2={width - PAD.right} y1={target} y2={target} /><text className="limit-name" x={covered ? PAD.left + 6 : width - PAD.right} y={target + 16} textAnchor={covered ? 'start' : 'end'}>Target {pct(goal.minUsable)} usable</text>
          {limit !== null && limit >= x0 && limit <= x1 && <g><line className="limit" x1={x(limit)} x2={x(limit)} y1={PAD.top} y2={height - PAD.bottom} /><text className="limit-name" x={x(limit) + 6} y={height - PAD.bottom - 8}>Limit {usd(limit)}</text></g>}
          <path className="frontier" d={line.map((s, i) => (i ? `H${s.x.toFixed(1)}V${s.y.toFixed(1)}` : `M${s.x.toFixed(1)} ${s.y.toFixed(1)}`)).join('')} />
          {line.map((s) => <circle key={s.c.id} className="frontier-stop" cx={s.x} cy={s.y} r="4.5" />)}
          {singles.map((c) => { const s = at(c), slot = slots[Object.values(c.routes)[0].first].slot; return <g key={c.id}><circle className={`single line-${slot}`} cx={s.x} cy={s.y} r="11" /><text className="single-name" x={s.x} y={s.y + 4.5} textAnchor="middle">{LETTERS[slot]}</text></g> })}
          <circle className="chosen" cx={chosen.x} cy={chosen.y} r="10" />
          {/* On a phone there is no room beside the stop, and the heading above already says this. */}
          {(left || width > 560) && <text className="chosen-name" x={chosen.x + (left ? -17 : 17)} y={chosen.y + (left ? -12 : 28)} textAnchor={left ? 'end' : 'start'}>{pct(share(best.measured.usable))} for {usd(best.measured.costPer1k)}</text>}
          {hover && <circle className="ring" cx={hover.x} cy={hover.y} r="15" />}
        </svg>
      )}
      <figcaption>{hover ? <><strong>{pct(share(hover.c.measured.usable))} usable for {usd(hover.c.measured.costPer1k)} per 1,000</strong>{spec.segments.map((s) => <span key={s.id}>{s.label}: {routeText(hover.c.routes[s.id], slots)}</span>)}</> : 'Point at a stop to see its routes.'}</figcaption>
    </figure>
  )
}
