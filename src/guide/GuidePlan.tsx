'use client'
import { Check, Download, Flag, MessageCircle } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { isActive, type Evaluation, type Optimization, type Policy, type Run, type SegmentPlan, type Spec } from '../backend/contract.ts'
import { download, fileName } from '../exports.ts'
import { and, num, share } from '../format.ts'
import type { GraphEdge, GraphNode } from '../graph/arrange.ts'
import { Graph } from '../graph/Graph.tsx'
import { handoff } from '../handoff.ts'
import { Progress as Activity } from '../ui/Progress.tsx'
import { Cells, Failure, LETTERS, Loading } from '../ui/bits.tsx'
import { slotsOf } from '../ui/slots.ts'
import { appendStep, askAgent, type Step, type Reply } from '../workspace/agent.ts'
import { Actions, Composer, ConversationMemory, Steps } from '../workspace/AgentDock.tsx'
import { CopyButton } from '../workspace/AgentsScreen.tsx'
import { PipelineButtons, ReportButton } from '../workspace/EvidenceStep.tsx'
import { messageOf, useAction, useEvaluation, useLoad, useWorkspace, type Followed } from '../workspace/hooks.ts'
import { MissingKeys } from '../workspace/SourceGraph.tsx'
import type { Backend } from '../backend/contract.ts'
import { Rail, Stop } from './Rail.tsx'
import { advice, cost, figures, grouping, hundred, mine, nameIn, outOf, sameEverywhere, STANDING, verb, wait } from './words.ts'
import './guide.css'

const finishing = new Map<string, Promise<unknown>>()
/** Freezes the answer and tests it on what was kept back. Neither step calls a service. Asking twice does it once. */
function finish(backend: Backend, run: Run, spec: Spec, policyId?: string) {
  const key = run.id + (policyId ?? '')
  if (!finishing.has(key)) finishing.set(key, (async () => {
    const id = policyId ?? (await backend.optimize(run.id, { goal: spec.goal, save: true })).policy?.id
    if (id && spec.holdout) await backend.validatePolicy(id)
  })().finally(() => finishing.delete(key)))
  return finishing.get(key)!
}

export function GuidePlan({ id }: { id: string }) {
  const { evaluation, run, error, reload } = useEvaluation(id)
  if (!evaluation) return error ? <div className="guide"><h1>I can’t find that plan</h1><Failure message={error} onRetry={reload}><Link className="button small" href="/app/guide">Make a new one</Link></Failure></div> : <Loading what="your plan" />
  return <Progress key={id} evaluation={evaluation} run={run} reload={reload} trouble={error} />
}

function Progress({ evaluation, run, reload, trouble }: Followed & { trouble?: string }) {
  const { backend, info, changed } = useWorkspace(), { spec, id } = evaluation, name = nameIn(spec), done = run?.status === 'done', newest = evaluation.policies[0]
  const { data: loaded, error, retry } = useLoad(`guide/${run?.id}/${run?.status}/${newest?.id}/${newest?.status}`, async (b, signal): Promise<{ found?: Optimization; policy?: Policy }> => !done ? {} : newest ? { policy: await b.getPolicy(newest.id, signal) } : { found: await b.optimize(run.id, { goal: spec.goal, save: false }, signal) })
  // What was loaded while the test was still running says nothing about its answer.
  const data = loaded?.found || loaded?.policy ? loaded : undefined
  const check = useAction('Checking the route on unseen inputs'), found = data?.found, policy = data?.policy, answer = policy ?? (found?.status === 'route_found' ? { segments: found.segments, measured: found.best.measured } : undefined)
  const complete = () => check.act(async () => { await finish(backend, run!, spec, policy?.id); changed(); reload() })
  const auto = done && mine.has(id) && spec.holdout > 0 && (found?.status === 'route_found' || policy?.status === 'untested')
  useEffect(() => { if (auto) complete() }, [auto, run?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const v = policy?.validation, unsure = done && data && !answer
  const headline = !run ? 'I need your go-ahead' : isActive(run.status) ? `I’m testing ${and(spec.providers.map((p) => p.name))}` : !done ? STANDING[evaluation.result]
    : !data ? 'Working out the answer' : v?.verdict === 'missed' ? 'My answer didn’t hold up' : answer ? (sameEverywhere(answer.segments) ? advice(answer.segments[0].route, name) : `The best choice depends on the ${grouping(spec)}`)
    : found?.status === 'no_route' ? 'None of them is good enough yet' : 'I couldn’t test enough to be sure'
  const state = (n: number) => { const at = !run ? 1 : !done ? 1 : !answer ? 2 : !v && spec.holdout ? 3 : 4; return n < at ? 'done' : n === at ? 'now' : 'later' }
  return (
    <div className="guide">
      <header className="guide-head"><h1>{headline}</h1><div className="button-row">{done && <ReportButton evaluation={evaluation} run={run} />}<Link className="button plain" href={`/app/evaluations/${id}`}>Technical view</Link></div></header>
      {(info.fake || run?.benchmark?.provenance === 'sample') && <p className="callout">This is an example. The services and numbers are made up.</p>}
      {trouble && <Failure message={trouble} onRetry={reload} />}
      {done && !data && !error && <Activity label="Comparing candidate routes" />}
      {error && <Failure message={error} onRetry={retry} />}
      {answer && v?.verdict !== 'missed' && <Answer segments={answer.segments} spec={spec} stats={figures((v ?? answer).measured, spec)} />}
      <Rail label="Your plan">
        <Stop state="done" title={spec.name}><p>{spec.useCase ? `“${spec.useCase}”` : `Compare ${and(spec.providers.map((p) => p.name))} on ${num(spec.inputs)} examples.`} It has to work at least {hundred(spec.goal.minUsable)} times.</p></Stop>
        <Stop state={state(1)} title="Try them out">
          {!run || (!done && !isActive(run.status)) ? <Approve evaluation={evaluation} run={run} reload={reload} /> : isActive(run.status) ? <Testing run={run} spec={spec} reload={reload} />
            : <><p>I asked {and(spec.providers.map((p) => p.name))} about the same {num(spec.inputs)} examples. It cost {cost(run.progress.spend).toLowerCase()}. {spec.holdout ? `I kept ${num(spec.holdout)} back for later. This is how they did on the other ${num(spec.training)}.` : ''}</p><Scores run={run} spec={spec} /></>}
        </Stop>
        <Stop state={state(2)} title="Tell you which to use">
          {answer ? <p>{explain(answer.segments, spec)}</p> : unsure && (found!.status === 'no_route' ? <Lower found={found!} run={run!} spec={spec} onDone={() => { changed(); reload() }} /> : <><p>There were too few examples to be fair to every service, so I won’t guess. A bigger test would settle it.</p><div><Link className="button primary" href="/app/guide">Plan a bigger test</Link></div></>)}
        </Stop>
        <Stop state={state(3)} title="Double-check">
          {answer && (v ? <Verdict policy={policy!} spec={spec} /> : !spec.holdout ? <p>Every example was used to choose, so there are none left to double-check with. Treat this as a good first idea.</p>
            : check.busy ? <p role="status">Checking it against {num(spec.holdout)} examples I kept back.</p>
            : <><p>I kept {num(spec.holdout)} examples back. Trying the answer on those shows whether it was luck. It calls nobody and costs nothing.</p><div><button type="button" className="button primary" onClick={complete}>Double-check it</button></div></>)}
          {check.error && <Failure message={check.error} onRetry={complete} />}
        </Stop>
        <Stop state={answer && (v ? v.verdict === 'holds' : !spec.holdout) ? 'now' : 'later'} title="Put it to work">
          {policy && v?.verdict === 'holds' && <HandOver evaluation={evaluation} run={run!} policy={policy} />}
          {v && v.verdict !== 'holds' && <><p>I wouldn’t build on this yet.</p><div><Link className="button" href="/app/guide">Plan another test</Link></div></>}
        </Stop>
      </Rail>
      {done && <Questions run={run} />}
    </div>
  )
}

function explain(segments: SegmentPlan[], spec: Spec): ReactNode {
  const name = nameIn(spec), total = segments.reduce((n, s) => n + s.inputs, 0), backed = segments.filter((s) => s.route.then), second = backed.reduce((n, s) => n + (s.fallback?.count ?? 0), 0)
  if (!sameEverywhere(segments)) return `No single order was best for everything, so each ${grouping(spec)} gets its own.`
  const { route } = segments[0]
  return route.then ? (second ? `${name(route.first)} couldn’t answer ${num(second)} of ${num(total)}. ${name(route.then)} filled in for those, so you only pay it when you need it.` : `${name(route.first)} answered everything I tried. ${name(route.then)} is there in case it doesn’t.`)
    : `${name(route.first)} was good enough by itself. Asking a second service wouldn’t be worth it.`
}

/** The recommendation as components: who your software asks, and what happens when that fails. */
function Answer({ segments, spec, stats }: { segments: SegmentPlan[]; spec: Spec; stats: [string, string][] }) {
  const slots = slotsOf(spec.providers), one = sameEverywhere(segments)
  const { nodes, edges } = useMemo(() => {
    const { first, then } = segments[0].route, total = segments.reduce((n, s) => n + s.inputs, 0), second = segments.reduce((n, s) => n + (s.fallback?.count ?? 0), 0), card = (id: string) => ({ slot: slots[id].slot, title: slots[id].name, icon: <b>{LETTERS[slots[id].slot]}</b> })
    const nodes: GraphNode[] = [
      { id: 'ask', kind: 'input', title: 'Your software', note: 'Needs an answer', icon: <MessageCircle />, outputs: [{ id: 'out' }] },
      { id: 'first', kind: 'source', ...card(first), note: 'Asked first', inputs: [{ id: 'in' }], outputs: then ? [{ id: 'pass', label: 'Answers', value: `${num(total - second)} of ${num(total)}` }, { id: 'fail', label: 'Can’t answer', value: num(second) }] : [{ id: 'pass' }] },
      ...(then ? [{ id: 'then', kind: 'source', ...card(then), note: 'Only when needed', inputs: [{ id: 'in' }], outputs: [{ id: 'out' }] }] : []),
      { id: 'end', kind: 'output', title: 'An answer you can use', icon: <Flag />, inputs: [{ id: 'in' }] },
    ]
    const wire = (from: string, out: string, to: string, more: Partial<GraphEdge> = {}): GraphEdge => ({ id: `${from}.${out}>${to}`, from, out, to, in: 'in', ...more })
    return { nodes, edges: [wire('ask', 'out', 'first'), wire('first', 'pass', 'end'), ...(then ? [wire('first', 'fail', 'then', { tone: 'retry' }), wire('then', 'out', 'end')] : [])] }
  }, [segments]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="guide-answer" aria-label="The answer">
      {one ? <div className="guide-graph"><Graph label={advice(segments[0].route, nameIn(spec))} nodes={nodes} edges={edges} /></div>
        : <ul className="plans">{segments.map((s) => <li key={s.segmentId}><h3>{spec.segments.find((x) => x.id === s.segmentId)!.label}</h3><p>{advice(s.route, nameIn(spec))}{s.route.then && s.fallback ? `, which was ${outOf(s.fallback)} times` : ''}.</p><Cells parts={[{ slot: slots[s.route.first].slot, share: 1 - (s.fallback ? share(s.fallback) : 0) }, ...(s.route.then && s.fallback ? [{ slot: slots[s.route.then].slot, share: share(s.fallback) }] : [])]} /></li>)}</ul>}
      <dl>{stats.map(([what, value]) => <div key={what}><dt>{what}</dt><dd>{value}</dd></div>)}</dl>
    </section>
  )
}

function Scores({ run, spec }: { run: Run; spec: Spec }) {
  return <ul className="scores">{run.benchmark!.providers.map((m) => <li key={m.providerId}><span>{nameIn(spec)(m.providerId)}</span><i aria-hidden="true"><b style={{ width: `${share(m.usable) * 100}%` }} /></i><span>{verb(spec)} {outOf(m.usable)}</span></li>)}</ul>
}

function Testing({ run, spec, reload }: { run: Run; spec: Spec; reload: () => void }) {
  const { backend, changed } = useWorkspace(), { busy, error, act } = useAction('Cancelling the benchmark'), { callsDone, callsTotal } = run.progress
  const [started] = useState(() => ({ at: Date.now(), done: callsDone })), gone = (Date.now() - started.at) / 1000, pace = (callsDone - started.done) / Math.max(1, gone)
  return (
    <>
      <p role="status">{num(callsDone)} of {num(callsTotal)} requests.{pace > 0 && callsDone - started.done > 5 ? ` Done in ${wait((callsTotal - callsDone) / pace)}.` : ''} You can close this page and come back.</p>
      {run.progress.activity && <p className="hint" role="status">{run.progress.activity}</p>}
      <div className="meter" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={callsTotal} aria-valuenow={callsDone}><b style={{ width: `${(callsDone / Math.max(1, callsTotal)) * 100}%` }} /></div>
      <p className="hint">{spec.providers.map((p) => { const x = run.progress.providers.find((y) => y.providerId === p.id); return `${p.name}: ${num(x?.usable ?? 0)} good answers so far` }).join('. ')}.</p>
      <div><button type="button" className="button" disabled={busy} onClick={() => act(async () => { await backend.cancelRun(run.id); changed(); reload() })}>{busy ? 'Stopping' : 'Stop'}</button></div>
      {error && <Failure message={error} />}
    </>
  )
}

function Approve({ evaluation: { id, spec }, run, reload }: Followed) {
  const { backend, changed, connection } = useWorkspace(), { busy, error, act } = useAction('Starting the benchmark'), { calls, usd } = spec.estimate, locked = spec.providers.filter((p) => p.credential === 'missing')
  return (
    <>
      {run && <p>{run.status === 'failed' ? run.error : 'The last test stopped before it finished, so there is no answer yet.'}</p>}
      <p>I’ll ask {and(spec.providers.map((p) => p.name))} about the same {num(spec.inputs)} examples, {num(calls)} requests in all. <strong>{usd ? `It can cost at most ${cost(usd)}.` : 'It costs nothing at the prices set here.'}</strong></p>
      <MissingKeys services={locked} onAdded={changed}>Your plan is saved. {and(locked.map((p) => p.name))} {locked.length === 1 ? 'asks' : 'ask'} for a key before I can start. You get one with an account on {locked.length === 1 ? 'its' : 'their'} website.</MissingKeys>
      <div><button type="button" className="button primary large" disabled={busy || locked.length > 0} onClick={() => act(async () => { await backend.startRun(id, connection.kind === 'studio' ? usd : Math.ceil(usd) || 1, connection.kind === 'studio' ? calls : undefined); mine.add(id); changed(); reload() })}>{busy ? 'Starting' : run ? 'Try again' : 'Go ahead'}</button></div>
      {error && <Failure message={error} />}
    </>
  )
}

/** Nothing met the bar, so the person decides whether a lower one will do. */
function Lower({ found, run, spec, onDone }: { found: Optimization; run: Run; spec: Spec; onDone: () => void }) {
  const { backend } = useWorkspace(), { busy, error, act } = useAction('Updating the quality target'), near = found.nearest.find((n) => n.change === 'usable'), level = near && Math.floor(near.value * 200) / 200
  return (
    <>
      <p>You asked for {hundred(spec.goal.minUsable)}. The best I found is {outOf(found.best.measured.usable)}, if you {advice(Object.values(found.best.routes)[0], nameIn(spec)).replace(/^./, (c) => c.toLowerCase())}.</p>
      <div className="button-row">
        {level !== undefined && <button type="button" className="button primary" disabled={busy} onClick={() => act(async () => { await backend.optimize(run.id, { goal: { ...spec.goal, minUsable: level }, save: true }); mine.add(run.evaluationId); onDone() })}>That’s good enough for me</button>}
        <Link className="button" href="/app/guide">Try other services</Link>
      </div>
      {error && <Failure message={error} />}
    </>
  )
}

function Verdict({ policy, spec }: { policy: Policy; spec: Spec }) {
  const { verdict, measured } = policy.validation!, score = `${verb(spec)} ${outOf(measured.usable)}`
  return verdict === 'holds' ? <p><Check className="inline-check" aria-hidden />It worked on examples I hadn’t used before: {score}.</p>
    : verdict === 'missed' ? <p>On examples I hadn’t used before, it {score}. You asked for {hundred(policy.goal.minUsable)}, so I wouldn’t rely on it.</p>
    : <p>On examples I hadn’t used before, it {score}. That is promising, but there were too few to promise you {hundred(policy.goal.minUsable)}.</p>
}

function HandOver({ evaluation, run, policy }: { evaluation: Evaluation; run: Run; policy: Policy }) {
  const brief = handoff(evaluation, policy)
  return (
    <>
      <p>Nothing has been switched on. Give this to whoever builds your software, or paste it into a coding agent. It says which service to call, how to check the answer, and what to do when it fails.</p>
      <div className="button-row"><CopyButton primary text={brief} label="Copy the instructions" /><button type="button" className="button" onClick={() => download(fileName(evaluation.spec.name, 'instructions.md'), brief, 'text/markdown')}><Download aria-hidden />Download</button></div>
      <p>For a full build, upload the pipeline schematic to Codex, Cursor or Claude Code. It has every step, request, check and test in it.</p>
      <PipelineButtons evaluation={evaluation} run={run} policy={policy} plain />
    </>
  )
}

/** Follow-up questions about a finished test. */
function Questions({ run }: { run: Run }) {
  const { connection } = useWorkspace(), [asked, setAsked] = useState<{ q: string; a?: Reply; error?: string; steps?: Step[] }[]>([])
  if (connection.kind !== 'studio') return null
  const ask = async (q: string) => {
    const at = asked.length, put = (more: { a?: Reply; error?: string }) => setAsked((old) => old.map((x, i) => (i === at ? { ...x, ...more } : x)))
    setAsked((old) => [...old, { q }])
    try {
      const a = await askAgent({ prompt: q, runId: run.id }, step => setAsked(old => old.map((x, i) =>
        i === at ? { ...x, steps: appendStep(x.steps ?? [], step) } : x)))
      put({ a })
    } catch (e) { put({ error: messageOf(e) }) }
  }
  return (
    <section className="guide-questions" aria-label="Questions">
      {asked.map((x, i) => <div key={i} className="turn" aria-live="polite"><h3>{x.q}</h3>{x.a ? <><p>{x.a.answer}</p><Actions reply={x.a} subject={{ key: run.id, evaluationId: run.evaluationId, about: run.id, ideas: [] }} /></> : x.error ? <Failure message={x.error} /> : <Steps steps={x.steps ?? []} busy />}</div>)}
      <ConversationMemory thread={run.id} busy={!!asked.length && !asked.at(-1)!.a && !asked.at(-1)!.error} onReset={() => setAsked([])} />
      <Composer label="Ask about this" placeholder="Ask about this, like “which one was faster?”" busy={!!asked.length && !asked.at(-1)!.a && !asked.at(-1)!.error} onSend={ask} />
    </section>
  )
}
