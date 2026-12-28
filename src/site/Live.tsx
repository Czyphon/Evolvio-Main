'use client'
import Link from 'next/link'
import { useState, type CSSProperties } from 'react'
import { pct, usd } from '../format.ts'
import type { Sample } from '../home/sample.ts'
import { RouteGraph } from '../ui/RouteGraph.tsx'

/** The product itself: move the target, and the cheapest set of connections changes. */
export function Live({ trade: { start, step, points, plans, most }, providers, goal }: Pick<Sample, 'trade' | 'providers' | 'goal'>) {
  const [at, setAt] = useState(Math.round((goal - start) / step)), [selected, select] = useState<string>()
  const point = points[at], target = start + at * step
  return (
    <figure className="live" id="try">
      <div className="live-bar">
        <label><span>At least <output>{pct(target)}</output> usable</span><input type="range" min="0" max={points.length - 1} value={at} style={{ '--at': pct(at / (points.length - 1)) } as CSSProperties} onChange={(e) => setAt(Number(e.target.value))} aria-valuetext={pct(target)} /></label>
        <p aria-live="polite"><strong>{point.found ? usd(point.cost) : 'Out of reach'}</strong><span>{point.found ? 'for 1,000 lookups' : `the most is ${pct(most)}`}</span></p>
      </div>
      <div className="live-graph"><RouteGraph stretches={plans[point.plan]} providers={providers} result={`${pct(point.usable)} usable`} note={`${usd(point.cost)} per 1,000`} selected={selected} onSelect={select} /></div>
      <figcaption>Move the target and watch the cheapest connections change. Select a component to trace it. <Link href="/app/evaluations/crm-enrichment/route">Open this one in the app</Link></figcaption>
    </figure>
  )
}
