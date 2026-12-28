'use client'
import { KeyRound } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { num } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { appendStep, askAgent, Plan, type Reply, type Service, type Step } from '../workspace/agent.ts'
import { Actions, Composer, ConversationMemory, Steps } from '../workspace/AgentDock.tsx'
import { messageOf, useAction, useProject, useWorkspace } from '../workspace/hooks.ts'
import { AddKey } from '../workspace/SourceGraph.tsx'
import { studioCall, useStudio } from '../workspace/Studio.tsx'
import { Rail, Stop } from './Rail.tsx'
import { and, cost, mine, wait } from './words.ts'
import './guide.css'

const IDEAS = ['Exchange rates for our invoices', 'The weather where our stores are', 'Share prices for a weekly report', 'News about our industry', 'Word definitions for a learning app', 'Crypto prices for a dashboard']

/** Say what you need. The agent does the rest, and stops once: before anything is called. */
export function GuideHome() {
  const { connection, connect } = useWorkspace(), router = useRouter(), example = useAction('Opening the example')
  const [need, setNeed] = useState(''), [steps, setSteps] = useState<Step[]>([]), [plan, setPlan] = useState<Plan>(), [said, setSaid] = useState<Reply>(), [error, setError] = useState<string>()
  const asking = !!need && !plan && !said && !error, stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const reset = () => { stop.current?.abort(); setNeed(''); setSteps([]); setPlan(undefined); setSaid(undefined); setError(undefined) }
  const ask = async (text: string) => {
    reset()
    setNeed(text)
    const mineStop = stop.current = new AbortController()
    try {
      const reply = await askAgent({ prompt: text, thread: 'guide' }, (s) => setSteps((old) => appendStep(old, s)), mineStop.signal)
      if (mineStop.signal.aborted) return
      if (reply.plan) setPlan(reply.plan)
      else setSaid(reply)
    } catch (e) { if (!mineStop.signal.aborted) setError(messageOf(e)) }
  }
  if (connection.kind !== 'studio') return (
    <div className="guide"><h1>What data do you need?</h1><p className="lead">The agent plans with the built-in service. You are looking at {connection.kind === 'sample' ? 'made-up sample companies' : 'another backend'} right now. Your plans in the list still open here.</p>
      <div><button type="button" className="button primary large" onClick={() => connect({ kind: 'studio' })}>Switch to the built-in service</button></div></div>
  )
  if (plan) return <Review plan={plan} need={need} onPlan={setPlan} onRestart={reset} />
  return (
    <div className="guide home">
      <h1>What data do you need?</h1>
      <p className="lead">Describe it the way you’d tell a colleague. I’ll find services that have it, test them, and tell you which to use.</p>
      <Composer key={asking ? 'asking' : 'ready'} label="What you need" placeholder="We need today’s exchange rate on about 5,000 invoices a month" busy={asking} onSend={ask} note="You approve before anything is called" />
      <ConversationMemory thread="guide" busy={asking} onReset={reset} />
      {need && <div className="guide-working">{asking ? <><p>“{need}”</p><Steps steps={steps} busy /></> : said ? <><Steps steps={said.written ? said.steps ?? [] : (said.steps ?? []).slice(0, -1)} /><p role="status">{said.answer}</p><Actions reply={said} />{said.why && <p className="hint">{said.why}</p>}</> : error && <Failure message={error} onRetry={() => ask(need)} />}</div>}
      {!asking && (
        <>
          <ul className="guide-ideas">{['Fetch the latest S&P 500 price with yfinance', ...IDEAS].map((idea) => <li key={idea}><button type="button" onClick={() => ask(idea)}>{idea}</button></li>)}</ul>
          <p className="quiet">Want to see where this ends up? <button type="button" className="link" disabled={example.busy} onClick={() => example.act(async () => { const made = await studioCall('example', z.object({ id: z.string() }), {}); router.push(`/app/guide/${made.id}`) })}>{example.busy ? 'Opening an example' : 'Open a finished example'}</button>, with made-up numbers.</p>
          {example.error && <Failure message={example.error} />}
        </>
      )}
    </div>
  )
}

const LEVELS = [{ value: 80, name: 'Most of the time', note: '80 out of 100' }, { value: 90, name: 'Nearly always', note: '90 out of 100' }, { value: 95, name: 'Practically always', note: '95 out of 100' }]

function Review({ plan, need, onPlan, onRestart }: { plan: Plan; need: string; onPlan: (p: Plan) => void; onRestart: () => void }) {
  const { backend, changed, info } = useWorkspace(), project = useProject(), router = useRouter(), change = useAction('Recalculating the plan'), start = useAction('Saving the approved plan')
  const { data: studio, retry } = useStudio(), [adding, setAdding] = useState<string>(), [volume, setVolume] = useState(String(plan.monthlyInputs))
  const locked = plan.providers.filter((p) => p.needsKey), spare = plan.providers.length + plan.others.length > 2
  const revise = (more: Partial<{ providers: string[]; monthlyInputs: number; qualityPercent: number; objective: string }>) => change.act(async () => onPlan(await studioCall('plans', Plan, {
    workload: plan.workload, providers: plan.providers.map((p) => p.id), monthlyInputs: plan.monthlyInputs, qualityPercent: plan.target, objective: plan.objective, need: need.slice(0, 300), ...more,
  })))
  const save = async () => { const made = await backend.createEvaluation(project, plan.request!); mine.add(made.id); changed(); return made }
  const go = () => start.act(async () => { const made = await save(); await backend.startRun(made.id, plan.usd, plan.calls); changed(); router.push(`/app/guide/${made.id}`) })
  const count = Number(volume), fine = Number.isInteger(count) && count >= 1 && count <= 1e9
  const tag = (p: Service) => <span className={p.needsKey ? 'tag' : 'tag good'}>{p.needsKey ? 'Needs a free account' : p.pricePerCall ? `${cost(p.pricePerCall)} each` : 'Free, no sign-up'}</span>
  return (
    <div className="guide">
      <header className="guide-head"><h1>Here’s my plan</h1><button type="button" className="button plain" onClick={onRestart}>Start over</button></header>
      <Rail label="The plan">
        <Stop state="done" title={`You need ${plan.gives}`}><p>“{need}”</p></Stop>
        <Stop state="done" title="How I’ll judge them">
          <div className="answers">
            <label className="answer">How many a month?<input inputMode="numeric" value={volume} aria-invalid={!fine} onChange={(e) => setVolume(e.target.value.replace(/[^\d]/g, ''))} onBlur={() => (fine ? count !== plan.monthlyInputs && revise({ monthlyInputs: count }) : setVolume(String(plan.monthlyInputs)))} /></label>
            <fieldset className="answer"><legend>How often must it work?</legend><div className="segments">{LEVELS.map((l) => <button key={l.value} type="button" aria-pressed={plan.target === l.value} title={l.note} disabled={change.busy} onClick={() => revise({ qualityPercent: l.value })}>{l.name}</button>)}</div></fieldset>
            <fieldset className="answer"><legend>What matters most?</legend><div className="segments"><button type="button" aria-pressed={plan.objective === 'cost'} disabled={change.busy} onClick={() => revise({ objective: 'cost' })}>Lowest cost</button><button type="button" aria-pressed={plan.objective === 'quality'} disabled={change.busy} onClick={() => revise({ objective: 'quality' })}>Best results</button></div></fieldset>
          </div>
        </Stop>
        <Stop state="done" title={`Who I’ll compare`}>
          <ul className="services">
            {[...plan.providers.map((p) => ({ p, on: true })), ...plan.others.map((p) => ({ p, on: false }))].map(({ p, on }) => {
              const ids = plan.providers.map((x) => x.id), stuck = on ? ids.length <= 2 : ids.length >= info.limits.providers
              return (
                <li key={p.id} className={on ? undefined : 'off'}>
                  <label>{spare && <input type="checkbox" checked={on} disabled={change.busy || stuck} title={stuck ? (on ? 'I need at least two to compare' : `I can compare up to ${info.limits.providers}`) : undefined} onChange={() => revise({ providers: on ? ids.filter((x) => x !== p.id) : [...ids, p.id] })} />}<span><strong>{p.name}</strong><small>{p.about}</small></span></label>
                  {tag(p)}
                </li>
              )
            })}
          </ul>
          {locked.length > 0 && !adding && (
            <div className="ask-key"><KeyRound aria-hidden /><p>{and(locked.map((p) => p.name))} {locked.length === 1 ? 'asks' : 'ask'} for a key, a password you get when you make a free account on {locked.length === 1 ? 'its' : 'their'} website. If someone else looks after that, ask them for it.</p>{locked.map((p) => <button key={p.id} type="button" className="button small" onClick={() => setAdding(p.id)}>Enter the {p.name} key</button>)}</div>
          )}
          {adding && studio && <AddKey provider={studio.providers.find((p) => p.id === adding)!} vault={studio.vault} cancel={() => setAdding(undefined)} onAdded={() => { setAdding(undefined); retry(); revise({}) }} />}
        </Stop>
        <Stop state="now" title="Try them out">
          {plan.request ? (
            <>
              <p>I’ll ask each one about the same {num(plan.inputs)} {plan.unit}. That is {num(plan.calls)} small requests, and takes {wait(plan.seconds)}. {plan.setAside > 0 && `I’ll keep ${num(plan.setAside)} of them back to double-check my answer.`}</p>
              {!plan.enough && <p className="callout">One of these services allows too few requests a day for a full test. I can show you how they answer, but not recommend one.</p>}
              <p><strong>{plan.usd ? `It can cost at most ${cost(plan.usd)}.` : 'It costs nothing at the prices set here.'}</strong> {plan.usd ? 'I stop before going over.' : 'If your company has a paid account with one of them, check its price first.'}</p>
              <div className="button-row">
                <button type="button" className="button primary large" disabled={start.busy || change.busy || locked.length > 0} onClick={go}>{start.busy ? 'Starting' : 'Go ahead'}</button>
                <button type="button" className="button large" disabled={start.busy || change.busy || locked.length > 0} onClick={() => start.act(async () => { const made = await save(); router.push(`/app/guide/${made.id}`) })}>Save for later</button>
              </div>
              <p className="hint">By going ahead, you confirm you may use these services for this. The examples are public, and nothing of yours is sent.</p>
            </>
          ) : <p className="callout">Today’s allowance for one of these services is used up. Choose another, or come back tomorrow.</p>}
          {(start.error || change.error) && <Failure message={(start.error || change.error)!} />}
        </Stop>
        <Stop state="later" title="Tell you which to use" />
      </Rail>
    </div>
  )
}
