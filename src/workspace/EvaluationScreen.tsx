'use client'
import { ChartColumn, FileText, GitBranch, SlidersHorizontal, Waypoints, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { isActive, type Evaluation, type Run } from '../backend/contract.ts'
import { Failure, Loading, ResultTag } from '../ui/bits.tsx'
import { EvaluationWorkflow } from '../workflow/WorkflowScreen.tsx'
import { BenchmarkStep } from './BenchmarkStep.tsx'
import { EvidenceStep, ReportButton } from './EvidenceStep.tsx'
import { useEvaluation, useWorkspace } from './hooks.ts'
import { OptimizeStep } from './OptimizeStep.tsx'
import { SetupStep } from './SetupStep.tsx'
import { useSubject } from './AgentDock.tsx'
import { Bar } from './Bar.tsx'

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

const IDEAS = ['Which service was faster?', 'Which gave the most usable answers?', 'What order do you recommend, and why?', 'What would this cost in a month?']

export function EvaluationScreen({ id, step: asked }: { id: string; step?: string }) {
  const { info } = useWorkspace(), { evaluation, run, error, reload } = useEvaluation(id)
  const done = run?.status === 'done'
  useSubject(evaluation && done ? { key: run.id, about: evaluation.spec.name, ideas: IDEAS, runId: run.id, evaluationId: id } : undefined)
  if (!evaluation) return error ? <><Bar title="Evaluation not available" /><div className="page"><Failure message={error} onRetry={reload}><Link className="button small" href="/app">All evaluations</Link></Failure></div></> : <Loading what="the evaluation" />
  const step = STEPS.find((s) => s === asked) ?? landing(evaluation, run), far = reached(evaluation, run)
  const shared = { evaluation, run, reload }
  return (
    <>
      <Bar title={evaluation.spec.name} before={<Link href="/app">Evaluations</Link>} after={<ResultTag result={evaluation.result} />}>
        {done && <ReportButton evaluation={evaluation} run={run} />}
        <Link className="button plain" href={`/app/guide/${id}`}>Plain summary</Link>
      </Bar>
      <header className="case-head">
        <nav className="tabs" aria-label="Steps">
          {STEPS.map((s, n) => { const { name, Icon } = VIEW[s]; return <Link key={s} href={`/app/evaluations/${id}/${s}`} className={n <= far || (s === 'workflow' && done) ? 'reached' : undefined} aria-current={s === step ? 'step' : undefined}><Icon aria-hidden />{name}</Link> })}
        </nav>
        {evaluation.spec.useCase && <p>{evaluation.spec.useCase}</p>}
      </header>
      {info.fake && <p className="case-note">Sample data. These companies, providers and results are made up.</p>}
      {!info.fake && run?.benchmark?.provenance === 'sample' && <p className="case-note">Simulated data. Prices, delays and outcomes are fictional. No provider was called.</p>}
      {error && <div className="document"><Failure message={`${error} Showing the last update.`} onRetry={reload} /></div>}
      {step === 'route' ? <OptimizeStep {...shared} /> : step === 'workflow' ? <EvaluationWorkflow {...shared} /> : (
        <div className="document">
          {step === 'setup' && <SetupStep {...shared} />}
          {step === 'benchmark' && <BenchmarkStep {...shared} />}
          {step === 'evidence' && <EvidenceStep {...shared} />}
        </div>
      )}
    </>
  )
}
