// Makes the provider calls for a run, over real HTTP.

import type { RawResponse } from '../engine/judge.ts'
import { runLive, type Request } from '../runner.ts'
import type { LiveRunner } from '../service.ts'

const MAX_BODY = 100_000

export function createLiveRunner({ scale = 1, concurrency = 40 } = {}): LiveRunner {
  async function call({ provider, input, attempt }: Request, key: string | undefined): Promise<RawResponse> {
    const url = new URL(provider.endpoint.replace(/\{(\w+)\}/g, (_, column: string) => encodeURIComponent(input[column] ?? '')))
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (key && provider.auth === 'bearer') headers.Authorization = `Bearer ${key}`
    if (key && provider.auth === 'header') headers[provider.authName] = key
    if (key && provider.auth === 'query') url.searchParams.set(provider.authName, key)
    if (attempt > 1) await new Promise((done) => setTimeout(done, 200 * scale))
    const started = performance.now()
    const elapsed = () => (performance.now() - started) / scale
    try {
      // Redirects are refused, so an allowed address can't send a call somewhere else.
      // For accelerated local fixtures, avoid scaling socket setup and scheduler delays.
      const timeout = scale < 1 ? Math.max(750, Math.ceil(provider.timeoutMs * scale)) : provider.timeoutMs
      const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(timeout) })
      const body = (await res.text()).slice(0, MAX_BODY)
      const simulated = scale < 1 && res.headers.get('x-evolvio-fixture-ms')
      if (simulated && Number.isFinite(+simulated)) {
        return +simulated > provider.timeoutMs ? { status: null, body: '', latencyMs: provider.timeoutMs } :
          { status: res.status, body, latencyMs: +simulated }
      }
      return { status: res.status, body, latencyMs: elapsed() }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return { status: null, body: '', latencyMs: provider.timeoutMs }
      return { status: 503, body: '', latencyMs: elapsed() }
    }
  }
  return {
    call,
    start(job, keys, onFinished) {
      const stop = new AbortController()
      return { ended: runLive(job, (r) => call(r, keys.get(r.provider.id)), { concurrency, signal: stop.signal, onFinished }), stop: () => stop.abort() }
    },
  }
}
