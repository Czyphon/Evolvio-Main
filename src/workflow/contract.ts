import { z } from 'zod'
import { BackendError } from '../backend/contract.ts'

const Intraday = z.enum(['alpaca', 'twelve-data'])
const Daily = z.enum(['alpaca', 'twelve-data', 'alpha-vantage', 'yahoo-finance', 'google-finance'])
const Choice = z.enum(['native', 'rollup', 'off'])
const Equity = z.object({
  kind: z.literal('equity'),
  symbols: z.int(), sessions: z.int(), unitMicros: z.int(),
  five: z.boolean(), thirty: Choice, daily: Choice,
  fiveProvider: Intraday, thirtyProvider: Intraday, dailyProvider: Daily,
})
const Fx = z.object({
  kind: z.literal('fx'),
  dates: z.int(), primary: z.enum(['ecb', 'frankfurter']), fallback: z.boolean(), failurePercent: z.int(),
})
const Benchmark = z.object({
  kind: z.literal('benchmark'),
  runId: z.string(), inputs: z.int(), sampleSize: z.int(),
  providers: z.array(z.object({ id: z.string(), name: z.string(), passed: z.int(), usable: z.int(), calls: z.int(), spendMicros: z.int() })),
  recovery: z.array(z.object({ first: z.string(), then: z.string(), usable: z.int(), calls: z.int().optional(), spendMicros: z.int().optional() })),
  primary: z.string(), fallback: z.string().nullable(),
})
const Reuse = z.object({
  kind: z.literal('reuse'), domain: z.enum(['weather','papers','books','news','definitions']), inputs: z.int(),
  source: z.string(), alternative: z.string(), shared: z.boolean(), unitMicros: z.int(),
  otherMicros: z.int(), transformMicros: z.int(),
})
export type ReuseDraft = z.infer<typeof Reuse>
export const Draft = z.discriminatedUnion('kind', [Equity, Fx, Benchmark, Reuse])
export type Draft = z.infer<typeof Draft>
export type EquityDraft = z.infer<typeof Equity>
export type FxDraft = z.infer<typeof Fx>
export type BenchmarkDraft = z.infer<typeof Benchmark>

const Estimate = z.object({
  nodes: z.array(z.object({
    id: z.string(), label: z.string(), kind: z.enum(['source', 'check', 'transform', 'output']),
    column: z.int().min(0).max(2), row: z.number().min(0).max(2), detail: z.string(), active: z.boolean(),
  })),
  edges: z.array(z.object({ source: z.string(), target: z.string(), label: z.string() })),
  calls: z.number(), callLimit: z.int(), apiMicros: z.int(), transformMicros: z.int(), totalMicros: z.int(),
  note: z.string(), usable: z.number().nullable(),
})
export type Estimate = z.infer<typeof Estimate>

const Quote = z.object({ current: Estimate, baseline: Estimate })
export type Quote = z.infer<typeof Quote>
const Suggestions = z.object({
  rankedBy: z.enum(['groq', 'rules']),
  proposals: z.array(z.object({
    id: z.string(), title: z.string(), reason: z.string(), draft: Draft,
    calls: z.number(), totalMicros: z.int(), deltaMicros: z.int(), usable: z.number().nullable(),
  })),
})
export type Suggestions = z.infer<typeof Suggestions>

const Catalog = z.object({
  providers: z.array(z.object({
    id: z.string(), name: z.string(), workload: z.string(), access: z.enum(['public', 'free_key', 'fixture_only']),
    documentation_url: z.url(), usage_url: z.url(), notes: z.string(),
  })),
})
export type CatalogEntry = z.infer<typeof Catalog>['providers'][number]

async function request<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal, body?: object) {
  let response: Response
  try {
    response = await fetch('/api/demo/' + path, {
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new BackendError('The workflow service could not be reached.', 'unreachable')
  }
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const problem = z.object({ error: z.string() }).safeParse(data)
    throw new BackendError(problem.success ? problem.data.error : 'The workflow service could not complete the request.', 'refused')
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new BackendError('The workflow service returned data this page cannot read.', 'bad_response')
  return parsed.data
}

export const quoteWorkflow = (draft: Draft, baseline: Draft | null, signal: AbortSignal) =>
  request('workflows/simulate', Quote, signal, { draft, baseline })
export const suggestWorkflow = (draft: Draft, goal: string, signal: AbortSignal) =>
  request('workflows/suggest', Suggestions, signal, { draft, goal })
export const listCatalog = (signal: AbortSignal) => request('catalog', Catalog, signal)
