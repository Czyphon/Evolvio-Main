'use client'
import { useState } from 'react'
import Link from 'next/link'
import { z } from 'zod'
import { useRouter } from 'next/navigation'
import { Failure } from '../ui/bits.tsx'
import { useAction, useLoad, useProject, useWorkspace } from './hooks.ts'
import { studioCall } from './Studio.tsx'

const Reply = z.object({
  source: z.enum(['Groq','Rules']), tool: z.string(), answer: z.string(),
  steps: z.array(z.object({ tool: z.string(), title: z.string(), detail: z.string() })).optional(),
  draft: z.object({ workload: z.string(), providers: z.array(z.string()), target: z.int(), objective: z.string(), monthlyInputs: z.int() }).optional(),
  workflow: z.object({ primary: z.string(), fallback: z.string().nullable(), inputs: z.int() }).optional(),
})
type Turn = z.infer<typeof Reply> & { prompt: string }
export function Assistant({ runId, evaluationId }: { runId?: string; evaluationId?: string }) {
  const { connection, connect } = useWorkspace()
  if (connection.kind !== 'studio') return <div className="page"><h1>Benchmark assistant</h1>
    <p>Use the built-in Python service to draft and analyze live benchmarks. Your sample evaluations stay separate.</p>
    <button className="button primary" onClick={() => connect({ kind: 'studio' })}>Open Benchmark Studio</button>
  </div>
  return <Chat runId={runId} evaluationId={evaluationId} />
}

function Chat({ runId, evaluationId }: { runId?: string; evaluationId?: string }) {
  const project = useProject(), router = useRouter()
  const { data } = useLoad('assistant-runs', (backend, signal) => backend.listEvaluations(project, signal))
  const [turns, setTurns] = useState<Turn[]>([]), [prompt, setPrompt] = useState('')
  const { act, busy, error } = useAction()
  const examples = runId ? ['Which API was faster?', 'Compare usable results', 'Which fallback route works?', 'Price the routes and propose a monthly workflow']
    : ['Compare Hacker News stories', 'Compare Yahoo and Google Finance', 'Compare news headlines', 'Compare dictionary definitions', 'Compare ECB and Frankfurter on EUR/USD', 'Compare weather APIs']
  const ask = (message: string) => act(async () => {
    const result = await studioCall('assistant', Reply, { prompt: message, runId, context: turns.slice(-2).map(t => t.prompt).join('\n').slice(-500) })
    setTurns(previous => [...previous, { ...result, prompt: message }])
    setPrompt('')
  })
  return <div className={runId ? 'boxed stack' : 'page stack'}>
    {runId ? <h2 className="head">Ask about this benchmark</h2> : <><h1>Benchmark assistant</h1>
      <p>Describe your workload and monthly volume. The assistant can check source availability, estimate costs and prepare a graph for review. You approve provider calls.</p></>}
    <div className="button-row">{examples.map(example => <button type="button" disabled={busy} className="button small" key={example} onClick={() => ask(example)}>{example}</button>)}</div>
    {turns.map(({ prompt, answer, draft, workflow, steps, source }, index) => <div key={index} className="boxed stack">
      <h3>{prompt}</h3>
      {!!steps?.length && <ol className="agent-steps" aria-label="Completed actions">
        {steps.map((step, i) => <li key={i}><strong>{step.title}</strong>
          {i + 1 < steps.length && <p className="hint">{step.detail}</p>}</li>)}
      </ol>}
      <p>{answer}</p><small className="hint">{source === 'Groq' ? 'Groq · validated tool results' : 'Local rules'}</small>
      {draft && <div><button type="button" className="button primary small" onClick={() => router.push('/app/new?' + new URLSearchParams({
        workload: draft.workload, providers: draft.providers.join(','), target: String(draft.target), objective: draft.objective, monthly: String(draft.monthlyInputs),
      }))}>Review benchmark draft</button></div>}
      {workflow && evaluationId && <div><Link className="button primary small" href={`/app/evaluations/${evaluationId}/workflow?` + new URLSearchParams({
        primary: workflow.primary, fallback: workflow.fallback ?? '', inputs: String(workflow.inputs),
      })}>Review workflow proposal</Link></div>}
      {runId && <Link href={`/app/evaluations/${evaluationId}/route`}>Inspect route comparisons</Link>}
    </div>)}
    <form className="workflow-ask" onSubmit={e => { e.preventDefault(); if (prompt.trim()) ask(prompt) }}>
      <label className="form-field" htmlFor="chat">Your question</label>
      <input id="chat" value={prompt} maxLength={500} onChange={e => setPrompt(e.target.value)} placeholder={examples[0]} />
      <button disabled={busy || !prompt.trim()} className="button primary">{busy ? 'Checking' : 'Ask'}</button>
    </form>
    {busy && <p role="status" className="hint">Checking the available tools and reviewing results…</p>}
    <p className="hint">Groq can use up to four requests per turn. It receives your questions, source IDs, key readiness, rates and summary metrics. Keep secrets and private data out of prompts.</p>
    {error && <Failure message={error} />}
    {!runId && !!data?.length && <><h2 className="head">Follow an evaluation</h2>{data.slice(0,8).map(e => <Link key={e.id} href={`/app/evaluations/${e.id}/${e.result === 'ready' ? 'setup' : 'benchmark'}`}>{e.name} · {e.headline}</Link>)}</>}
  </div>
}
