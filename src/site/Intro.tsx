'use client'
import { ArrowDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { price } from '../format.ts'
import { clamp, tilt, useStage } from '../home/motion.ts'
import type { makeParcels, Pose } from '../home/parcels.ts'
import type { Sample } from '../home/sample.ts'
import { Bullet } from '../ui/bits.tsx'
import { useCalm } from '../ui/measure.ts'
import { Gradient, isDark } from './Gradient.tsx'

// The first pose is only there so the parcels' own clock, which starts sealed at 1, lines up with the scroll.
const WIDE: Pose[] = [
  { x: 0.02, y: 0.03, wide: 0.6, turn: -0.42, tip: 0.24 }, { x: 0.02, y: 0.03, wide: 0.6, turn: -0.42, tip: 0.24 },
  { x: 0.12, y: -0.15, wide: 0.58, turn: -0.2, tip: 0.5 }, { x: 0.13, y: -0.18, wide: 0.52, turn: -0.06, tip: 0.3 },
]
const NARROW: Pose[] = [
  { x: 0, y: 0.05, wide: 1.02, turn: -0.4, tip: 0.26 }, { x: 0, y: 0.05, wide: 1.02, turn: -0.4, tip: 0.26 },
  { x: 0, y: -0.12, wide: 1, turn: -0.15, tip: 0.5 }, { x: 0, y: -0.36, wide: 0.86, turn: 0, tip: 0.36 },
]
const LAST = 2

/** The problem, before the product: three services all said it worked. Scrolling opens them, and then the page arrives over the top. */
export function Intro({ film: { lookup } }: Pick<Sample, 'film'>) {
  const calm = useCalm(), right = lookup.replies.find((r) => r.good)!, section = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), pin = useRef<HTMLDivElement>(null)
  const target = useRef(0), at = useRef(0), heat = useRef(0), [now, setNow] = useState(0)
  const BEATS = [
    { title: 'They all said 200 OK', text: 'We asked three services the same question. All three called it a success, and all three charged for it.' },
    { title: 'So open them', text: 'Evolvio looks inside every answer, and checks it against what you already know.' },
    { title: 'One was right', text: `The company has ${lookup.truth} employees. Only ${right.name} knew.` },
  ]
  useEffect(() => {
    if (calm) return
    const move = () => {
      const past = -section.current!.getBoundingClientRect().top / innerHeight
      target.current = Math.min(LAST, Math.max(0, past))
      setNow(Math.round(target.current))
      // The page slides over during the last screen, and this steps back to let it.
      pin.current?.style.setProperty('--cover', String(clamp(past - LAST)))
    }
    move()
    addEventListener('scroll', move, { passive: true })
    addEventListener('resize', move)
    return () => { removeEventListener('scroll', move); removeEventListener('resize', move) }
  }, [calm])
  useStage<Awaited<ReturnType<typeof makeParcels>>>(
    canvas,
    async (el) => (await import('../home/parcels.ts')).makeParcels(el, lookup.replies.map((r, slot) => ({ slot, name: r.name, big: '200 OK', small: `Charged ${price(r.cost)}`, value: r.value, verdict: r.verdict, good: r.good }))),
    ({ seconds, gap, width, height }, parcels) => {
      at.current += (target.current - at.current) * (1 - Math.exp(-gap * 8))
      heat.current = 0.1 + (at.current / LAST) * 0.9
      const narrow = width <= 860
      parcels?.draw({ q: Math.min(3.02, 1 + at.current), poses: narrow ? NARROW : WIDE, stacked: narrow, seconds, width, height, tilt, dark: isDark() })
      if (parcels) canvas.current?.setAttribute('data-ready', '')
    },
    !calm,
  )
  const jump = (n: number) => scrollTo({ top: section.current!.offsetTop + n * innerHeight, behavior: 'smooth' })
  if (calm) return (
    <section className="intro still" aria-label="Why check">
      <Gradient />
      <div className="intro-still"><h2>They all said 200 OK. One was right.</h2><p>{BEATS[0].text} The company has {lookup.truth} employees.</p>
        <ul>{lookup.replies.map((r, slot) => <li key={r.id} data-good={r.good || undefined}><span><Bullet slot={slot} />{r.name}</span><strong>{r.value}</strong><span>{r.verdict}, charged {price(r.cost)}</span></li>)}</ul></div>
    </section>
  )
  return (
    <section ref={section} className="intro" aria-label="Why check">
      <div className="pin" ref={pin} data-beat={now}>
        <Gradient shift={heat} />
        <div className="beats">
          {BEATS.map((b, n) => <div key={b.title} className={now === n ? 'beat now' : 'beat'}><h2>{b.title.split(' ').map((word, i) => <span key={i}><i style={{ transitionDelay: `${now === n ? 60 + i * 55 : 0}ms` }}>{word}</i> </span>)}</h2><p>{b.text}</p></div>)}
        </div>
        <canvas ref={canvas} className="parcels" aria-hidden="true" />
        <div className="cue">
          <button type="button" onClick={() => jump(now < LAST ? now + 1 : LAST + 1)}>{['Scroll to open them', 'Keep going', 'See how it works'][now]}<ArrowDown aria-hidden /></button>
          <ol aria-hidden="true">{BEATS.map((b, n) => <li key={b.title} data-on={n <= now || undefined} />)}</ol>
          <a href="#start">Skip the intro</a>
        </div>
      </div>
    </section>
  )
}
