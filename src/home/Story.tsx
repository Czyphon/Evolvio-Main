'use client'
import { useRef, type CSSProperties } from 'react'
import { num, pct, usd } from '../format.ts'
import { ProviderName } from '../ui/bits.tsx'
import { useCalm } from '../ui/measure.ts'
import { useScenes } from './motion.ts'
import type { Lane, Sample } from './sample.ts'

type Props = Pick<Sample, 'story' | 'goal' | 'inputs' | 'training' | 'holdout'>
const SHOWN: ('came' | 'usable' | 'used')[] = ['came', 'usable', 'used'], HEAD = ['Said 200 OK', 'Usable', 'Used']
const total = (marks: boolean[]) => marks.filter(Boolean).length

/** One lane for each provider and one for the route, then the split into seen and unseen inputs, then the counts that decide it. */
function Sheet({ step, story: { lanes, regions, proof }, inputs, training, holdout }: Props & { step: number }) {
  const shown = SHOWN[Math.min(step, 2)], size = lanes[0].came.length
  const starts = regions.reduce<number[]>((list, r) => [...list, (list.at(-1) ?? 0) + r.take], [])
  const marks = (on: (i: number) => Lane | undefined, pale: boolean, n: number) => Array.from({ length: size }, (_, i) => {
    const lane = on(i)
    return <i key={i} className={`${lane ? `on ${pale ? 'pale' : `line-${lane.slot}`}` : ''}${starts.includes(i) ? ' region' : ''}`} style={{ '--wait': `${i * 18 + n * 25}ms` } as CSSProperties} />
  })
  const answered = (i: number) => lanes.find((l) => l.used[i]), CHAIN = [['Your inputs', num(inputs)], ['Choose the route', num(training)], ['Freeze it', 'Version 1'], ['Test it', `${num(holdout)} unseen`]]
  return (
    <div className="wrap sheet" data-step={step} aria-hidden="true">
      <div className="lanes">
        <div className="lane lane-head"><span>{size} inputs</span><div>{regions.map((r) => <b key={r.name} style={{ flexGrow: r.take }}>{r.name}</b>)}</div><span>{HEAD[Math.min(step, 2)]}</span></div>
        {lanes.map((lane, n) => <div key={lane.name} className="lane"><span><ProviderName slot={lane.slot} name={lane.name} /></span><div>{marks((i) => (lane[shown][i] ? lane : undefined), step === 0, n)}</div><span>{total(lane[shown])} of {size}</span></div>)}
        <div className="lane route-lane" data-seen={step >= 2}><span>Your route</span><div>{marks((i) => (step >= 2 ? answered(i) : undefined), false, 3)}</div><span>{step >= 2 ? `${lanes.reduce((sum, l) => sum + total(l.used), 0)} of ${size}` : ''}</span></div>
      </div>
      <div className="chain">{CHAIN.map(([kind, value], n) => <p key={kind} style={{ transitionDelay: `${step === 3 ? 80 + n * 80 : 0}ms` }}>{kind}<b>{value}</b></p>)}</div>
      <div className="proof">{proof.map((r, n) => <p key={r.name} className={n === 1 ? 'lit' : undefined} style={{ transitionDelay: `${step === 4 ? 60 + n * 90 : 0}ms` }}><strong>{num(r.usable.count)}</strong>of {num(r.usable.of)}, for {usd(r.cost)}<br />{r.name}</p>)}</div>
    </div>
  )
}

/** One evaluation, told by scrolling. With reduced motion it's a plain list. */
export function Story(props: Props) {
  const calm = useCalm(), section = useRef<HTMLElement>(null), clock = useRef<HTMLDivElement>(null)
  const numbers = props.story.proof.map((r) => `${r.name}: ${num(r.usable.count)} of ${num(r.usable.of)}, for ${usd(r.cost)}.`).join(' ')
  /** `seen` describes the picture. `said` puts the picture into words, for anyone who doesn't get it. */
  const SCENES: { tab: string; title: string; text: string; seen?: string; said?: string }[] = [
    { tab: 'Same inputs', title: 'Send the same inputs', text: 'Every provider gets the inputs you really process.', seen: 'Each light mark is a call that came back as 200 OK.' },
    { tab: 'Checked', title: 'Check every answer', text: 'Evolvio compares each one with what you already know. Blank, wrong and unreadable answers drop out.' },
    { tab: 'Combined', title: 'Fill the gaps', text: 'When the first answer fails the checks, a second provider steps in. Each region gets the cheapest order that reaches your target.' },
    { tab: 'Unseen inputs', title: 'Test it on new inputs', text: 'Some of your inputs were set aside before the route was chosen. The frozen route has to work on those too.' },
    { tab: 'Proof', title: 'Get proof, not a guess', text: `Usable results on the ${num(props.holdout)} unseen inputs, and the price for every 1,000. The goal was ${pct(props.goal, 0)} usable for the least money.`, said: numbers },
  ]
  const { now, jump } = useScenes(section, clock, SCENES.length, calm)
  return (
    <section ref={section} id="how" className={calm ? 'story' : 'story scene'} aria-label="How it works">
      <div className="pin" data-step={now}>
        {!calm && <Sheet step={now} {...props} />}
        <ol className="wrap scenes">{SCENES.map((s, n) => <li key={s.tab} className={n === now ? 'now' : undefined}><h2>{s.title}</h2><p>{s.text}{!calm && s.seen && ` ${s.seen}`}{s.said && <span className={calm ? undefined : 'sr-only'}> {s.said}</span>}</p></li>)}</ol>
        {!calm && (
          <div ref={clock} className="wrap clock" role="group" aria-label="Jump to a step">
            {SCENES.map((s, n) => <button key={s.tab} type="button" aria-current={n === now ? 'step' : undefined} onClick={() => jump(n)}><i />{s.tab}</button>)}
          </div>
        )}
      </div>
    </section>
  )
}
