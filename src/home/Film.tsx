'use client'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useRef } from 'react'
import { pct, price, share, usd } from '../format.ts'
import { Cells, ResultTag, Wordmark } from '../ui/bits.tsx'
import { useCalm } from '../ui/measure.ts'
import { ease, tilt, useScenes, useStage } from './motion.ts'
import type { makeParcels, Pose } from './parcels.ts'
import type { Sample } from './sample.ts'

const SAMPLE = '/app/evaluations/crm-enrichment'
const WIDE: Pose[] = [
  { x: 0.18, y: -0.21, wide: 0.54, turn: -0.5, tip: 0.3 }, { x: 0.02, y: 0.15, wide: 0.76, turn: 0.05, tip: 0.12 }, { x: 0.15, y: -0.14, wide: 0.54, turn: -0.2, tip: 0.5 },
  { x: 0.17, y: -0.29, wide: 0.5, turn: -0.05, tip: 0.3 }, { x: -0.07, y: -0.3, wide: 0.36, turn: -0.3, tip: 0.3 },
]
const NARROW: Pose[] = [
  { x: 0, y: -0.3, wide: 0.92, turn: -0.35, tip: 0.3 }, { x: 0, y: -0.12, wide: 0.92, turn: 0.04, tip: 0.12 }, { x: 0, y: -0.16, wide: 0.96, turn: -0.15, tip: 0.5 },
  { x: 0, y: -0.4, wide: 0.8, turn: 0, tip: 0.4 }, { x: 0, y: -0.02, wide: 0.55, turn: -0.2, tip: 0.3 },
]

export function Film({ film: { lookup, rows }, goal }: Pick<Sample, 'film' | 'goal'>) {
  const calm = useCalm(), right = lookup.replies.find((r) => r.good)!, [route] = rows
  const section = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), card = useRef<HTMLDivElement>(null)
  const heat = useRef<HTMLElement>(null), cue = useRef<HTMLParagraphElement>(null), clock = useRef<HTMLElement>(null)
  const BEATS = [
    { title: 'They all say 200 OK', text: `Three providers looked up the same company. All three called it a success, and all three charged for it.` },
    { title: 'Evolvio opens them', text: 'It sends your own inputs to every provider, and checks what comes back against answers you already know.' },
    { title: 'Only one is right', text: `The company has ${lookup.truth} employees. Only ${right.name} knew.` },
  ]
  const last = BEATS.length + 1, { target, now, jump } = useScenes(section, clock, last + 1, calm)

  const at = useRef(0)
  // The words are up first. The parcels arrive as soon as their code and typeface have.
  useStage<Awaited<ReturnType<typeof makeParcels>>>(
    canvas,
    async (el) => (await import('./parcels.ts')).makeParcels(el, lookup.replies.map((r, slot) => ({ slot, name: r.name, big: '200 OK', small: `Charged ${price(r.cost)}`, value: r.value, verdict: r.verdict, good: r.good }))),
    ({ seconds, gap, width, height }, parcels) => {
      at.current += (target.current - at.current) * (1 - Math.exp(-gap * 9))
      const q = at.current, show = ease(3.25, 3.8, q), narrow = width <= 860
      parcels?.draw({ q, poses: narrow ? NARROW : WIDE, stacked: narrow, seconds, width, height, tilt })
      heat.current!.style.opacity = String(ease(1.35, 1.95, q))
      cue.current!.style.opacity = String(1 - ease(0.05, 0.35, q))
      card.current!.style.opacity = String(show)
      card.current!.style.transform = `translateY(${(1 - show) * 60}vh) perspective(1400px) rotateY(${tilt.x * 10}deg) rotateX(${-tilt.y * 8}deg) rotateZ(${-2 + (1 - show) * 10}deg)`
    },
    !calm,
  )
  const reach = (n: number) => (calm || now === n ? undefined : -1), beat = (n: number) => (now === n ? 'beat now' : 'beat')
  return (
    <section ref={section} className={calm ? 'film still' : 'film scene'} aria-label="What Evolvio does">
      <div className="pin">
        <i ref={heat} className="heat" aria-hidden="true" />
        {!calm && <canvas ref={canvas} aria-hidden="true" />}
        <header className="site-header wrap">
          <Link className="home-link" href="/" aria-label="Evolvio home"><Wordmark /></Link>
          <nav aria-label="Main"><a href="#why">Why it matters</a><a href="#how">How it works</a><a href="#route">Try it</a><a href="#limits">Questions</a><Link href="/app">Open the app</Link></nav>
        </header>
        <div className="wrap beats" id="main">
          <div className={beat(0)}>
            <h1>Call the right API first</h1>
            <div className="lead">
              <p>Evolvio tests the data providers you pay for on your own inputs. Then it tells you who to call first, who steps in when that fails, and what it will cost.</p>
              <div className="actions"><Link className="button primary" href={SAMPLE} tabIndex={reach(0)}>See a sample test</Link><a className="plain-link" href="#how" tabIndex={reach(0)}>How it works</a></div>
            </div>
          </div>
          {!calm && BEATS.map((b, n) => <div key={b.title} className={beat(n + 1)}><h2>{b.title}</h2><p>{b.text}</p></div>)}
          {!calm && (
            <div className={beat(last)}>
              <h2>So you know who to call</h2>
              <p>You get the cheapest order for each kind of input, and the proof that it still reaches your target.</p>
              <div className="actions"><Link className="button primary" href={SAMPLE} tabIndex={reach(last)}>See a sample test</Link></div>
            </div>
          )}
          <div className="report-card" ref={card} inert={!calm && now !== last}>
            <div><ResultTag result="holds" /><span>CRM enrichment</span></div>
            <p>{pct(share(route.usable))} usable for {usd(route.cost)} per 1,000</p>
            <dl>{rows.map((r) => <div key={r.name}><dt>{r.name}, {usd(r.cost)}</dt><dd><Cells parts={[{ share: share(r.usable) }]} />{pct(share(r.usable))}</dd></div>)}</dl>
            <small>On {route.usable.of} inputs it had never seen. The target was {pct(goal, 0)}.</small>
            <Link href={`${SAMPLE}/evidence`}>Open the sample report<ArrowRight aria-hidden /></Link>
          </div>
        </div>
        {!calm && <p ref={cue} className="cue"><button type="button" tabIndex={reach(0)} onClick={() => jump(1)}>Scroll to open them</button></p>}
      </div>
    </section>
  )
}
