import { z } from 'zod'
import {
  Additions, BackendError, Cases, Evaluation, EvaluationSummary, Info, Optimization, Policy, Provider, Run, TestCall, type Backend,
} from './contract.ts'

const TIMEOUT_MS = 30_000

/** Talks to a server that follows API.md. Nothing it sends is used before it passes the contract. */
export function createHttpBackend(baseUrl: string): Backend {
  const base = baseUrl.replace(/\/+$/, '')

  async function call<T>(path: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    let res: Response
    try {
      res = await fetch(base + path, {
        ...init,
        headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      })
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw new BackendError(timeout.aborted ? 'The backend took too long to answer.' : `The backend at ${base} can’t be reached. Check that it is running.`, 'unreachable')
    }
    const body: unknown = await res.json().catch(() => undefined)
    if (!res.ok) {
      const sent = z.object({ error: z.object({ message: z.string().min(1) }) }).safeParse(body)
      throw new BackendError(sent.success ? sent.data.error.message : `The backend answered with an error (HTTP ${res.status}).`, res.status === 404 ? 'not_found' : 'refused')
    }
    const parsed = schema.safeParse(body)
    if (parsed.success) return parsed.data
    const [issue] = parsed.error.issues
    throw new BackendError(`The backend sent something this site can’t read. At "${issue.path.join('.') || 'the top level'}": ${issue.message}`, 'bad_response')
  }

  const post = (body?: unknown): RequestInit => ({ method: 'POST', body: body === undefined && base !== '/api/demo' ? undefined : JSON.stringify(body ?? {}) })
  const at = (kind: string, id: string, rest = '') => `/${kind}/${encodeURIComponent(id)}${rest}`

  return {
    kind: 'http',
    info: (signal) => call('/info', Info, { signal }),
    listProviders: async (signal) => (await call('/providers', z.object({ providers: z.array(Provider) }), { signal })).providers,
    addProvider: (draft) => call('/providers', Provider, post(draft)),
    testCall: (request) => call('/providers/test-call', TestCall, post(request)),
    listEvaluations: async (project, signal) => (await call(at('projects', project, '/evaluations'), z.object({ evaluations: z.array(EvaluationSummary) }), { signal })).evaluations,
    createEvaluation: (project, request) => call(at('projects', project, '/evaluations'), Evaluation, post(request)),
    getEvaluation: (id, signal) => call(at('evaluations', id), Evaluation, { signal }),
    startRun: (id, spendCap, callCap) => call(at('evaluations', id, '/runs'), Run, post({ spendCap, callCap })),
    getRun: (id, signal) => call(at('runs', id), Run, { signal }),
    cancelRun: (id) => call(at('runs', id, '/cancel'), Run, post()),
    getCases: (id, signal) => call(at('runs', id, '/cases'), Cases, { signal }),
    optimize: (id, request, signal) => call(at('runs', id, '/optimize'), Optimization, { ...post(request), signal }),
    getPolicy: (id, signal) => call(at('policies', id), Policy, { signal }),
    validatePolicy: (id) => call(at('policies', id, '/validate'), Policy, post()),
    getAdditions: (id, signal) => call(at('runs', id, '/additions'), Additions, { signal }),
    addToRun: (id, providerId, spendCap, callCap) => call(at('runs', id, '/additions'), Run, post({ providerId, spendCap, callCap })),
    benchmarkAlone: (providerId, spendCap, callCap) => call('/benchmarks', Run, post({ providerId, spendCap, callCap })),
    branch: (id, providerIds) => call(at('runs', id, '/branch'), Evaluation, post({ providerIds })),
  }
}
