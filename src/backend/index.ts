import type { Backend } from './contract.ts'
import { createHttpBackend } from './http.ts'
import { createSampleBackend } from './sample.ts'

export * from './contract.ts'

export type Connection = { kind: 'sample' } | { kind: 'studio' } | { kind: 'http'; url: string }
const KEY = 'evolvio.connection'

/** Returns a clean http(s) address, or undefined. */
export function parseBackendUrl(input: string) {
  try {
    const url = new URL(input.trim())
    const ok = ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    return ok ? url.href.replace(/\/+$/, '') : undefined
  } catch {
    return undefined
  }
}

/** What the user saved, else NEXT_PUBLIC_API_URL from the build, else sample data. */
export function loadConnection(studio = false): Connection {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (saved?.kind === 'sample') return { kind: 'sample' }
    if (saved?.kind === 'studio') return { kind: 'studio' }
    const url = saved?.kind === 'http' && parseBackendUrl(String(saved.url))
    if (url) return { kind: 'http', url }
  } catch {
    // Storage is blocked or damaged: use the default.
  }
  const built = parseBackendUrl(process.env.NEXT_PUBLIC_API_URL ?? '')
  return built ? { kind: 'http', url: built } : { kind: studio ? 'studio' : 'sample' }
}

export function saveConnection(connection: Connection) {
  try {
    localStorage.setItem(KEY, JSON.stringify(connection))
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
}

export const createBackend = (c: Connection): Backend => c.kind === 'studio' ? createHttpBackend('/api/demo') : c.kind === 'http' ? createHttpBackend(c.url) : createSampleBackend()
