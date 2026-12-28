'use client'
import { ArrowUp, Maximize2, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { num, pct, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { library, newWorkflowId, type Workflow } from '../workflow/contract.ts'
import { price } from '../../dummy/engine/workflow.ts'
import { Thumbnail } from '../workflow/view.tsx'
import { agentStatus, askAgent, type Edit, type Plan, type Reply, type Step } from './agent.ts'
import { Bar } from './Bar.tsx'
import { messageOf, useAction, useLoad, useProject, useWorkspace } from './hooks.ts'

/** What is on screen, so a question like "which was faster?" needs no explaining. */
export interface Subject {
  /** One conversation is kept for each. */
  key: string
  about: string
  ideas: string[]
  runId?: string
  evaluationId?: string
  workflow?: Workflow
  onEdit?: (edit: Edit) => void
}
interface Turn { prompt: string; steps: Step[]; reply?: Reply; error?: string }
interface Agent {
  open: boolean
  setOpen: (open: boolean) => void
  subject: Subject
  setSubject: (subject?: Subject) => void
  threads: Record<string, Turn[]>
  setThreads: (change: (old: Record<string, Turn[]>) => Record<string, Turn[]>) => void
}
const WORKSPACE: Subject = { key: 'workspace', about: 'Everything in this workspace', ideas: ['What should I do next?', 'Build a workflow for exchange rates on 5,000 invoices a month, with a backup and a cache', 'Make a crypto price pipeline where two services have to agree', 'Plan a test of dictionary definitions at 95% usable'] }
const Context = createContext<Agent | null>(null)
export const useAgent = () => useContext(Context)

export function AgentProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false), [subject, setSubject] = useState<Subject>(), [threads, setThreads] = useState<Record<string, Turn[]>>({})
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen((o) => !o) } }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  const value = useMemo(() => ({ open, setOpen, subject: subject ?? WORKSPACE, setSubject, threads, setThreads }), [open, subject, threads])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

/** Tells the agent what this screen is about, for as long as it is up. */
export function useSubject(subject: Subject | undefined) {
  const set = useAgent()?.setSubject, latest = useRef(subject)
  latest.current = subject
  const stamp = subject && `${subject.key}/${subject.runId ?? ''}/${subject.workflow ? JSON.stringify(subject.workflow) : ''}`
  useEffect(() => { set?.(latest.current && { ...latest.current, onEdit: (edit) => latest.current?.onEdit?.(edit) }) }, [set, stamp])
  useEffect(() => () => set?.(undefined), [set])
}

export function Dock() {
  const agent = useAgent()!
  if (!agent.open) return null
  return (
    <aside className="dock" aria-label="Agent">
      <header>
        <h2>Agent</h2>
        <Link className="icon-button" href="/app/assistant" aria-label="Open the agent on its own page" title="Open on its own page" onClick={() => agent.setOpen(false)}><Maximize2 aria-hidden /></Link>
        <button type="button" className="icon-button" aria-label="Close the agent" onClick={() => agent.setOpen(false)}><X aria-hidden /></button>
      </header>
      <Chat subject={agent.subject} />
    </aside>
  )
}

export function AgentPage() {
  return <div className="agent-page"><Bar title="Agent" /><Chat subject={WORKSPACE} /></div>
}

/** A box that grows with what is typed. Enter sends. */
export function Composer({ onSend, busy, placeholder, note, start = '', label }: { onSend: (text: string) => void; busy: boolean; placeholder: string; note?: string; start?: string; label: string }) {
  const [text, setText] = useState(start)
  const send = () => { const said = text.trim(); if (said && !busy) { onSend(said); setText('') } }
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
      <textarea rows={1} maxLength={500} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
      <div><span>{note}</span><button className="button primary" disabled={busy || !text.trim()} aria-label="Send"><ArrowUp aria-hidden /></button></div>
    </form>
  )
}

export function Steps({ steps, busy }: { steps: Pick<Step, 'title' | 'detail'>[]; busy?: boolean }) {
  return (
    <ol className="steps" aria-label="What the agent did">
      {steps.map((s, i) => <li key={i}><strong>{s.title}</strong>{s.detail}</li>)}
      {busy && <li className="now"><strong>{steps.length ? 'Working on the next step' : 'Reading your request'}</strong></li>}
    </ol>
  )
}

/** Which model is answering. People asked, and a silent fallback looks just like an answer. */
export function ModelStatus({ stamp }: { stamp: string }) {
  const { data } = useLoad(`agent/${stamp}`, (_, signal) => agentStatus(signal))
  if (!data) return null
  const name = data.model.split('/').at(-1)!
  return data.configured && !data.trouble ? <p className="model" title={data.standIn ? `${data.standIn.split('/').at(-1)} steps in when it’s busy.` : undefined}><i />{name} on Groq<span>{num(data.used)} of {num(data.limit)} shared model calls today</span></p> : <p className="model off"><i />{data.trouble}</p>
}

function Chat({ subject }: { subject: Subject }) {
  const { connection, connect, info: { subscription } } = useWorkspace(), { threads, setThreads } = useAgent()!
  const turns = threads[subject.key] ?? [], last = turns.at(-1), busy = !!last && !last.reply && !last.error
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { log.current?.scrollTo?.({ top: log.current.scrollHeight, behavior: 'smooth' }) }, [turns])
  if (connection.kind !== 'studio') return (
    <div className="chat"><div className="chat-log"><div className="chat-start"><p>The agent works with the built-in service. Your sample data stays as it is.</p><button type="button" className="button" onClick={() => connect({ kind: 'studio' })}>Switch to the built-in service</button></div></div></div>
  )
  const ask = async (prompt: string) => {
    const at = turns.length, change = (next: (t: Turn) => Turn) => setThreads((old) => ({ ...old, [subject.key]: (old[subject.key] ?? []).map((t, i) => (i === at ? next(t) : t)) }))
    setThreads((old) => ({ ...old, [subject.key]: [...(old[subject.key] ?? []), { prompt, steps: [] }] }))
    try {
      const context = turns.slice(-2).map((t) => t.prompt).join('\n').slice(-500)
      const reply = await askAgent({ prompt, context, runId: subject.workflow ? undefined : subject.runId, workflow: subject.workflow }, (step) => change((t) => ({ ...t, steps: [...t.steps, step] })))
      change((t) => ({ ...t, reply }))
    } catch (e) { change((t) => ({ ...t, error: messageOf(e) })) }
  }
  return (
    <div className="chat">
      <div className="chat-log" ref={log}>
        {!turns.length && (
          <div className="chat-start">
            <p>I can plan tests, build and rewire workflows, and read results. You approve anything that calls a service or spends money.</p>
            <ul>{subject.ideas.map((idea) => <li key={idea}><button type="button" onClick={() => ask(idea)}>{idea}</button></li>)}</ul>
          </div>
        )}
        {turns.map((t, i) => {
          // Without a model the last step is the answer itself, so it isn't said twice.
          const steps = t.reply ? (t.reply.written ? t.reply.steps ?? [] : (t.reply.steps ?? []).slice(0, -1)) : t.steps
          return (
            <section key={i} className="turn" aria-live={i === turns.length - 1 ? 'polite' : undefined}>
              <h3>{t.prompt}</h3>
              {(steps.length > 0 || (!t.reply && !t.error)) && <Steps steps={steps} busy={!t.reply && !t.error} />}
              {t.reply && <><p>{t.reply.answer}</p><Actions reply={t.reply} subject={subject} /><small>{t.reply.source === 'Groq' ? (t.reply.written ? 'Planned and written by Groq. Evolvio checked every number.' : 'Planned by Groq. Every number comes from Evolvio.') : t.reply.why ?? 'Worked out on this service, without a language model.'}</small></>}
              {t.error && <Failure message={t.error} onRetry={() => ask(t.prompt)} />}
            </section>
          )
        })}
      </div>
      <ModelStatus stamp={`${turns.length}/${busy}`} />
      {subscription && <small className="agent-meter">{subscription.agentUsed} / {subscription.plans[subscription.tier].agentRequests} agent requests used today · Resets at 00:00 UTC</small>}
      <Composer label="Ask the agent" placeholder="Ask, or describe what you need" note={subject.about} busy={busy} onSend={ask} />
    </div>
  )
}

/** What the agent prepared. Each one waits for a person. */
function Actions({ reply, subject }: { reply: Reply; subject: Subject }) {
  return (
    <>
      {reply.plan && <PlanCard plan={reply.plan} />}
      {reply.workflow && subject.evaluationId && (
        <div className="act">
          <strong>Monthly workflow</strong>
          <dl><div><dt>Calls</dt><dd>{num(Math.round(reply.workflow.calls))}</dd></div><div><dt>Cost</dt><dd>{usd(reply.workflow.monthlyUSD)}</dd></div><div><dt>Usable</dt><dd>{pct(reply.workflow.usable)}</dd></div></dl>
          <Link className="button small" href={`/app/evaluations/${subject.evaluationId}/workflow?${new URLSearchParams({ primary: reply.workflow.primary, fallback: reply.workflow.fallback ?? '' })}`}>Open it on the canvas</Link>
        </div>
      )}
      {reply.build && <BuildCard build={reply.build} />}
      {reply.edits?.map((edit) => (
        <div className="act" key={edit.id}>
          <strong>{edit.title}</strong>
          <dl><div><dt>Calls</dt><dd>{num(Math.round(edit.calls))}</dd></div><div><dt>Cost</dt><dd>{usd(edit.totalMicros / 1e6)}</dd></div>{edit.usable !== null && <div><dt>Usable</dt><dd>{pct(edit.usable)}</dd></div>}</dl>
          <button type="button" className="button small" onClick={() => subject.onEdit?.(edit)}>Preview on the canvas</button>
        </div>
      ))}
      {reply.links?.map((link) => <Link key={link.href} className="button small" href={link.href}>{link.label}</Link>)}
    </>
  )
}

/** A workflow the agent put together. Opening it saves it, and calls nobody. */
function BuildCard({ build: { workflow, calls, totalMicros, usable } }: { build: NonNullable<Reply['build']> }) {
  const { connection, changed } = useWorkspace(), router = useRouter(), { busy, error, act } = useAction(), [saved, setSaved] = useState<string>()
  const open = () => act(async () => {
    const id = saved ?? newWorkflowId()
    if (!saved) { await library(connection.kind === 'studio').save({ id, workflow, positions: {} }); setSaved(id); changed() }
    router.push(`/app/workflows?open=${id}`)
  })
  return (
    <div className="act built">
      <Thumbnail workflow={workflow} quote={price(workflow)} />
      <strong>{workflow.name}</strong>
      <dl><div><dt>Calls a {workflow.per}</dt><dd>{num(Math.round(calls))}</dd></div><div><dt>Cost</dt><dd>{usd(totalMicros / 1e6)}</dd></div>{usable !== null && <div><dt>Usable, estimated</dt><dd>{pct(usable)}</dd></div>}</dl>
      <button type="button" className="button small primary" disabled={busy} onClick={open}>{busy ? 'Opening' : 'Open on the canvas'}</button>
      <p className="hint">Saves it to your workflows. You can change and test it there.</p>
      {error && <Failure message={error} />}
    </div>
  )
}

function PlanCard({ plan }: { plan: Plan }) {
  const { backend, changed } = useWorkspace(), project = useProject(), router = useRouter(), { busy, error, act } = useAction()
  const locked = plan.providers.filter((p) => p.needsKey), details = `/app/new?${new URLSearchParams({ workload: plan.workload, providers: plan.providers.map((p) => p.id).join(), target: String(plan.target), objective: plan.objective, monthly: String(plan.monthlyInputs), sample: 'full' })}`
  return (
    <div className="act">
      <strong>{plan.title}</strong>
      <p>{plan.providers.map((p) => p.name).join(' and ')}</p>
      <dl>
        <div><dt>Inputs</dt><dd>{num(plan.inputs)}, {num(plan.setAside)} set aside</dd></div><div><dt>Calls</dt><dd>{num(plan.calls)}</dd></div>
        <div><dt>Most it can cost</dt><dd>{usd(plan.usd)}</dd></div><div><dt>Target</dt><dd>{plan.target}% usable</dd></div>
      </dl>
      {locked.length > 0 && <p>{locked.map((p) => p.name).join(' and ')} {locked.length === 1 ? 'needs' : 'need'} a key. Add it under “Change details”.</p>}
      <div className="button-row">
        <button type="button" className="button small primary" disabled={busy || !plan.request || locked.length > 0} onClick={() => act(async () => { const made = await backend.createEvaluation(project, plan.request!); changed(); router.push(`/app/evaluations/${made.id}/setup`) })}>{busy ? 'Saving' : 'Save this test'}</button>
        <Link className="button small" href={details}>Change details</Link>
      </div>
      <p className="hint">Saving calls nobody. You approve the run next.</p>
      {error && <Failure message={error} />}
    </div>
  )
}
