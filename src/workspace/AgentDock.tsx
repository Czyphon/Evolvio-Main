'use client'
import { ArrowUp, Check, Maximize2, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { downloadPipeline, downloadWorkflow, type As } from '../downloads.ts'
import { and, num, pct, price as unitPrice, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { library, newWorkflowId, type Workflow } from '../workflow/contract.ts'
import { price } from '../../dummy/engine/workflow.ts'
import { Thumbnail } from '../workflow/view.tsx'
import { DownloadMenu } from '../ui/Menu.tsx'
import { Progress } from '../ui/Progress.tsx'
import { LookupCard, type LookupState } from './LookupCard.tsx'
import { EquityApproval, EquityResults } from '../workflow/EquityPanel.tsx'
import { planProblem } from '../workflow/Scenarios.tsx'
import { useTests } from '../workflow/TestPanel.tsx'
import { showPlans } from './PlanPicker.tsx'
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
/** What was saved from an answer, so it isn't saved twice. */
type Kept = { plan?: string; build?: string }
interface Turn { prompt: string; kept?: Kept; original?: string; applied?: boolean; steps: Step[]; lookup?: LookupState; reply?: Reply; error?: string }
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
  const amend = (at: number, more: (t: Turn) => Partial<Turn>) => setThreads(old => ({ ...old, [subject.key]: (old[subject.key] ?? []).map((t, i) => i === at ? { ...t, ...more(t) } : t) }))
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
              {t.reply && <><p>{t.reply.answer}</p><Actions reply={t.reply} subject={subject} applied={t.applied} stale={t.original !== snapshot(subject)} lookup={t.lookup} onLookup={lookup => amend(i, () => ({ lookup }))} kept={t.kept} onKept={kept => amend(i, turn => ({ kept: { ...turn.kept, ...kept } }))} /><small>{t.reply.source === 'Groq' ? (t.reply.written ? 'Planned and written by Groq. Evolvio checked every number.' : 'Planned by Groq. Every number comes from Evolvio.') : t.reply.why ?? 'Worked out on this service, without a language model.'}</small></>}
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
export function Actions({ reply, subject, lookup, onLookup, applied, stale, kept, onKept }: { reply: Reply; kept?: Kept; onKept?: (kept: Kept) => void; applied?: boolean; stale?: boolean; subject?: Subject; lookup?: LookupState; onLookup?: (state: LookupState) => void }) {
  const [visible, setVisible] = useState(6), [own, setOwn] = useState<Kept>({}), saved = kept ?? own
  const keep = onKept ?? ((more: Kept) => setOwn((old) => ({ ...old, ...more })))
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
      {reply.plan && <PlanCard plan={reply.plan} saved={saved.plan} onSaved={(plan) => keep({ plan })} />}
      {reply.workflow && subject?.evaluationId && (
        <div className="act">
          <strong>Monthly workflow</strong>
          <dl><div><dt>Calls</dt><dd>{num(Math.round(reply.workflow.calls))}</dd></div><div><dt>Cost</dt><dd>{usd(reply.workflow.monthlyUSD)}</dd></div><div><dt>Usable</dt><dd>{pct(reply.workflow.usable)}</dd></div></dl>
          <Link className="button small" href={`/app/evaluations/${subject.evaluationId}/workflow?${new URLSearchParams({ primary: reply.workflow.primary, fallback: reply.workflow.fallback ?? '' })}`}>Open it on the canvas</Link>
        </div>
      )}
      {reply.build && <BuildCard build={reply.build} saved={saved.build} onSaved={(build) => keep({ build })} />}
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

/** A workflow the agent put together. Saving or opening it calls nobody. */
function BuildCard({ build: { workflow, calls, totalMicros, usable, receipt }, saved, onSaved }: { build: NonNullable<Reply['build']>; saved?: string; onSaved: (id: string) => void }) {
  const { backend, connection, changed, info: { subscription } } = useWorkspace(), router = useRouter(), { busy, error, act } = useAction('Saving the workflow'), store = library(connection.kind === 'studio')
  const over = planProblem(workflow, subscription?.plans[subscription.tier])
  const files = useAction('Preparing the download'), pipeline = (as: As) => () => files.act(async () => downloadPipeline(as, workflow, saved ?? null, await backend.listProviders()))
  const save = async () => { const id = newWorkflowId(); await store.save({ id, workflow, positions: {} }); onSaved(id); changed(); return id }
  // One that was deleted since is saved again, so opening it always works.
  const open = () => act(async () => { const id = saved && (await store.list()).some((w) => w.id === saved) ? saved : await save(); router.push(`/app/workflows?open=${id}`) })
  return (
    <div className="act built">
      <Thumbnail workflow={workflow} quote={price(workflow)} />
      <strong>{workflow.name}</strong>
      {!workflow.equity && <dl><div><dt>Calls a {workflow.per}</dt><dd>{num(Math.round(calls))}</dd></div><div><dt>Cost</dt><dd>{usd(totalMicros / 1e6)}</dd></div>{usable !== null && <div><dt>Usable, estimated</dt><dd>{pct(usable)}</dd></div>}</dl>}
      {workflow.equity && connection.kind === 'studio' && <BatchRun workflow={workflow} receipt={receipt} />}
      {over && !saved ? <><p>{over} Switch plans to save it, or ask for a smaller one.</p><button type="button" className="button small" onClick={showPlans}>Compare plans</button></> : <>
        <div className="button-row">
          {!saved && <button type="button" className="button small primary" disabled={busy} onClick={() => act(async () => { await save() })}>{busy ? 'Saving' : 'Save workflow'}</button>}
          <button type="button" className="button small" disabled={busy} onClick={open}>Open on the canvas</button>
        </div>
        {saved ? <p className="hint" role="status"><Check className="inline-check" aria-hidden />Saved to your workflows</p> : <p className="hint">Opening it saves it too. You can change and test it there.</p>}
      </>}
      <DownloadMenu busy={files.busy} choices={[
        { label: 'Workflow (PDF)', about: 'The drawing, the parts and the estimate', run: () => files.act(() => downloadWorkflow(workflow, price(workflow))) },
        { label: 'Pipeline schematic (PDF)', about: 'Everything Codex, Cursor or Claude Code needs to build it', run: pipeline('pdf') },
        { label: 'Pipeline schematic (JSON)', about: 'The same, in a form programs read', run: pipeline('json') },
      ]} />
      {(error ?? files.error) && <Failure message={(error ?? files.error)!} />}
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

function PlanCard({ plan, saved, onSaved }: { plan: Plan; saved?: string; onSaved: (id: string) => void }) {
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
      {!saved && locked.length > 0 && <p>{and(locked.map((p) => p.name))} {locked.length === 1 ? 'needs' : 'need'} a key before it can run. You can save it now and add the key next.</p>}
      {!saved && plan.waits && <p>Today’s allowance for one of these services is used up. Save it now and run it tomorrow.</p>}
      <div className="button-row">
        {saved ? <Link className="button small" href={`/app/evaluations/${saved}/setup`}>Open the saved test</Link>
          : <button type="button" className="button small primary" disabled={busy} onClick={() => act(async () => { const made = await backend.createEvaluation(project, plan.request); onSaved(made.id); changed(); router.push(`/app/evaluations/${made.id}/setup`) })}>{busy ? 'Saving' : 'Save this test'}</button>}
        <Link className="button small" href={details}>Change details</Link>
      </div>
      <p className="hint">{saved ? 'Saved to your evaluations.' : 'Saving calls nobody. You approve the run next.'}</p>
      {error && <Failure message={error} />}
    </div>
  )
}
