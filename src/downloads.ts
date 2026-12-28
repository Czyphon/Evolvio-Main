// The files that take some work to put together. The code that draws them is only loaded when somebody asks for one.

import type { Evaluation, Policy, Provider, Run } from './backend/contract.ts'
import { download, fileName } from './exports.ts'
import type { Point } from './graph/arrange.ts'
import { policySchematic, workflowSchematic, type Schematic } from './schematic.ts'
import { listCatalog, type Quote, type Workflow } from './workflow/contract.ts'

export type As = 'pdf' | 'json'
const reports = () => import('./pdf/reports.ts')
/** Where each service's documentation is. A file is worth having without it, so it never holds one up for long. */
const documentation = () => listCatalog(AbortSignal.timeout(4000)).then((c) => c.providers, () => [])
const pdf = (name: string, what: string, bytes: Uint8Array<ArrayBuffer>) => download(fileName(name, what), bytes, 'application/pdf')

async function schematic(s: Schematic, as: As) {
  if (as === 'json') download(fileName(s.name, 'pipeline.json'), `${JSON.stringify(s, null, 2)}\n`, 'application/json')
  else pdf(s.name, 'pipeline.pdf', (await reports()).schematicPdf(s))
}
export async function downloadReport(evaluation: Evaluation, run: Run, policy: Policy | null) { pdf(evaluation.spec.name, 'report.pdf', (await reports()).reportPdf(evaluation, run, policy)) }
export async function downloadWorkflow(w: Workflow, quote: Quote, positions?: Record<string, Point>) { pdf(w.name, 'workflow.pdf', (await reports()).workflowPdf(w, quote, positions)) }
export async function downloadRoutePipeline(as: As, evaluation: Evaluation, run: Run, policy: Policy) { await schematic(policySchematic(evaluation, run, policy, { catalog: await documentation() }), as) }
export async function downloadPipeline(as: As, w: Workflow, id: string | null, providers: Provider[] = []) { await schematic(workflowSchematic(w, { providers, catalog: await documentation() }, id), as) }
