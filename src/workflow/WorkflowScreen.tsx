'use client'
import { Link2, Play, Plus, Redo2, Sparkles, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { useActivity } from '../ui/Progress.tsx'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { blankPart } from '../../dummy/engine/assemble.ts'
import { changes, fallbackChain, freeId, fromBenchmark, improve, price, refuse, routes, trusted, wireId, withBenchmark, type Evidence } from '../../dummy/engine/workflow.ts'
import type { Evaluation, Provider, Run } from '../backend/contract.ts'
import { downloadPipeline, downloadWorkflow, type As } from '../downloads.ts'
import { download, fileName } from '../exports.ts'
import { day, num, pct } from '../format.ts'
import { settle, type Point } from '../graph/arrange.ts'
import { DRAG_TYPE, Graph, type Picked } from '../graph/Graph.tsx'
import { Failure, Loading } from '../ui/bits.tsx'
import { DownloadMenu } from '../ui/Menu.tsx'
import type { Edit } from '../workspace/agent.ts'
import { useAgent, useSubject } from '../workspace/AgentDock.tsx'
import { Bar } from '../workspace/Bar.tsx'
import { NewApi } from '../workspace/AddApi.tsx'
import { ApiEvidence } from '../workspace/Evidence.tsx'
import { messageOf, useAction, useAdditions, useLoad, useWorkspace, type Added } from '../workspace/hooks.ts'
import { library, listCatalog, newWorkflowId, type CatalogEntry, type Component, type Connection, type Kind, type Port, type Saved, type Workflow } from './contract.ts'
import { BLANK, FORMATS, TEMPLATES } from './templates.ts'
import { showPlans } from '../workspace/PlanPicker.tsx'
import { planProblem, Scenarios } from './Scenarios.tsx'
import { EquitySettings } from './EquityPanel.tsx'
import { TestPanel, useTests } from './TestPanel.tsx'
import { about, ICONS, KIND, money, Thumbnail, toGraph } from './view.tsx'

type Positions = Record<string, Point>
interface Doc { workflow: Workflow; /** Where each card is, when the layout is switched off. */ positions: Positions; locked: boolean }
type Start = Omit<Doc, 'locked'> & { locked?: boolean }
const LOCKED = 'evolvio.graph.locked'
/** Whether new workflows start with the layout switched off, which is how the last one was left. */
const prefersLocked = () => { try { return localStorage.getItem(LOCKED) === '1' } catch { return false } }

// ---------------------------------------------------------------- Choosing one

export function WorkflowScreen() {
  const { connection, changes: stamp, info: { subscription } } = useWorkspace(), store = library(connection.kind === 'studio'), router = useRouter()
  const id = useSearchParams().get('open'), [made, setMade] = useState<Saved>()
  // Autosave refreshes the gallery. Keep an open editor mounted so it retains its undo stack.
  const { data, error, retry } = useLoad(`workflows/${id ?? stamp}`, (_, signal) => store.list(signal))
  const locked = (w: Workflow) => subscription && planProblem(w, subscription.plans[subscription.tier])
  const open = (workflow: Workflow) => { if (locked(workflow)) { showPlans(); return } const entry = { id: newWorkflowId(), workflow, positions: {}, locked: prefersLocked(), updatedAt: new Date().toISOString() }; setMade(entry); router.push(`/app/workflows?open=${entry.id}`) }
  if (id) {
    const entry = made?.id === id ? made : data?.find((w) => w.id === id)
    if (entry) return <Editor key={id} id={id} start={entry} onSave={(doc) => store.save({ id, ...doc })} before={<Link href="/app/workflows">Workflows</Link>} stored fresh={made?.id === id} />
    return <><Bar title="Workflow" before={<Link href="/app/workflows">Workflows</Link>} />{error ? <div className="page"><Failure message={error} onRetry={retry} /></div> : data ? <div className="page"><div className="empty"><h2>This workflow isn’t here</h2><p>It may have been deleted, or made in another browser.</p><Link className="button" href="/app/workflows">All workflows</Link></div></div> : <Loading what="the workflow" />}</>
  }
  return (
    <>
      <Bar title="Workflows"><button type="button" className="button primary" onClick={() => open(BLANK)}>New workflow</button></Bar>
      <div className="page">
        <p>Connect services, checks and outputs, and see what each arrangement costs before you build it. Nothing is called until you approve a test.</p>
        {error && <Failure message={error} onRetry={retry} />}
        {!!data?.length && (
          <section>
            <h2>Yours</h2>
            <ul className="rows">
              {data.map((w) => { const q = price(w.workflow); return (
                <li key={w.id}>
                  <div><h3><Link href={`/app/workflows?open=${w.id}`}>{w.workflow.name}</Link></h3><p>{num(Math.round(q.calls))} calls and {money(q.totalMicros)} a {w.workflow.per}{q.usable !== null && `, ${pct(q.usable)} usable`}. Changed {day(w.updatedAt)}.</p></div>
                  <button type="button" className="icon-button" aria-label={`Delete ${w.workflow.name}`} title="Delete" onClick={async () => { if (confirm(`Delete “${w.workflow.name}”? This can’t be undone.`)) { await store.remove(w.id).catch(() => {}); retry() } }}><Trash2 aria-hidden /></button>
                </li>
              ) })}
            </ul>
          </section>
        )}
        <section className="stack">
          <h2>Start from</h2>
          <ul className="gallery">{TEMPLATES.map((t) => <li key={t.id}><button type="button" onClick={() => open(structuredClone(t.workflow))}><Thumbnail workflow={t.workflow} quote={price(t.workflow)} /><strong>{t.workflow.name}{locked(t.workflow) && " · Pro"}</strong><span>{t.about}</span></button></li>)}</ul>
        </section>
      </div>
    </>
  )
}

/** The same editor, starting from what a benchmark measured. */
export function EvaluationWorkflow({ evaluation: { id, spec }, run }: { evaluation: Evaluation; run: Run | null }) {
  const { connection } = useWorkspace(), store = library(connection.kind === 'studio'), query = useSearchParams()
  const benchmark = run?.status === 'done' ? run.benchmark : null, key = run ? `run-${run.id.replace(/^run-/, '')}` : ''
  const { data, error } = useLoad(`run-workflow/${key}`, (_, signal) => store.list(signal))
  if (!run || !benchmark?.inputs || benchmark.providers.length < 2) return (
    <div className="document"><div className="empty"><h2>No measurements to work from yet</h2><p>Finish a benchmark, and its results become a workflow you can rewire and price.</p><div className="button-row"><Link className="button primary" href={`/app/evaluations/${id}/setup`}>Review and run</Link><Link className="button" href="/app/workflows">Try a template</Link></div></div></div>
  )
  if (!data && !error) return <Loading what="the workflow" />
  const evidence: Evidence = {
    runId: run.id, inputs: spec.monthlyInputs, sample: benchmark.inputs, provenance: benchmark.provenance,
    providers: benchmark.providers.map((m) => { const p = spec.providers.find((x) => x.id === m.providerId); return { id: m.providerId, name: p?.name ?? m.providerId, passed: m.coverage.count, usable: m.usable.count, calls: m.calls, spendMicros: Math.round(m.spend * 1e6), capacity: p?.capacity } }),
    recovery: benchmark.recovery.map((r) => ({ first: r.first, then: r.then, usable: r.usable.count, calls: r.calls, spendMicros: r.spendMicros })),
  }
  const { goal } = spec, short = (r: { usable: number }) => Number(r.usable < goal.minUsable - 1e-9)
  const best = routes(evidence, goal.allowed, goal.maxCalls).sort((a, b) => short(a) - short(b) || a.monthlyUSD - b.monthlyUSD || b.usable - a.usable)[0]
  const seed = { ...fromBenchmark(evidence, best.primary, best.fallback), name: `${spec.name} route`.slice(0, 80) }, saved = data?.find((w) => w.id === key)
  const first = query.get('primary'), then = query.get('fallback') || null, asked = first && evidence.providers.some((p) => p.id === first) && (!then || evidence.recovery.some((r) => r.first === first && r.then === then)) ? fromBenchmark(evidence, first, then) : undefined
  return <Editor key={key} id={key} inside start={saved ?? { workflow: seed, positions: {}, locked: prefersLocked() }} onSave={(doc) => store.save({ id: key, ...doc })} stored={!!saved} suggested={asked && { ...asked, name: (saved?.workflow ?? seed).name }} />
}

// ---------------------------------------------------------------- Editing one

/** Edits with the same tag, such as typing in one field, undo together. */
type Move = { type: 'edit'; workflow: Workflow; positions?: Positions; locked?: boolean; tag?: string } | { type: 'layout'; positions: Positions; locked: boolean } | { type: 'undo' } | { type: 'redo' }
interface History { past: Doc[]; now: Doc; future: Doc[]; tag?: string }
function step(h: History, m: Move): History {
  if (m.type === 'edit') return { past: m.tag && m.tag === h.tag ? h.past : [...h.past, h.now].slice(-60), now: { workflow: m.workflow, positions: m.positions ?? h.now.positions, locked: m.locked ?? h.now.locked }, future: [], tag: m.tag }
  if (m.type === 'layout') return { ...h, now: { ...h.now, positions: m.positions, locked: m.locked } }
  // Undoing a change brings back what was there. It doesn't move what still is.
  const back = (doc: Doc): Doc => ({ ...doc, locked: h.now.locked, positions: h.now.locked ? { ...doc.positions, ...h.now.positions } : {} })
  if (m.type === 'undo') return h.past.length ? { past: h.past.slice(0, -1), now: back(h.past.at(-1)!), future: [h.now, ...h.future] } : h
  return h.future.length ? { past: [...h.past, h.now], now: back(h.future[0]), future: h.future.slice(1) } : h
}
/** Every card's place, with room made for the ones that are new. */
const placed = (w: Workflow, positions: Positions) => { const { nodes, edges } = toGraph(w, price(w)); return settle(nodes, edges, positions) }
type Idea = Pick<Edit, 'id' | 'title' | 'workflow' | 'changes'>

function Editor({ id, start, onSave, stored, before, inside = false, fresh = false, suggested }: { id: string; start: Start; onSave: (doc: Doc) => Promise<unknown>; /** Whether it is in the list of saved ones yet. */ stored: boolean; before?: ReactNode; inside?: boolean; fresh?: boolean; suggested?: Workflow }) {
  const [history, move] = useReducer(step, start, ({ workflow, positions, locked = Object.keys(positions).length > 0 }): History => ({ past: [], now: { workflow, locked, positions: locked ? placed(workflow, positions) : {} }, future: [] }))
  const { workflow, positions, locked } = history.now, agent = useAgent(), { connection, changed, changes: stamp, info: { subscription } } = useWorkspace()
  const plan = subscription?.plans[subscription.tier], issue = planProblem(workflow, plan)
  const [blocked, setBlocked] = useState<string>()
  const serviceCount = workflow.components.filter(c => c.type === 'source').length
  const chain = useMemo(() => fallbackChain(workflow), [workflow])
  useEffect(() => setBlocked(undefined), [subscription?.tier])
  const [adding, setAdding] = useState(!start.workflow.components.some((c) => c.type === 'source')), [picked, pick] = useState<Picked>(), [idea, setIdea] = useState<Idea | undefined>(() => { const list = suggested ? changes(start.workflow, suggested) : []; return suggested && list.length ? { id: 'agent', title: 'What the agent suggests', workflow: suggested, changes: list } : undefined })
  const [saved, setSaved] = useState<'saved' | 'saving' | 'unsaved' | string>(stored ? 'saved' : 'unsaved')
  useActivity(saved === 'saving' && !issue ? 'Saving the workflow' : undefined)
  const quote = useMemo(() => price(workflow), [workflow]), ideas = useMemo(() => improve(workflow).slice(0, 3), [workflow]), first = useMemo(() => price(start.workflow), [start.workflow])

  const t = useTests(id, workflow), [testing, setTesting] = useState(false), [item, setItem] = useState<string>()
  // One that was still going when the page was left is worth coming back to.
  useEffect(() => { if (t.running) setTesting(true) }, [t.running])

  // Saved a moment after the last change. A new one is saved straight away, so its link works.
  const save = useRef(onSave), opened = useRef(history.now), waiting = useRef<Doc>(undefined), line = useRef<Promise<unknown>>(Promise.resolve())
  save.current = onSave
  /** One after the other, so an older version never lands on top of a newer one. */
  const keep = useCallback((doc: Doc | undefined) => {
    if (!doc) return
    waiting.current = undefined
    setSaved('saving')
    line.current = line.current.then(() => save.current(doc)).then(() => { if (!waiting.current) setSaved('saved'); changed() }, (e) => setSaved(messageOf(e)))
  }, [changed])
  useEffect(() => {
    // Looking at one isn’t changing it.
    if (issue || (!fresh && history.now === opened.current)) return
    setSaved('saving')
    waiting.current = history.now
    const timer = setTimeout(() => keep(history.now), 500)
    return () => clearTimeout(timer)
  }, [history.now, keep, fresh, issue])
  // Leaving within that moment keeps the change too.
  useEffect(() => {
    const leave = () => keep(waiting.current)
    addEventListener('pagehide', leave)
    return () => { removeEventListener('pagehide', leave); leave() }
  }, [keep])

  // Whatever has been benchmarked on this workflow's inputs flows into its sources as soon as it is known.
  const more = useAdditions(workflow.evidence?.runId), benchmark = more.data?.benchmark, { data: live } = useLoad(`providers/${stamp}`, (b, signal) => b.listProviders(signal))
  useEffect(() => {
    if (!benchmark || !workflow.evidence) return
    const next = withBenchmark(workflow, workflow.evidence.runId, benchmark)
    if (JSON.stringify(next) !== JSON.stringify(workflow)) move({ type: 'edit', workflow: next, tag: 'benchmark' })
  }, [benchmark, workflow]) // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (next: Workflow, tag?: string, hold?: Positions) => {
    const why = planProblem(next, plan)
    const removing = next.components.length < workflow.components.length || next.connections.length < workflow.connections.length
    if (why && !(issue && removing)) { setBlocked(why); return false }
    setBlocked(undefined)
    setIdea(undefined); setItem(undefined); move({ type: 'edit', workflow: next, positions: hold || locked ? placed(next, hold ?? positions) : {}, locked: !!hold || locked, tag }); return true
  }
  const remove = (what: Picked) => {
    pick(undefined)
    if ('edge' in what) edit({ ...workflow, connections: workflow.connections.filter((c) => wireId(c) !== what.edge) })
    else edit({ ...workflow, components: workflow.components.filter((c) => c.id !== what.node), connections: workflow.connections.filter((c) => c.from !== what.node && c.to !== what.node) })
  }
  const add = (part: Component, at?: Point, places?: Positions) => {
    const id = freeId(workflow, part.id), next = { ...workflow, components: [...workflow.components, { ...part, id }] }, inputs = workflow.components.filter((c) => c.type === 'input'), outputs = workflow.components.filter((c) => c.type === 'output' && !workflow.connections.some((x) => x.to === c.id))
    // The first source has only one sensible place, so it goes there.
    if (part.type === 'source' && inputs.length === 1 && !workflow.components.some((c) => c.type === 'source')) next.connections = [...next.connections, { from: inputs[0].id, port: 'items', to: id }, ...(outputs.length === 1 ? [{ from: id, port: 'data' as const, to: outputs[0].id }] : [])]
    // Dropping something in a spot means that spot, so the rest stays put as well.
    if (edit(next, undefined, at && { ...places, [id]: at })) pick({ node: id })
  }
  const change = (part: Component) => edit({ ...workflow, components: workflow.components.map((c) => (c.id === part.id ? part : c)) }, part.id)

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest?.('input, textarea')) return
      e.preventDefault()
      setIdea(undefined)
      move({ type: e.shiftKey ? 'redo' : 'undo' })
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  useSubject({ key: id, about: workflow.name, ideas: ['Make it cheaper', 'Add a cache in front', 'Have a person check what fails', 'What does it cost now?', 'Show the nodes and connections'], workflow,
    selected: picked && ('node' in picked ? picked.node : picked.edge),
    onEdit: (e) => { pick(undefined); setIdea(e) },
    onAddSource: (source) => {
      const provider = live?.find(p => p.id === source.id)
      add(provider ? fromProvider(provider) : { ...fromCatalog(source), unitMicros: Math.round((source.usdPerCall ?? 0) * 1e6) })
    },
    onApply: (reply) => {
      const patch = reply.edits?.[0]
      if (idea || issue || reply.tool !== 'edit_graph' || !patch || !edit(patch.workflow)) return false
      pick(undefined)
      return true
    },
  })

  const shown = idea?.workflow ?? workflow, shownQuote = useMemo(() => (idea ? price(idea.workflow) : quote), [idea, quote]), trace = testing && !idea && !t.stale ? t.tried?.trace : undefined
  const view = useMemo(() => toGraph(shown, shownQuote, idea?.changes, idea && workflow, trace), [shown, shownQuote, idea, workflow, trace]), places = useMemo(() => (locked ? settle(view.nodes, view.edges, positions) : undefined), [locked, view, positions])
  const path = useMemo(() => { const one = item && trace?.items.find((i) => i.id === item); return one ? { wires: one.path, cards: shown.connections.filter((c) => one.path.includes(wireId(c))).flatMap((c) => [c.from, c.to]) } : undefined }, [item, trace, shown])
  const part = picked && 'node' in picked ? workflow.components.find((c) => c.id === picked.node) : undefined, wire = picked && 'edge' in picked ? workflow.connections.find((c) => wireId(c) === picked.edge) : undefined
  const exportFile = () => download(fileName(workflow.name, 'workflow.json'), `${JSON.stringify({ ...workflow, ...(places && { positions: places }), estimate: quote }, null, 2)}\n`, 'application/json')
  const files = useAction('Preparing the download'), pipeline = (as: As) => () => files.act(() => downloadPipeline(as, workflow, id, live))
  const tools = (
    <>
      <span className="hint" role="status">{files.error ?? (issue ? 'View only' : { saved: 'Saved', saving: 'Saving', unsaved: 'Not saved' }[saved] ?? saved)}</span>
      <button type="button" className="button small" disabled={!!issue || saved === 'saved' || saved === 'saving'} onClick={() => keep(history.now)}>Save</button>
      <button type="button" className="icon-button" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!history.past.length} onClick={() => { setIdea(undefined); move({ type: 'undo' }) }}><Undo2 aria-hidden /></button>
      <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!history.future.length} onClick={() => { setIdea(undefined); move({ type: 'redo' }) }}><Redo2 aria-hidden /></button>
      <DownloadMenu busy={files.busy} choices={[
        { label: 'Workflow (PDF)', about: 'The drawing, the parts and the estimate', run: () => files.act(() => downloadWorkflow(workflow, quote, places)) },
        { label: 'Pipeline schematic (PDF)', about: 'Everything Codex, Cursor or Claude Code needs to build it', run: pipeline('pdf') },
        { label: 'Pipeline schematic (JSON)', about: 'The same, in a form programs read', run: pipeline('json') },
        { label: 'Workflow (JSON)', about: 'The workflow as Evolvio stores it', run: exportFile },
      ]} />
      <button type="button" className="button small" disabled={!!issue && !t.running} aria-pressed={testing} onClick={() => { pick(undefined); setItem(undefined); setTesting(!testing) }}><Play aria-hidden />Test</button>
    </>
  )
  return (
    <>
      {!inside && <Bar title={workflow.name} before={before}>{tools}</Bar>}
      <div className={inside ? 'flow inside' : 'flow'}>
        <div className="flow-main">
          <Graph
            label={`${workflow.name}. ${quote.outputs.length} of ${workflow.components.filter((c) => c.type === 'output').length} outputs connected.`} nodes={view.nodes} edges={view.edges} positions={places} wheel inset={adding ? 250 : 0} locked={locked} path={path}
            onMove={(id, to) => move({ type: 'layout', locked: true, positions: { ...positions, [id]: to } })} onTidy={() => move({ type: 'layout', locked, positions: placed(workflow, {}) })}
            onLock={(on, now) => { try { localStorage.setItem(LOCKED, on ? '1' : '0') } catch { /* It just won't be remembered. */ } move({ type: 'layout', locked: on, positions: on ? now : {} }) }}
            picked={picked} onPick={pick} onRemove={idea ? undefined : remove}
            refuse={(from, to) => refuse(workflow, { from: from.node, port: from.port as Port, to: to.node })}
            onConnect={idea ? undefined : (from, to) => edit({ ...workflow, connections: [...workflow.connections, { from: from.node, port: from.port as Port, to: to.node }] })}
            onAdd={(what, at, now) => { try { add(JSON.parse(what) as Component, at, now) } catch { /* Not one of ours. */ } }}
          />
          <div className="flow-corner">
            <Palette full={!!plan && workflow.components.length >= plan.components} sourcesFull={!!plan && serviceCount >= plan.providers} onAdd={add} open={adding} setOpen={setAdding} live={live} matching={live?.find((p) => workflow.components.some((c) => c.type === 'source' && trusted(c) && c.provider === p.id))?.workload} />
            {inside && <div className="flow-tools">{tools}</div>}
          </div>
          {idea && (
            <div className="preview-bar" role="region" aria-label="Suggested change">
              <p>{idea.title}</p>
              <div className="button-row"><button type="button" className="button small primary" onClick={() => { edit({ ...idea.workflow, name: workflow.name }); pick(undefined) }}>Use it</button><button type="button" className="button small" onClick={() => setIdea(undefined)}>Keep mine</button></div>
            </div>
          )}
        </div>
        <aside className="inspector" aria-label="Details">
          {plan && <section className="plan-limit">
            <button type="button" onClick={showPlans}>{plan.name} · {serviceCount}/{plan.providers} services · {workflow.components.length}/{plan.components} components</button>
            {(issue || blocked) && <p role="alert">{issue || blocked} {issue && 'Download this workflow, remove extra components or switch plans to save.'}</p>}
          </section>}
          {part ? <PartPanel key={part.id} part={part} workflow={workflow} quote={quote} onChange={change} onRemove={remove} onClose={() => pick(undefined)}
              provider={part.type === 'source' ? live?.find((p) => p.id === part.provider) : undefined} more={more}
              onStarted={(run) => { more.follow(run); if (!workflow.evidence) edit({ ...workflow, evidence: { runId: run.id, sample: Math.max(1, run.progress.callsTotal), provenance: connection.kind === 'studio' ? 'measured' : 'sample', recovery: [] } }) }} />
            : wire ? <WirePanel wire={wire} workflow={workflow} items={quote.wires[wireId(wire)] ?? 0} onRemove={() => remove({ edge: wireId(wire) })} onClose={() => pick(undefined)} />
            : testing && (!issue || t.running) ? <TestPanel workflow={workflow} tests={t} live={live} cases={workflow.evidence ? more.data?.cases : undefined} item={item} setItem={setItem} onClose={() => { setTesting(false); setItem(undefined) }} />
            : (
              <>
                <section aria-label="Estimate" aria-live="polite">
                  <p className="total"><strong>{money(shownQuote.totalMicros)}</strong><span>a {workflow.per}</span></p>
                  {shownQuote.totalMicros !== first.totalMicros && <p className="hint">{money(Math.abs(shownQuote.totalMicros - first.totalMicros))} {shownQuote.totalMicros < first.totalMicros ? 'less' : 'more'} than when you opened it</p>}
                  <dl className="figures">
                    <div><dt>{workflow.equity ? 'Calls if connected' : 'Calls expected'}</dt><dd>{about(shownQuote.calls)}</dd></div><div><dt>Calls at worst</dt><dd>{num(shownQuote.callLimit)}</dd></div>
                    {shownQuote.workMicros > 0 && <div><dt>Transforms</dt><dd>{money(shownQuote.workMicros)}</dd></div>}
                    {shownQuote.usable !== null && <div><dt>{workflow.equity ? 'Usable series, estimated' : shownQuote.outputs.length > 1 ? 'Usable, lowest output' : 'Usable'}</dt><dd>{pct(shownQuote.usable)}</dd></div>}
                  </dl>
                </section>
                {!idea && live && <EquitySettings workflow={workflow} live={live} edit={edit} />}
                {chain && !idea && !issue && <section>
                  <button className="button small" type="button" onClick={() => setIdea({ id: 'chain', title: 'Try each service until one passes', workflow: chain, changes: changes(workflow, chain) })}>Chain all {serviceCount} services</button>
                  <p className="hint">Preview a fallback route in service order. Each failure goes to the next service.</p>
                </section>}
                {shownQuote.longestChain > 2 && <section><p className="hint">This route can try up to {shownQuote.longestChain} services in sequence. Third and later attempts use overall pass rates. Rehearse with recorded inputs to check how failures overlap.</p></section>}
                {subscription && !issue && <Scenarios workflow={shown} pro={subscription.tier === 'pro'} />}
                {shownQuote.issues.length > 0 && <section aria-label="Needs attention"><h2>Needs attention</h2><ul className="issues">{shownQuote.issues.map((i) => <li key={i.at + i.text}><button type="button" onClick={() => i.at && pick({ node: i.at })}><TriangleAlert aria-hidden />{i.text}</button></li>)}</ul></section>}
                {ideas.length > 0 && (
                  <section aria-label="Ideas">
                    <h2>Other ways to connect these</h2>
                    <ul className="ideas">{ideas.map((p) => <li key={p.id}><button type="button" aria-pressed={idea?.id === p.id} onClick={() => setIdea(idea?.id === p.id ? undefined : p)}><strong>{p.title}</strong><span>{num(Math.round(p.calls))} calls, {money(p.totalMicros)}{p.usable !== null && `, ${pct(p.usable)} usable`}</span></button></li>)}</ul>
                    {agent && connection.kind === 'studio' && !agent.open && <button type="button" className="button small" onClick={() => agent.setOpen(true)}><Sparkles aria-hidden />Ask the agent</button>}
                  </section>
                )}
                <section aria-label="About this workflow">
                  <label className="form-field">Name<input value={workflow.name} maxLength={80} onChange={(e) => e.target.value && edit({ ...workflow, name: e.target.value }, 'name')} /></label>
                  {workflow.note && <p className="hint">{workflow.note}</p>}
                </section>
              </>
            )}
        </aside>
      </div>
    </>
  )
}

const BLOCKS: [string, Kind[]][] = [['Start and finish', ['input', 'output', 'note']], ['Decide what to ask', ['filter', 'cache', 'limit', 'split']], ['Handle the answers', ['check', 'vote', 'merge', 'transform', 'review']]]
const fromProvider = (p: Provider): Component => ({ id: p.id, name: p.name.slice(0, 80), type: 'source', provider: p.id, gives: FORMATS[p.workload ?? ''] ?? [], perItem: 1, unitMicros: Math.round(p.pricePerCall * 1e6), passRate: 0.95, capacity: p.capacity || null })
const fromCatalog = (e: Pick<CatalogEntry, 'id' | 'name' | 'workload'>): Extract<Component, { type: 'source' }> => ({ id: e.id, name: e.name.slice(0, 80), type: 'source', provider: e.id, gives: FORMATS[e.workload] ?? [], perItem: 1, unitMicros: 0, passRate: 0.95 })

/** Everything that can go on the canvas. Drag it there, or press it. */
function Palette({ onAdd, open, setOpen, live = [], matching, full, sourcesFull }: { full: boolean; sourcesFull: boolean; onAdd: (part: Component) => void; open: boolean; setOpen: (open: boolean) => void; live?: Provider[]; /** The kind of data already benchmarked here, which goes first. */ matching?: string }) {
  const { info } = useWorkspace(), [connecting, setConnecting] = useState(false), [text, setText] = useState(''), [catalog, setCatalog] = useState<CatalogEntry[]>()
  useEffect(() => { const stop = new AbortController(); listCatalog(stop.signal).then((c) => setCatalog(c.providers), () => stop.signal.aborted || setCatalog([])); return () => stop.abort() }, [])
  const has = (...words: string[]) => words.join(' ').toLowerCase().includes(text.trim().toLowerCase())
  const row = (part: Component, note: string) => {
    const pro = info.subscription?.plans[info.subscription.tier].restricted.includes(part.type)
    const reason = pro ? 'Pro' : full ? 'Component limit' : sourcesFull && part.type === 'source' ? 'Service limit' : ''
    return (
    <li key={part.id}><button type="button" disabled={!!reason} draggable={!reason} onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(part)); e.dataTransfer.effectAllowed = 'copy' }} onClick={() => onAdd(part)} title={reason || `Add ${part.name}`}>{ICONS[part.type]}<span>{part.name}</span><small>{reason || note}</small></button></li>
    )
  }
  const blocks = BLOCKS.map(([title, kinds]) => [title, kinds.map((k) => blankPart(k, k)).filter((p) => has(p.name, KIND[p.type].name, KIND[p.type].about))] as const).filter(([, parts]) => parts.length), kind = (id?: string) => (id ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
  const ready = live.filter((p) => has(p.name, kind(p.workload))).sort((a, b) => Number(b.workload === matching) - Number(a.workload === matching) || Number(!!b.own) - Number(!!a.own)), sources = (catalog ?? []).filter((e) => !live.some((p) => p.id === e.id) && has(e.name, kind(e.workload)))
  const own: Component = { id: 'source', name: 'Your own service', type: 'source', provider: '', gives: [], perItem: 1, unitMicros: 0, passRate: 0.95 }
  if (!open) return <button type="button" className="button" onClick={() => setOpen(true)}><Plus aria-hidden />Add component</button>
  return (
    <div className="palette" role="group" aria-label="Components" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
      <header><input type="search" aria-label="Find a component" placeholder="Find a component" value={text} onChange={(e) => setText(e.target.value)} /><button type="button" className="icon-button" aria-label="Close components" onClick={() => setOpen(false)}><X aria-hidden /></button></header>
      <div>
        {blocks.map(([title, parts]) => <div key={title}><h2>{title}</h2><ul>{parts.map((p) => row(p, KIND[p.type].about))}</ul></div>)}
        {(ready.length > 0 || info.ownApis) && <><h2>Services you can benchmark</h2><ul>{ready.map((p) => row(fromProvider(p), kind(p.workload) || `${money(p.pricePerCall * 1e6)} a call`))}{info.ownApis && has('connect a new api') && <li><button type="button" disabled={full || sourcesFull} onClick={() => setConnecting(true)}><Link2 aria-hidden /><span>Connect a new API</span><small>Any https address</small></button></li>}</ul></>}
        <h2>Estimates only</h2>
        <ul>{has('your own service') && row(own, 'Set its price and pass rate')}{sources.map((e) => row(fromCatalog(e), kind(e.workload)))}</ul>
        {connecting && <NewApi onAdded={(p) => onAdd(fromProvider(p))} onClose={() => setConnecting(false)} />}
        {!blocks.length && !sources.length && !ready.length && <p className="hint">Nothing matches.</p>}
      </div>
    </div>
  )
}

function NumberField({ name, value, min, max, step = 'any', unit, onChange }: { name: string; value: number; min: number; max: number; step?: number | 'any'; unit?: string; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText((old) => (Number(old) === value ? old : String(value))), [value])
  const input = <input type="number" min={min} max={max} step={step} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value !== '' && e.currentTarget.validity.valid) onChange(e.currentTarget.valueAsNumber) }} onBlur={() => setText(String(value))} />
  return <label className="form-field">{name}{unit ? <span className="unit">{input}<span>{unit}</span></span> : input}</label>
}
const round = (n: number, digits = 6) => Number(n.toFixed(digits))

/** How many ordinary inputs a service gets when it is the first one here to be benchmarked. */
const FIRST = { studio: 40, other: 200 }
function PartPanel({ part, workflow, quote, onChange, onRemove, onClose, provider, more, onStarted }: {
  part: Component; workflow: Workflow; quote: ReturnType<typeof price>; onChange: (p: Component) => void; onRemove: (p: Picked) => void; onClose: () => void
  /** Set when this source is something that can really be called. */
  provider?: Provider; more: { data?: Added; running: Run | null; ended: Run | null }; onStarted: (run: Run) => void
}) {
  const { connection } = useWorkspace(), metrics = more.data?.benchmark?.providers.find((m) => part.type === 'source' && m.providerId === part.provider), every = metrics ? Object.values(more.data!.benchmark!.providers[0].outcomes).reduce((a, b) => a + b, 0) : 0
  const inputs = more.data?.benchmark ? more.data.benchmark.inputs + more.data.benchmark.setAside : every || (connection.kind === 'studio' ? FIRST.studio : FIRST.other), sure = part.type === 'source' && trusted(part)
  const wires = workflow.connections.filter((c) => c.from === part.id || c.to === part.id), name = (id: string) => workflow.components.find((c) => c.id === id)?.name ?? id
  const issues = quote.issues.filter((i) => i.at === part.id), use = quote.parts[part.id]
  const list = (label: string, value: string[], set: (v: string[]) => void) => <label className="form-field">{label}<input key={value.join()} defaultValue={value.join(', ')} placeholder="Anything" onBlur={(e) => { const next = e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8); if (next.join() !== value.join()) set(next) }} /></label>
  return (
    <>
      <section>
        <div className="inspector-head">{ICONS[part.type]}<h2>{KIND[part.type].name}</h2><button type="button" className="icon-button" aria-label="Close details" onClick={onClose}><X aria-hidden /></button></div>
        {part.type === 'note' ? <label className="form-field">Text<textarea rows={5} maxLength={400} value={part.name} onChange={(e) => e.target.value && onChange({ ...part, name: e.target.value })} /></label>
          : <label className="form-field">Name<input value={part.name} maxLength={80} onChange={(e) => e.target.value && onChange({ ...part, name: e.target.value })} /></label>}
        {part.type === 'input' && workflow.equity && <p>{workflow.equity.symbols.join(', ')} · {workflow.equity.interval} bars. Close this panel to edit the equity settings.</p>}
        {part.type === 'input' && !workflow.equity && <NumberField name={`Items a ${workflow.per}`} value={part.items} min={1} max={10_000_000} step={1} onChange={(items) => onChange({ ...part, items })} />}
        {part.type === 'source' && (
          <>
            {(provider || metrics) && !more.data?.fixed && (
              <ApiEvidence provider={provider ?? { id: part.provider, name: part.name, pricePerCall: part.unitMicros / 1e6, credential: 'not_needed' } as Provider} inputs={inputs} usable={metrics?.usable} running={more.running} ended={more.ended} runId={more.data?.benchmark ? workflow.evidence?.runId : undefined}
                estimate={sure ? undefined : metrics || part.ignored || workflow.evidence ? part.passRate : undefined} onStarted={onStarted} simulated={workflow.evidence?.provenance === 'sample' && !!provider?.workload}
                onEstimate={(passRate) => onChange(passRate === undefined ? { ...part, ignored: undefined } : { ...part, passRate, usableRate: undefined, ignored: metrics ? true : undefined })} />
            )}
            {!sure && <NumberField name="Price for 1,000 requests" unit="USD" value={round(part.unitMicros / 1000)} min={0} max={10_000_000} onChange={(n) => onChange({ ...part, unitMicros: round(n * 1000) })} />}
            {!sure && <NumberField name="Requests for one item" value={round(part.perItem, 4)} min={0} max={100_000} onChange={(perItem) => onChange({ ...part, perItem })} />}
            {!sure && <NumberField name="Answers that pass" unit="%" value={round(part.passRate * 100, 2)} min={0} max={100} onChange={(n) => onChange({ ...part, passRate: n / 100, usableRate: undefined })} />}
            <p className="hint">{sure ? `Measured on ${num(workflow.evidence?.sample ?? 0)} inputs. Ignore the benchmark to use your own numbers.` : part.ignored ? 'Your own numbers. The benchmark is still there if you want it back.' : provider ? 'An estimate, until it is benchmarked.' : 'An estimate. This service can’t be benchmarked from here.'}</p>
            {!sure && list('Gives', part.gives, (gives) => onChange({ ...part, gives }))}
          </>
        )}
        {part.type === 'check' && <label className="form-field">An answer passes when<textarea rows={3} maxLength={200} value={part.rule} onChange={(e) => onChange({ ...part, rule: e.target.value })} /></label>}
        {part.type === 'transform' && <>{list('Takes', part.takes, (takes) => onChange({ ...part, takes }))}{list('Gives', part.gives, (gives) => onChange({ ...part, gives }))}<NumberField name="Cost for 1,000 items" unit="USD" value={round(part.unitMicros / 1000)} min={0} max={10_000} onChange={(n) => onChange({ ...part, unitMicros: Math.round(n * 1000) })} /></>}
        {part.type === 'cache' && <><Share name="Already known" value={part.hitRate} onChange={(hitRate) => onChange({ ...part, hitRate })} /><p className="hint">How often the same item comes back. A test counts real repeats.</p></>}
        {part.type === 'split' && <><Share name="First share" value={part.share} onChange={(share) => onChange({ ...part, share })} /><p className="hint">The rest goes the other way. The same item always goes the same way.</p></>}
        {part.type === 'limit' && <><NumberField name={`Items a ${workflow.per}, at most`} value={part.max} min={1} max={10_000_000} step={1} onChange={(max) => onChange({ ...part, max })} /><p className="hint">Anything over it leaves by “Over”. Leave that unconnected to stop there.</p></>}
        {part.type === 'vote' && <><Share name="How often they agree" value={part.agreeRate} onChange={(agreeRate) => onChange({ ...part, agreeRate })} /><p className="hint">Connect two or more sources. Numbers within 1% count as the same.</p></>}
        {part.type === 'merge' && <p className="hint">Waits for every source, then puts their fields side by side.</p>}
        {part.type === 'review' && <><NumberField name="Cost for one item" unit="USD" value={round(part.unitMicros / 1e6, 4)} min={0} max={10_000} onChange={(n) => onChange({ ...part, unitMicros: Math.round(n * 1e6) })} /><Share name="They can answer" value={part.passRate} onChange={(passRate) => onChange({ ...part, passRate })} /><p className="hint">A test only marks which items would reach them.</p></>}
        {part.type === 'filter' && <FilterFields part={part} onChange={onChange} />}
        {part.type === 'output' && list('Needs', part.takes, (takes) => onChange({ ...part, takes }))}
      </section>
      {use?.on && part.type !== 'input' && part.type !== 'note' && <section><h2>Each {workflow.per}</h2><dl className="figures"><div><dt>Items</dt><dd>{about(use.items)}</dd></div>{part.type === 'source' && <div><dt>Calls</dt><dd>{about(use.calls)}</dd></div>}{use.micros > 0 && <div><dt>Cost</dt><dd>{money(use.micros)}</dd></div>}</dl></section>}
      {issues.length > 0 && <section><ul className="issues">{issues.map((i) => <li key={i.text}><button type="button"><TriangleAlert aria-hidden />{i.text}</button></li>)}</ul></section>}
      <section>
        {part.type !== 'note' && <h2>Connections</h2>}
        {part.type === 'note' ? null : wires.length ? <ul className="ends">{wires.map((c) => <li key={wireId(c)}>{c.to === part.id ? `From ${name(c.from)}` : `To ${name(c.to)}`}{WHEN[c.port] && `, ${WHEN[c.port]}`}<button type="button" className="icon-button" aria-label={`Disconnect ${name(c.to === part.id ? c.from : c.to)}`} title="Disconnect" onClick={() => onRemove({ edge: wireId(c) })}><X aria-hidden /></button></li>)}</ul> : <p className="hint">None yet. Drag from the dot on one component to the dot on another.</p>}
        <div><button type="button" className="button small" onClick={() => onRemove({ node: part.id })}><Trash2 aria-hidden />Remove this component</button></div>
      </section>
    </>
  )
}

const Share = ({ name, value, onChange }: { name: string; value: number; onChange: (value: number) => void }) => <NumberField name={name} unit="%" value={round(value * 100, 2)} min={0} max={100} onChange={(n) => onChange(n / 100)} />
const TESTS = { filled: 'has a value', equal: 'is', contains: 'contains', over: 'is over', under: 'is under' }
type FilterPart = Extract<Component, { type: 'filter' }>
function FilterFields({ part, onChange }: { part: FilterPart; onChange: (p: Component) => void }) {
  const test = part.test ?? { field: '', is: 'filled' as const, value: '' }, set = (next: Partial<typeof test>) => { const t = { ...test, ...next }; onChange({ ...part, test: t.field || t.value ? t : null }) }
  return (
    <>
      <Share name="Items it keeps" value={part.keepRate} onChange={(keepRate) => onChange({ ...part, keepRate })} />
      <label className="form-field">Keep an item when this column<input value={test.field} maxLength={60} placeholder="symbol" onChange={(e) => set({ field: e.target.value })} /></label>
      <div className="form-grid">
        <label className="form-field">Condition<select value={test.is} onChange={(e) => set({ is: e.target.value as typeof test.is })}>{Object.entries(TESTS).map(([k, words]) => <option key={k} value={k}>{words}</option>)}</select></label>
        {test.is !== 'filled' && <label className="form-field">Value<input value={test.value} maxLength={120} onChange={(e) => set({ value: e.target.value })} /></label>}
      </div>
      <p className="hint">The share sets the price. The condition decides in a test with real items.</p>
    </>
  )
}

const WHEN: Partial<Record<Port, string>> = { pass: 'when it passes', fail: 'when it fails', hit: 'when it’s known', miss: 'when it’s new', a: 'the first share', b: 'the rest', over: 'what is over' }
const CARRIES: Record<Port, string> = {
  items: 'Every item, to be looked up.', data: 'Every answer, checked or not.', pass: 'Only answers that passed.', fail: 'Only items whose answer failed, so whatever comes next is asked for nothing else.',
  hit: 'Answers it already had, so nobody is asked.', miss: 'Items it hasn’t seen before.', a: 'The first share of the items.', b: 'The rest of the items.', over: 'Items past the limit.',
}
function WirePanel({ wire, workflow, items, onRemove, onClose }: { wire: Connection; workflow: Workflow; items: number; onRemove: () => void; onClose: () => void }) {
  const name = (id: string) => workflow.components.find((c) => c.id === id)?.name ?? id
  return (
    <section>
      <div className="inspector-head"><h2>Connection</h2><button type="button" className="icon-button" aria-label="Close details" onClick={onClose}><X aria-hidden /></button></div>
      <dl className="figures"><div><dt>From</dt><dd>{name(wire.from)}</dd></div><div><dt>To</dt><dd>{name(wire.to)}</dd></div><div><dt>Items a {workflow.per}</dt><dd>{about(items)}</dd></div></dl>
      <p className="quiet">{CARRIES[wire.port]}</p>
      <div><button type="button" className="button small" onClick={onRemove}><Trash2 aria-hidden />Remove this connection</button></div>
    </section>
  )
}
