'use client'
import Link from 'next/link'
import { isActive, type Evaluation, type Run } from '../backend/contract.ts'
import { Failure, Loading, ResultTag } from '../ui/bits.tsx'
import { BenchmarkStep } from './BenchmarkStep.tsx'
import { EvidenceStep } from './EvidenceStep.tsx'
import { useEvaluation } from './hooks.ts'
import { OptimizeStep } from './OptimizeStep.tsx'
import { SetupStep } from './SetupStep.tsx'

const STEPS = ['setup', 'benchmark', 'route', 'evidence'] as const
type Step = (typeof STEPS)[number]
const NAMES: Record<Step, string> = { setup: 'Setup', benchmark: 'Benchmark', route: 'Route', evidence: 'Evidence' }

/** Where someone most likely wants to land. */
function landing(e: Evaluation, run: Run | null): Step {
  if (!run) return 'setup'
  if (run.status !== 'done') return 'benchmark'
  return e.policies.length ? 'evidence' : 'route'
}
/** How far along the line this evaluation is. */
const reached = (e: Evaluation, run: Run | null) => (!run || isActive(run.status) ? (run ? 1 : 0) : run.status !== 'done' ? 1 : e.policies.length ? 3 : 2)

export function EvaluationScreen({ id, step: asked }: { id: string; step?: string }) {
  const { evaluation, run, error, reload } = useEvaluation(id)
  if (!evaluation) return <div className="page">{error ? <><h1>Evaluation not available</h1><Failure message={error} onRetry={reload}><Link className="button small" href="/app">All evaluations</Link></Failure></> : <Loading what="the evaluation" />}</div>
  const step = STEPS.find((s) => s === asked) ?? landing(evaluation, run), far = reached(evaluation, run)
  const shared = { evaluation, run, reload }
  return (
    <div className="page">
      <div className="title"><h1>{evaluation.spec.name}</h1><ResultTag result={evaluation.result} /></div>
      {evaluation.spec.useCase && <p className="lead">{evaluation.spec.useCase}</p>}
      <nav className="line-nav" aria-label="Steps">
        <ol>
          {STEPS.map((s, n) => <li key={s} className={n <= far ? 'reached' : undefined}><Link href={`/app/evaluations/${id}/${s}`} aria-current={s === step ? 'step' : undefined}><i aria-hidden="true" />{NAMES[s]}</Link></li>)}
        </ol>
      </nav>
      {error && <Failure message={`${error} Showing the last update.`} onRetry={reload} />}
      {step === 'setup' && <SetupStep {...shared} />}
      {step === 'benchmark' && <BenchmarkStep {...shared} />}
      {step === 'route' && <OptimizeStep {...shared} />}
      {step === 'evidence' && <EvidenceStep {...shared} />}
    </div>
  )
}
