'use client'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useRef, type CSSProperties } from 'react'
import { pct } from '../format.ts'
import { Wordmark } from '../ui/bits.tsx'
import { useCalm } from '../ui/measure.ts'
import { clamp, useScenes } from './motion.ts'
import type { Sample } from './sample.ts'

/** In the same order as the sample's answers. `fit` sizes the word to the screen. */
const LOOKS = [
  { word: 'Holds up', stamp: 'solid', color: '#055a68', fit: 15.6, meaning: 'It worked on inputs it had never seen.' },
  { word: 'Missed', stamp: 'line', color: '#0c3350', fit: 19, meaning: 'It fell short on new inputs. Don’t deploy it.' },
  { word: 'No route', stamp: 'line', color: '#1d2530', fit: 14.8, meaning: 'Nothing reaches your goal. You see what does.' },
  { word: 'Too few', stamp: 'dashed', color: '#11161f', fit: 16.8, meaning: 'There isn’t enough evidence, and Evolvio won’t guess.' },
]
type Answer = Sample['answers'][number]
const linkTo = (a: Answer) => `/app/evaluations/${a.id}`

/** The paper tag you'd tie to a parcel once it has been checked. */
function Tag({ answer, look }: { answer: Answer; look: (typeof LOOKS)[number] }) {
  return (
    <div className="tag-hang" aria-hidden="true">
      <div className="paper-tag">
        <Wordmark dark />
        <p><b>{answer.name}</b>{answer.about}</p>
        <strong className={`stamp ${look.stamp}`}>{look.word}</strong>
        <div className="ticks">{Array.from({ length: 10 }, (_, n) => <i key={n} style={{ '--on': pct(clamp(answer.share * 10 - n)) } as CSSProperties} />)}</div>
        <p>{answer.fact}</p>
      </div>
    </div>
  )
}

export function Answers({ answers }: Pick<Sample, 'answers'>) {
  const calm = useCalm(), section = useRef<HTMLElement>(null), clock = useRef<HTMLDivElement>(null)
  const { now, jump } = useScenes(section, clock, LOOKS.length, calm)
  if (calm) return (
    <section className="answers" id="answers">
      <div className="wrap"><h2>You get one of four answers</h2></div>
      <ul>{LOOKS.map((l, n) => <li key={l.word}><Link href={linkTo(answers[n])}><b>{l.word}</b><span>{l.meaning}<em>Open a sample</em></span></Link></li>)}</ul>
    </section>
  )
  return (
    <section ref={section} className="scene verdicts" id="answers" aria-label="The four answers you can get">
      <div className="pin">
        {LOOKS.map((l, n) => <i key={l.word} className={n <= now ? 'pour in' : 'pour'} style={{ background: l.color }} aria-hidden="true" />)}
        <Tag key={now} answer={answers[now]} look={LOOKS[now]} />
        <ol className="wrap scenes">
          {LOOKS.map((l, n) => (
            <li key={l.word} className={n === now ? 'now' : undefined}>
              <h2 style={{ '--fit': l.fit } as CSSProperties}>{l.word}</h2>
              <p>{l.meaning}</p>
              <Link className="button" href={linkTo(answers[n])} tabIndex={n === now ? undefined : -1}>Open a sample<ArrowRight aria-hidden /></Link>
            </li>
          ))}
        </ol>
        <div ref={clock} className="wrap clock" role="group" aria-label="Choose an answer">
          {LOOKS.map((l, n) => <button key={l.word} type="button" aria-current={n === now ? 'step' : undefined} onClick={() => jump(n)}><i />{l.word}</button>)}
        </div>
      </div>
    </section>
  )
}
