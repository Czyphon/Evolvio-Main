// The fake provider APIs: real HTTP endpoints with real delays, rate limits, hangs and broken JSON.

import { createServer, type Server } from 'node:http'
import { answer, FAKE_PATHS } from '../world.ts'

const PATHS = new Map([...FAKE_PATHS, { id: 'provider-a', path: '/provider-a/lookup' }, { id: 'provider-b', path: '/provider-b/lookup' }].map(({ id, path }) => [path, id]))

/** `scale` shortens every delay, for tests: 0.1 is ten times faster. */
export function createFakeApis({ scale = 1 } = {}): Server {
  /** Companies that were just told to slow down. The next try gets through, like a real limit that has passed. */
  const limited = new Set<string>()
  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const send = (status: number, body: string) => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(body) }
    const id = PATHS.get(url.pathname)
    if (url.pathname === '/') return send(200, JSON.stringify({ about: 'Fake provider APIs for testing Evolvio. Every company is made up.', paths: [...PATHS.keys()].map((p) => `${p}?domain={domain}`) }, null, 2))
    if (!id) return send(404, '{"error":"Unknown API"}')
    if (req.method !== 'GET') return send(405, '{"error":"Read only"}')
    if (!req.headers.authorization && !req.headers['x-api-key'] && !url.searchParams.get('key')) return send(401, '{"error":"Missing key"}')
    const domain = url.searchParams.get('domain') ?? '', at = `${id}/${domain}`
    const response = answer(id, domain, limited.delete(at) ? 2 : 1)
    if (scale < 1) res.setHeader('x-evolvio-fixture-ms', response.latencyMs)
    if (response.status === 429) limited.add(at)
    // No status means the provider hangs: the caller has to give up by itself.
    if (response.status === null) return void req.on('close', () => res.destroy())
    const timer = setTimeout(() => send(response.status!, response.body), response.latencyMs * scale)
    res.on('close', () => clearTimeout(timer))
  })
}
