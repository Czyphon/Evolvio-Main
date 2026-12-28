'use client'
import { ChartColumn, FileText, GitBranch, SlidersHorizontal, Waypoints, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { isActive, type Evaluation, type Run } from '../backend/contract.ts'
import { Failure, Loading, ResultTag } from '../ui/bits.tsx'
import { EvaluationWorkflow } from '../workflow/WorkflowScreen.tsx'
import { BenchmarkStep } from './BenchmarkStep.tsx'
import { EvidenceStep } from './EvidenceStep.tsx'
import { useEvaluation, useWorkspace } from './hooks.ts'
import { OptimizeStep } from './OptimizeStep.tsx'
import { SetupStep } from './SetupStep.tsx'
import { Assistant } from './Assistant.tsx'

const STEPS = ['setup', 'benchmark', 'route', 'evidence', 'workflow'] as const
type Step = (typeof STEPS)[number]
const VIEW: Record<Step, { name: string; Icon: LucideIcon }> = {
  setup: { name: 'Setup', Icon: SlidersHorizontal }, benchmark: { name: 'Benchmark', Icon: ChartColumn }, route: { name: 'Route', Icon: Waypoints }, evidence: { name: 'Evidence', Icon: FileText },
  workflow: { name: 'Workflow', Icon: GitBranch },
}

/** Where someone most likely wants to land. */
function landing(e: Evaluation, run: Run | null): Step {
  if (!run) return 'setup'
  if (run.status !== 'done') return 'benchmark'
  return e.policies.length ? 'evidence' : 'route'
}
/** How many steps this evaluation has got to. */
const reached = (e: Evaluation, run: Run | null) => (!run || isActive(run.status) ? (run ? 1 : 0) : run.status !== 'done' ? 1 : e.policies.length ? 3 : 2)

export function EvaluationScreen({ id, step: asked }: { id: string; step?: string }) {
  const { info, connection } = useWorkspace(), { evaluation, run, error, reload } = useEvaluation(id)
  if (!evaluation) return error ? <div className="page"><h1>Evaluation not available</h1><Failure message={error} onRetry={reload}><Link className="button small" href="/app">All evaluations</Link></Failure></div> : <Loading what="the evaluation" />
  const step = STEPS.find((s) => s === asked) ?? landing(evaluation, run), far = reached(evaluation, run)
  const shared = { evaluation, run, reload }
  return (
    <>
      <header className="case-head">
        {info.fake && <p className="sample-line">Sample data. These companies, providers and results are made up.</p>}
        {!info.fake && run?.benchmark?.provenance === 'sample' && <p className="sample-line">Simulated data. Prices, delays and outcomes are fictional. No provider was called.</p>}
        <div className="case-title">
          <ResultTag result={evaluation.result} />
          <div><h1>{evaluation.spec.name}</h1>{evaluation.spec.useCase && <p>{evaluation.spec.useCase}</p>}</div>
        </div>
        <div className="case-bar">
          <nav className="tabs" aria-label="Steps">
            {STEPS.map((s, n) => { const { name, Icon } = VIEW[s]; return <Link key={s} href={`/app/evaluations/${id}/${s}`} className={n <= far || (s === 'workflow' && run?.status === 'done') ? 'reached' : undefined} aria-current={s === step ? 'step' : undefined}><Icon aria-hidden />{name}</Link> })}
          </nav>
        </div>
      </header>
      {error && <Failure message={`${error} Showing the last update.`} onRetry={reload} />}
      {step === 'route' ? <OptimizeStep {...shared} /> : step === 'workflow' ? <EvaluationWorkflow {...shared} /> : (
        <div className="document broad">
          {step === 'setup' && <SetupStep {...shared} />}
          {step === 'benchmark' && <BenchmarkStep {...shared} />}
          {step === 'benchmark' && connection.kind === 'studio' && run?.status === 'done' && <Assistant runId={run.id} evaluationId={id} />}
          {step === 'evidence' && <EvidenceStep {...shared} />}
        </div>
      )}
    </>
  )
}
