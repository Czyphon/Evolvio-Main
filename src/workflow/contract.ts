// A workflow is components joined by connections. Nothing else is stored, so the picture and the price can't disagree.

import { z } from 'zod'
import { BackendError } from '../backend/contract.ts'

const id = z.string().min(1).max(100), name = z.string().min(1).max(80), micros = z.int().min(0).max(10_000_000_000), share = z.number().min(0).max(1)
/** What a component makes or takes, such as "5 min bars". Empty means anything. */
const formats = z.array(z.string().min(1).max(60)).max(8)

export const Component = z.discriminatedUnion('type', [
  z.object({ id, name, type: z.literal('input'), items: z.int().min(1).max(10_000_000) }),
  z.object({
    id, name, type: z.literal('source'), provider: z.string().max(100), gives: formats,
    /** Requests for one item, counting pages and retries. */
    perItem: z.number().min(0).max(100_000), unitMicros: z.number().min(0).max(10_000_000_000),
    /** Share of answers that pass the checks, and the share that are really usable when that was measured. */
    passRate: share, usableRate: share.optional(), measured: z.boolean().optional(),
    /** There is a benchmark, but the numbers above are someone's own. */
    ignored: z.boolean().optional(), capacity: z.int().min(1).nullable().optional(),
  }),
  z.object({ id, name, type: z.literal('check'), rule: z.string().max(200) }),
  z.object({ id, name, type: z.literal('transform'), takes: formats, gives: formats, unitMicros: micros }),
  z.object({ id, name, type: z.literal('output'), takes: formats }),
  /** Remembers answers, so a repeated item isn't asked for again. */
  z.object({ id, name, type: z.literal('cache'), hitRate: share }),
  /** Sends a share of the items one way and the rest another. */
  z.object({ id, name, type: z.literal('split'), share }),
  /** Only lets items through that need looking up. `test` is what a test run applies, `keepRate` what the price assumes. */
  z.object({ id, name, type: z.literal('filter'), keepRate: share, test: z.object({ field: z.string().max(60), is: z.enum(['filled', 'equal', 'contains', 'over', 'under']), value: z.string().max(120) }).nullable() }),
  /** Stops a run from growing past a number of items. */
  z.object({ id, name, type: z.literal('limit'), max: z.int().min(1).max(10_000_000) }),
  /** Joins what several sources gave for the same item. */
  z.object({ id, name, type: z.literal('merge') }),
  /** Compares sources, and passes an answer they agree on. */
  z.object({ id, name, type: z.literal('vote'), agreeRate: share }),
  /** A person looks at it. */
  z.object({ id, name, type: z.literal('review'), unitMicros: micros, passRate: share }),
  /** Words on the canvas. */
  z.object({ id, name: z.string().min(1).max(400), type: z.literal('note') }),
])
export type Component = z.infer<typeof Component>
export type Kind = Component['type']
export type Source = Extract<Component, { type: 'source' }>

/** Which way out of a component it leaves by. What each one carries is in `PORTS`, next to the engine. */
export const Port = z.enum(['items', 'data', 'pass', 'fail', 'hit', 'miss', 'a', 'b', 'over'])
export type Port = z.infer<typeof Port>
export const Connection = z.object({ from: id, port: Port, to: id })
export type Connection = z.infer<typeof Connection>

/** What a benchmark saw when `then` was called for the inputs `first` had failed. */
export const Recovery = z.object({ first: z.string(), then: z.string(), usable: z.int().min(0), of: z.int().min(0), calls: z.number().min(0).optional(), spendMicros: z.number().min(0).optional() })
export type Recovery = z.infer<typeof Recovery>

const Equity = z.object({
  symbols: z.array(z.string().regex(/^(?:[A-Z][A-Z0-9]{0,9}|\^GSPC)$/)).min(1).max(100),
  start: z.string(), end: z.string().nullish(), interval: z.string(), derive: z.array(z.string()).max(6), reconcileDaily: z.boolean(),
})
export type Equity = z.infer<typeof Equity>

export const Workflow = z.object({
  equity: Equity.optional(),
  schemaVersion: z.literal(2), name,
  /** What one pass covers, such as "run" or "month". */
  per: z.string().min(1).max(20),
  components: z.array(Component).max(80), connections: z.array(Connection).max(160),
  evidence: z.object({ runId: z.string(), sample: z.int().min(1), provenance: z.enum(['sample', 'measured']), recovery: z.array(Recovery).max(600) }).nullable(),
  note: z.string().max(400),
})
export type Workflow = z.infer<typeof Workflow>

export interface Issue { level: 'stop' | 'warn'; at: string; text: string }
export interface Quote {
  calls: number
  /** Most services along one connected input-to-output path. */
  longestChain: number
  /** The most it could take if every check failed. */
  callLimit: number
  apiMicros: number; workMicros: number; totalMicros: number
  /** The least complete output, or null when nothing is delivered yet. */
  usable: number | null
  outputs: { id: string; usable: number }[]
  parts: Record<string, { on: boolean; items: number; calls: number; micros: number }>
  wires: Record<string, number>
  issues: Issue[]
}
export interface Change { op: 'add' | 'remove'; connection: Connection }
export interface Proposal { id: string; title: string; reason: string; workflow: Workflow; changes: Change[]; calls: number; totalMicros: number; deltaMicros: number; usable: number | null }

const Catalog = z.object({
  providers: z.array(z.object({
    id: z.string(), name: z.string(), workload: z.string(), access: z.enum(['public', 'free_key', 'fixture_only']),
    documentation_url: z.url(), usage_url: z.url(), notes: z.string(),
  })),
})
export type CatalogEntry = z.infer<typeof Catalog>['providers'][number]

const Saved = z.object({ id: z.string(), updatedAt: z.string(), workflow: Workflow, positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })), /** Nothing moves unless a person moves it. */ locked: z.boolean().optional() })
export type Saved = z.infer<typeof Saved>

async function request<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal, body?: object) {
  let response: Response
  const sent = body && JSON.stringify(body)
  try {
    // A small one still goes out when the page is being left, which is when the last change may be saved.
    response = await fetch('/api/demo/' + path, { ...(sent && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: sent, keepalive: sent.length < 20_000 }), signal })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new BackendError('The workflow service could not be reached.', 'unreachable')
  }
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const problem = z.object({ error: z.union([z.string(), z.object({ message: z.string() }).transform((e) => e.message)]) }).safeParse(data)
    throw new BackendError(problem.success ? problem.data.error : 'The workflow service could not complete the request.', 'refused')
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new BackendError('The workflow service returned data this page cannot read.', 'bad_response')
  return parsed.data
}

export const listCatalog = (signal: AbortSignal) => request('catalog', Catalog, signal)

// ---------------------------------------------------------------- Tests

const value = z.union([z.string(), z.number()]).nullable()
export const TestItem = z.object({ id: z.string(), input: z.record(z.string(), z.string()) })
export type TestItem = z.infer<typeof TestItem>
/** What one source said about one item. `made` means nobody was asked. */
export const Answer = z.object({ ok: z.boolean(), values: z.record(z.string(), value), ms: z.number(), micros: z.number(), outcome: z.string(), made: z.boolean().optional() })
export type Answer = z.infer<typeof Answer>
export const Traced = z.object({
  id: z.string(), input: z.record(z.string(), z.string()), state: z.enum(['usable', 'failed', 'person', 'skipped', 'waiting']),
  values: z.record(z.string(), value), /** Sources whose answer was used. */ by: z.array(z.string()), ms: z.number(), micros: z.number(), made: z.boolean(),
  /** The connections it went through, and what happened at each component. */
  path: z.array(z.string()), steps: z.array(z.object({ at: z.string(), text: z.string() })),
})
export type Traced = z.infer<typeof Traced>
export const Trace = z.object({
  items: z.array(Traced), wires: z.record(z.string(), z.number()), parts: z.record(z.string(), z.object({ items: z.number(), calls: z.number(), passed: z.number(), micros: z.number() })),
  /** Calls still needed before everything has gone through. */
  missing: z.array(z.object({ source: z.string(), item: z.string() })),
})
export type Trace = z.infer<typeof Trace>
const Prices = z.record(z.string(), z.number())
const Bars = z.array(z.object({ timestamp: z.string(), values: z.record(z.string(), z.number().nullable()) }))
const Series = z.object({
  symbol: z.string(), provider: z.string(), interval: z.string(), outcome: z.string(), latencyMs: z.number(),
  bars: Bars, derived: z.record(z.string(), Bars), warnings: z.array(z.string()), dailyOutcome: z.string().optional(),
  comparisons: z.array(z.object({ date: z.string(), native: Prices, delta: Prices })),
})
export type Series = z.infer<typeof Series>
export const WorkflowTest = z.object({
  series: z.array(Series).optional(), skipped: z.array(z.string()).optional(),
  activity: z.string().nullish(),
  id: z.string(), status: z.enum(['queued', 'running', 'done', 'stopped', 'failed']), error: z.string().nullable(), startedAt: z.string(),
  calls: z.int(), callCap: z.int(), spend: z.number(), spendCap: z.number(), /** Sources that only pretended to answer. */ pretended: z.array(z.string()), trace: Trace,
  /** What was tested, which may have been changed since. */
  workflow: Workflow,
})
export type WorkflowTest = z.infer<typeof WorkflowTest>
export interface Receipt { thread: string; id: string }
export interface TestRequest { receipt?: Receipt; workflow: Workflow; count: number; /** Rows of your own, in the order the kind of data asks for. */ inputs?: string[][]; spendCap: number; callCap: number }

/** Real calls, under limits a person approved. Only the built-in service can make them. */
export const tests = {
  start: (body: TestRequest) => request('tests', WorkflowTest, undefined, body),
  get: (id: string, signal?: AbortSignal) => request(`tests/${encodeURIComponent(id)}`, WorkflowTest, signal),
  stop: (id: string) => request(`tests/${encodeURIComponent(id)}/stop`, WorkflowTest, undefined, {}),
}

// ---------------------------------------------------------------- Saved workflows

export const newWorkflowId = () => `wf-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, '0')).join('')}`
const KEY = 'evolvio.workflows'
const local = (): Saved[] => { try { return z.array(Saved).parse(JSON.parse(localStorage.getItem(KEY) ?? '[]')) } catch { return [] } }
/** Kept by the service when there is one, else in this browser. Newest first. */
export const library = (service: boolean) => service ? {
  list: async (signal?: AbortSignal) => (await request('workflows', z.object({ workflows: z.array(Saved) }), signal)).workflows,
  save: (entry: Omit<Saved, 'updatedAt'>) => request('workflows/save', Saved, undefined, entry),
  remove: async (id: string) => { await request('workflows/delete', z.object({ deleted: z.boolean() }), undefined, { id }) },
} : {
  list: async (_signal?: AbortSignal) => local(),
  save: async (entry: Omit<Saved, 'updatedAt'>) => {
    const next = { ...entry, updatedAt: new Date().toISOString() }
    try { localStorage.setItem(KEY, JSON.stringify([next, ...local().filter((w) => w.id !== entry.id)].slice(0, 50))) } catch { throw new BackendError('This browser won’t let the site keep anything. Export the workflow instead.', 'refused') }
    return next
  },
  remove: async (id: string) => { try { localStorage.setItem(KEY, JSON.stringify(local().filter((w) => w.id !== id))) } catch { /* Nothing was kept. */ } },
}
