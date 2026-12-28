'use client'
import { ArrowUp, Maximize2, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { num, pct, price as unitPrice, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { library, newWorkflowId, type Workflow } from '../workflow/contract.ts'
import { price } from '../../dummy/engine/workflow.ts'
import { Thumbnail } from '../workflow/view.tsx'
import { Progress } from '../ui/Progress.tsx'
import { LookupCard, type LookupState } from './LookupCard.tsx'
import { EquityApproval, EquityResults } from '../workflow/EquityPanel.tsx'
import { useTests } from '../workflow/TestPanel.tsx'
import { studioCall, useStudio } from './Studio.tsx'
import { Conversation, agentStatus, appendStep, askAgent, type Edit, type Plan, type Reply, type Step } from './agent.ts'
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
  selected?: string
  sourceGraph?: NonNullable<Reply['selection']> & { inputs?: number }
  onApply?: (reply: Reply) => boolean
  onAddSource?: (source: NonNullable<Reply['matches']>[number]) => void
  onEdit?: (edit: Edit) => void
}
const snapshot = (subject: Subject) => JSON.stringify([subject.key, subject.workflow, subject.sourceGraph])
interface Turn { prompt: string; original?: string; applied?: boolean; steps: Step[]; lookup?: LookupState; reply?: Reply; error?: string }
interface Agent {
  open: boolean
  setOpen: (open: boolean) => void
  subject: Subject
  setSubject: (subject?: Subject) => void
  threads: Record<string, Turn[]>
  setThreads: (change: (old: Record<string, Turn[]>) => Record<string, Turn[]>) => void
}
const WORKSPACE: Subject = { key: 'workspace', about: 'Everything in this workspace', ideas: ['What should I do next?', 'Find news APIs without a key', 'Fetch the latest S&P 500 price with yfinance', 'Get 5-minute bars for AAPL from Yahoo Finance', 'Build a 5-minute pipeline for NVDA, AAPL, MSFT and ORCL with Yahoo and Alpaca', 'Build a workflow for exchange rates on 5,000 invoices a month, with a backup and a cache', 'Make a crypto price pipeline where two services have to agree', 'Plan a test of dictionary definitions at 95% usable'] }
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
  const stamp = subject && `${snapshot(subject)}/${subject.runId ?? ''}/${subject.selected ?? ''}`
  useEffect(() => {
    const current = latest.current
    let active = true
    set?.(current && { ...current,
      onEdit: (edit) => { if (active) latest.current?.onEdit?.(edit) },
      onAddSource: current.onAddSource && ((source) => { if (active) latest.current?.onAddSource?.(source) }),
      onApply: (reply) => Boolean(active && latest.current && snapshot(latest.current) === snapshot(current) && latest.current.onApply?.(reply)),
    })
    return () => { active = false }
  }, [set, stamp])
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

export function Steps({ steps, busy }: { steps: Pick<Step, 'title' | 'detail' | 'active'>[]; busy?: boolean }) {
  const current = steps.find(s => s.active), finished = steps.filter(s => !s.active)
  return <>
    {!!finished.length && <ol className="steps" aria-label="What the agent did">
      {finished.map((s, i) => <li key={i}><strong>{s.title}</strong>{s.detail}</li>)}
    </ol>}
    {busy && <Progress label={current?.title ?? (finished.length ? 'Working on the next step' : 'Reading your request')} detail={current?.detail} />}
  </>
}

function ToolList({ groups, expanded = false }: { groups: NonNullable<Reply['capabilities']>; expanded?: boolean }) {
  return <details className="tool-list" open={expanded}>
    <summary>{Object.values(groups).flat().length} agent tools</summary>
    <p>Tools depend on the active screen and plan. Open a graph to change it.</p>
    {Object.entries(groups).map(([name, tools]) => <section key={name}><strong>{name}</strong>
      <div>{tools.map(tool => <code key={tool}>{tool}</code>)}</div></section>)}
  </details>
}

/** Which model is answering. People asked, and a silent fallback looks just like an answer. */
export function ModelStatus({ stamp }: { stamp: string }) {
  const { data } = useLoad(`agent/${stamp}`, (_, signal) => agentStatus(signal))
  if (!data) return null
  const name = data.model.split('/').at(-1)!
  return <>{data.capabilities && <ToolList groups={data.capabilities} />}{data.configured && !data.trouble ? <p className="model" title={data.standIn ? `${data.standIn.split('/').at(-1)} steps in when it’s busy.` : undefined}><i />{name} on Groq<span>{num(data.used)} of {num(data.limit)} shared model calls today</span></p> : <p className="model off"><i />{data.trouble}</p>}</>
}

export function ConversationMemory({ thread, busy, onReset }: { thread: string; busy: boolean; onReset: () => void }) {
  const [shown, setShown] = useState(false)
  return <details className="tool-list memory" onToggle={e => setShown(e.currentTarget.open)}>
    <summary>Conversation memory</summary>
    {shown && <History key={thread} thread={thread} busy={busy} onReset={onReset} />}
  </details>
}

function History({ thread, busy, onReset }: { thread: string; busy: boolean; onReset: () => void }) {
  const clear = useAction('Clearing conversation')
  const { data, error, retry } = useLoad(`conversation/${thread}/${busy}`, (_, signal) => studioCall('assistant/history', Conversation, { thread }, signal))
  return <>
    <p>Up to 12 recent exchanges are saved for this conversation in your workspace. Keep secrets out of chat.</p>
    {data?.turns.map((t, i) => <section key={i}><strong>{t.prompt}</strong><p>{t.answer}</p>
      {t.apiIds && <small>{t.apiIds.join(' · ')}</small>}
      {t.lookup && <small>{[t.lookup.provider, t.lookup.symbol, t.lookup.interval, t.lookup.result?.sessionDate ?? t.lookup.date, t.lookup.result?.outcome,
        t.lookup.result?.barCount && `${t.lookup.result.barCount} bars`, t.lookup.result?.latestClose != null && `Close ${t.lookup.result.latestClose}`].filter(Boolean).join(' · ')}</small>}
    </section>)}
    {data && !data.turns.length && <p>No saved messages.</p>}
    {(clear.error || error) && <Failure message={clear.error ?? error!} />}
    <button type="button" className="button small" disabled={busy || clear.busy} onClick={() => clear.act(async () => {
      await studioCall('assistant/reset', Conversation, { thread })
      onReset()
      retry()
    })}>Clear conversation</button>
  </>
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
    setThreads((old) => ({ ...old, [subject.key]: [...(old[subject.key] ?? []), { prompt, steps: [], original: snapshot(subject) }] }))
    try {
      const reply = await askAgent({ prompt, thread: subject.key, runId: subject.workflow ? undefined : subject.runId, workflow: subject.workflow, selected: subject.selected, sourceGraph: subject.sourceGraph }, (step) => change((t) => ({ ...t, steps: appendStep(t.steps, step) })))
      const applied = reply.apply && subject.onApply?.(reply)
      change((t) => ({ ...t, reply, applied }))
    } catch (e) { change((t) => ({ ...t, error: messageOf(e) })) }
  }
  return (
    <div className="chat">
      <div className="chat-log" ref={log}>
        {!turns.length && (
          <div className="chat-start">
            <p>{subject.workflow ? 'Ask for a change to edit this canvas directly. Use Undo to revert, or ask for a preview first.' : subject.sourceGraph ? 'Ask me to select or disconnect services on this benchmark graph.' : 'I can search the API database, plan tests, build workflows and read results.'} You approve all live calls.</p>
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
              {t.reply && <><p>{t.reply.answer}</p><Actions reply={t.reply} subject={subject} applied={t.applied} stale={t.original !== snapshot(subject)} lookup={t.lookup} onLookup={lookup => setThreads(old => ({ ...old,
                [subject.key]: old[subject.key].map((turn, index) => index === i ? { ...turn, lookup } : turn) }))} /><small>{t.reply.source === 'Groq' ? (t.reply.written ? 'Planned and written by Groq. Evolvio checked every number.' : 'Planned by Groq. Every number comes from Evolvio.') : t.reply.why ?? 'Worked out on this service, without a language model.'}</small></>}
              {t.error && <Failure message={t.error} onRetry={() => ask(t.prompt)} />}
            </section>
          )
        })}
      </div>
      <ConversationMemory thread={subject.key} busy={busy} onReset={() => setThreads(old => ({ ...old, [subject.key]: [] }))} />
      <ModelStatus stamp={`${turns.length}/${busy}`} />
      {subscription && <small className="agent-meter">{subscription.agentUsed} / {subscription.plans[subscription.tier].agentRequests} agent requests used today · Resets at 00:00 UTC</small>}
      <Composer label="Ask the agent" placeholder="Ask, or describe what you need" note={subject.about} busy={busy} onSend={ask} />
    </div>
  )
}

/** Edits are scoped to the graph that was open when the user asked. */
export function Actions({ reply, subject, lookup, onLookup, applied, stale }: { reply: Reply; applied?: boolean; stale?: boolean; subject?: Subject; lookup?: LookupState; onLookup?: (state: LookupState) => void }) {
  const [visible, setVisible] = useState(6)
  return (
    <>
      {reply.capabilities && <ToolList groups={reply.capabilities} expanded />}
      {reply.matches?.slice(0, visible).map(m => <details className="act api-match" key={m.id}>
        <summary><strong>{m.name}</strong><small>{m.status === 'ready' ? 'Ready' : m.status === 'needs_key' ? 'Needs a key' : 'Catalog only'} · {m.access === 'public' ? 'No key' : 'Key required'}</small></summary>
        <code>{m.id}</code>
        <p>{m.summary}</p>
        {!!m.inputs.length && <p>Inputs · {m.inputs.join(', ')}</p>}
        {!!m.fields.length && <p>Fields · {m.fields.join(', ')}</p>}
        {m.usdPerCall !== null && <p>Configured price · {unitPrice(m.usdPerCall)} per call</p>}
        {m.docs && <a href={m.docs} target="_blank" rel="noreferrer">Documentation</a>}
        {subject?.onAddSource && <div><button className="button small" type="button" onClick={() => subject.onAddSource?.(m)}>Add to canvas</button></div>}
        {subject?.sourceGraph && subject.sourceGraph.workload === m.workload && m.status === 'ready' && !subject.sourceGraph.providers.includes(m.id) &&
          <div><button className="button small" type="button" onClick={() => subject.onApply?.({ ...reply, selection: { workload: m.workload, providers: [...subject.sourceGraph!.providers, m.id] } })}>Connect to benchmark</button></div>}
      </details>)}
      {reply.matches && reply.matches.length > visible && <button className="button small" type="button" onClick={() => setVisible(visible + 6)}>Show more APIs · {visible} of {reply.matches.length}</button>}
      {applied && <strong role="status">{reply.selection ? 'Applied to the benchmark graph' : 'Applied to the canvas · Undo is available'}</strong>}
      {!applied && (reply.edits || reply.selection) && (stale || reply.apply) && <p className="hint">The editor changed or could not accept this update. Ask again on the current graph.</p>}
      {reply.selection && !reply.apply && !stale && <button type="button" className="button small" onClick={() => subject?.onApply?.(reply)}>Use this selection</button>}
      {reply.lookup && <LookupCard request={reply.lookup} state={lookup} onChange={onLookup} />}
      {reply.plan && <PlanCard plan={reply.plan} />}
      {reply.workflow && subject?.evaluationId && (
        <div className="act">
          <strong>Monthly workflow</strong>
          <dl><div><dt>Calls</dt><dd>{num(Math.round(reply.workflow.calls))}</dd></div><div><dt>Cost</dt><dd>{usd(reply.workflow.monthlyUSD)}</dd></div><div><dt>Usable</dt><dd>{pct(reply.workflow.usable)}</dd></div></dl>
          <Link className="button small" href={`/app/evaluations/${subject.evaluationId}/workflow?${new URLSearchParams({ primary: reply.workflow.primary, fallback: reply.workflow.fallback ?? '' })}`}>Open it on the canvas</Link>
        </div>
      )}
      {reply.build && <BuildCard build={reply.build} />}
      {subject && reply.edits?.map((edit) => (
        <div className="act" key={edit.id}>
          <strong>{edit.title}</strong>
          <dl><div><dt>Calls</dt><dd>{num(Math.round(edit.calls))}</dd></div><div><dt>Cost</dt><dd>{usd(edit.totalMicros / 1e6)}</dd></div>{edit.usable !== null && <div><dt>Usable</dt><dd>{pct(edit.usable)}</dd></div>}</dl>
          {!applied && !stale && <button type="button" className="button small" onClick={() => subject.onEdit?.(edit)}>Preview on the canvas</button>}
        </div>
      ))}
      {reply.links?.map((link) => <Link key={link.href} className="button small" href={link.href}>{link.label}</Link>)}
    </>
  )
}

/** A workflow the agent put together. Opening it saves it, and calls nobody. */
function BuildCard({ build: { workflow, calls, totalMicros, usable, receipt } }: { build: NonNullable<Reply['build']> }) {
  const { connection, changed } = useWorkspace(), router = useRouter(), { busy, error, act } = useAction('Saving the workflow'), [saved, setSaved] = useState<string>()
  const open = () => act(async () => {
    const id = saved ?? newWorkflowId()
    if (!saved) { await library(connection.kind === 'studio').save({ id, workflow, positions: {} }); setSaved(id); changed() }
    router.push(`/app/workflows?open=${id}`)
  })
  return (
    <div className="act built">
      <Thumbnail workflow={workflow} quote={price(workflow)} />
      <strong>{workflow.name}</strong>
      {!workflow.equity && <dl><div><dt>Calls a {workflow.per}</dt><dd>{num(Math.round(calls))}</dd></div><div><dt>Cost</dt><dd>{usd(totalMicros / 1e6)}</dd></div>{usable !== null && <div><dt>Usable, estimated</dt><dd>{pct(usable)}</dd></div>}</dl>}
      {workflow.equity && connection.kind === 'studio' && <BatchRun workflow={workflow} receipt={receipt} />}
      <button type="button" className="button small primary" disabled={busy} onClick={open}>{busy ? 'Opening' : 'Open on the canvas'}</button>
      <p className="hint">Saves it to your workflows. You can change and test it there.</p>
      {error && <Failure message={error} />}
    </div>
  )
}

function BatchRun({ workflow, receipt }: Pick<NonNullable<Reply['build']>, 'workflow' | 'receipt'>) {
  const { data, error } = useStudio(), [id] = useState(newWorkflowId)
  const tests = useTests(receipt?.id ?? id, workflow), test = tests.tried?.test
  return <div className="stock-panel">
    {data ? <EquityApproval workflow={workflow} live={data.providers} receipt={receipt} tests={tests} /> :
      error ? <Failure message={error} /> : <Progress label="Checking provider readiness" />}
    {tests.error && <Failure message={tests.error} />}
    {tests.reconnecting && <p role="status">Reconnecting to the pipeline…</p>}
    {test && <>
      <Progress active={tests.running} label={test.activity || (tests.running ? 'Waiting for the worker' : 'Pipeline ' + test.status)}
        done={test.calls} total={test.callCap} detail={`${test.calls} of ${test.callCap} calls · ${usd(test.spend)}`} />
      {tests.running && <button type="button" disabled={tests.busy} className="button small" onClick={() => void tests.stop()}>Stop pipeline</button>}
      {test.error && <p role="alert">{test.error}</p>}
      <EquityResults test={test} />
    </>}
  </div>
}

function PlanCard({ plan }: { plan: Plan }) {
  const { backend, changed } = useWorkspace(), project = useProject(), router = useRouter(), { busy, error, act } = useAction('Saving the benchmark plan')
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
