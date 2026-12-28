'use client'
import { useState } from 'react'
import { pct, usd } from '../format.ts'
import { RouteLine } from '../ui/RouteLine.tsx'
import type { TradeOff } from './data.ts'

export function Slider({ data: { slots, from, step, points, most, plans } }: { data: TradeOff }) {
  const [at, setAt] = useState(Math.round((0.94 - from) / step)), point = points[at], target = from + at * step
  return (
    <div className="trade">
      <label>
        <span>At least <output>{pct(target)}</output> usable</span>
        <input type="range" min="0" max={points.length - 1} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-valuetext={pct(target)} />
      </label>
      <div className={point.found ? 'sign' : 'sign blank'}>
        <div className="sign-head"><h3>{point.found ? `${usd(point.cost)} per 1,000 lookups` : `No route gets there. The most is ${pct(most)}`}</h3></div>
        <ul className="plans">{plans[point.plan].map((s) => <li key={s.label}><h4>{s.label}</h4><RouteLine route={s.route} slots={slots} second={s.second} /></li>)}</ul>
      </div>
    </div>
  )
}
