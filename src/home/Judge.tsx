'use client'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { price } from '../format.ts'
import { Bullet } from '../ui/bits.tsx'
import { useCalm } from '../ui/measure.ts'
import { isDark } from '../site/Gradient.tsx'
import { tilt, useStage } from './motion.ts'
import type { makeParcels, Pose } from './parcels.ts'
import type { Lookup, Reply, Sample } from './sample.ts'

const WIDE: Pose[] = [
  { x: -0.22, y: -0.04, wide: 0.46, turn: 0.3, tip: 0.25 }, { x: -0.22, y: -0.04, wide: 0.46, turn: 0.3, tip: 0.25 },
  { x: -0.215, y: -0.12, wide: 0.42, turn: 0.16, tip: 0.45 }, { x: -0.215, y: -0.18, wide: 0.41, turn: 0.04, tip: 0.3 },
]
const NARROW: Pose[] = [
  { x: 0, y: -0.3, wide: 0.96, turn: 0.2, tip: 0.25 }, { x: 0, y: -0.3, wide: 0.96, turn: 0.2, tip: 0.25 }, { x: 0, y: -0.32, wide: 0.94, turn: 0.1, tip: 0.4 }, { x: 0, y: -0.36, wide: 0.94, turn: 0.05, tip: 0.3 },
]
const FAILED: Record<Reply['verdict'], string> = { Right: '', 'Left blank': 'left the field blank', Wrong: 'got it wrong', Unreadable: 'sent an error page', 'Not found': 'found nothing', 'No answer': 'never answered' }

/** The three answers, sealed. They open once you have chosen. */
function Parcels({ lookup, open }: { lookup: Lookup; open: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), at = useRef(0.95)
  useStage<Awaited<ReturnType<typeof makeParcels>>>(
    canvas,
    async (el) => (await import('./parcels.ts')).makeParcels(el, lookup.replies.map((r, slot) => ({ slot, name: r.name, big: price(r.price), small: 'per call', value: r.value, verdict: r.verdict, good: r.good }))),
    ({ seconds, gap, width, height }, parcels) => {
      at.current += ((open ? 2.98 : 0.95) - at.current) * (1 - Math.exp(-gap * 2.6))
      parcels?.draw({ q: at.current, poses: width <= 860 ? NARROW : WIDE, stacked: false, seconds, width, height, tilt, dark: isDark() })
    },
    true,
  )
  return <canvas ref={canvas} aria-hidden="true" />
}

function outcome({ replies }: Lookup, chosen: Reply) {
  const best = replies.filter((r) => r.good).sort((a, b) => a.price - b.price)[0]
  if (!chosen.good) return { title: `${chosen.name} ${FAILED[chosen.verdict]}`, text: `${chosen.cost ? `That still cost ${price(chosen.cost)}` : 'That one was free'}, and now you have to call ${best.name} as well.` }
  if (chosen.id !== best.id) return { title: `${chosen.name} was right, but not cheapest`, text: `${best.name} knew it too, for ${price(best.price)} instead of ${price(chosen.price)}.` }
  return { title: `${chosen.name} was right`, text: replies.filter((r) => r.good).length > 1 ? 'All of them knew this one, so the cheapest was enough.' : 'Nobody else had it.' }
}

export function Judge({ judge }: Pick<Sample, 'judge'>) {
  const [turn, setTurn] = useState(0), [chosen, setChosen] = useState<Reply>()
  const calm = useCalm(), next = useRef<HTMLButtonElement>(null), lookup = judge[turn], last = turn === judge.length - 1
  const choose = (r: Reply) => { setChosen(r); requestAnimationFrame(() => next.current?.focus({ preventScroll: true })) }
  const said = chosen && outcome(lookup, chosen)
  return (
    <section className={chosen ? 'judge alarm' : 'judge'} id="judge">
      {!calm && <Parcels key={turn} lookup={lookup} open={!!chosen} />}
      <div className="judge-grid">
        <div>
          <h2>Who would you call?</h2>
          <div className="update" aria-live="polite">
            <p className="update-count">Lookup {turn + 1} of {judge.length}</p>
            <h3>{lookup.id}.example</h3>
            <p>A company in {lookup.region}. You need to know how many people work there.</p>
            {said ? (
              <div className="reveal">
                <p><strong>{said.title}</strong></p>
                <p>{said.text} For {lookup.region}, the sample route calls {lookup.route}.</p>
                <ul className={calm ? 'did' : 'sr-only'}>{lookup.replies.map((r) => <li key={r.id}>{r.name}: {r.value}. {r.verdict}</li>)}</ul>
              </div>
            ) : <p className="reveal">The price is all you’d normally know.</p>}
          </div>
          <div className="actions">
            {chosen ? <>
              <button ref={next} type="button" className="button primary large" onClick={() => { setChosen(undefined); setTurn(last ? 0 : turn + 1) }}>{last ? 'Play again' : 'Next lookup'}</button>
              <Link className="button large" href={`/app/evaluations/crm-enrichment/evidence?input=${lookup.id}`}>See the evidence</Link>
            </> : lookup.replies.map((r, slot) => <button key={r.id} type="button" className="button large" onClick={() => choose(r)}><Bullet slot={slot} />{r.name}</button>)}
          </div>
        </div>
      </div>
    </section>
  )
}
