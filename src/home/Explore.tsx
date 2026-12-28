'use client'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useState, type CSSProperties } from 'react'
import { pct, usd } from '../format.ts'
import { RouteGraph } from '../ui/RouteGraph.tsx'
import type { Sample } from './sample.ts'

/** The route for any target, live. The app shows the same picture for your own data. */
export function Explore({ trade: { start, step, points, plans, most }, providers, goal }: Pick<Sample, 'trade' | 'providers' | 'goal'>) {
  const [at, setAt] = useState(Math.round((goal - start) / step)), [selected, select] = useState<string>()
  const point = points[at], target = start + at * step
  return (
    <section className="explore" id="route">
      <div className="wrap explore-head">
        <h2>See what quality costs</h2>
        <p>Move the target and watch the cheapest route change, region by region. The last few points cost the most.</p>
        <label className="target">
          <span>At least <output>{pct(target)}</output> usable</span>
          <input type="range" min="0" max={points.length - 1} value={at} style={{ '--at': pct(at / (points.length - 1)) } as CSSProperties} onChange={(e) => setAt(Number(e.target.value))} aria-valuetext={pct(target)} />
        </label>
      </div>
      <div className="explore-graph">
        <RouteGraph stretches={plans[point.plan]} providers={providers} result={`${pct(point.usable)} usable`} selected={selected} onSelect={select} />
        <div className="graph-note" aria-live="polite">
          <strong>{point.found ? `${usd(point.cost)} for every 1,000 lookups` : `No route gets there. The most is ${pct(most)}`}</strong>
          <span>Drag anything, or select it to trace it. Sample data.</span>
          <Link href="/app/evaluations/crm-enrichment/route">Open it in the app<ArrowRight aria-hidden /></Link>
        </div>
      </div>
    </section>
  )
}
