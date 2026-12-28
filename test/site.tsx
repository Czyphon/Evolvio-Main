// The real screens on the sample adapter, set up once for every file that uses them the way a person would.

import { cleanup, configure, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AnchorHTMLAttributes } from 'react'
import { vi } from 'vitest'
import { ConnectionScreen } from '../src/workspace/ConnectionScreen.tsx'
import { EvaluationScreen } from '../src/workspace/EvaluationScreen.tsx'
import { List } from '../src/workspace/List.tsx'
import { NewEvaluation } from '../src/workspace/NewEvaluation.tsx'
import { Providers } from '../src/workspace/Providers.tsx'
import { Shell } from '../src/workspace/Shell.tsx'
import { GuideHome } from '../src/guide/GuideHome.tsx'
import { GuidePlan } from '../src/guide/GuidePlan.tsx'
import { AgentsScreen } from '../src/workspace/AgentsScreen.tsx'
import { WorkflowScreen } from '../src/workflow/WorkflowScreen.tsx'

// No stylesheet is loaded here, so working out what is visible is slow and says nothing.
configure({ defaultHidden: true })

const nav = vi.hoisted(() => {
  const watching = new Set<() => void>()
  const state = { url: '/app' }
  return {
    state,
    push: (url: string) => { state.url = url; watching.forEach((f) => f()) },
    watch: (f: () => void) => { watching.add(f); return () => void watching.delete(f) },
  }
})
vi.mock('next/navigation', async () => {
  const { useMemo, useSyncExternalStore } = await import('react')
  const useUrl = () => new URL(useSyncExternalStore(nav.watch, () => nav.state.url), 'http://x')
  const router = { push: nav.push }
  return { useRouter: () => router, usePathname: () => useUrl().pathname, useSearchParams: () => { const { search } = useUrl(); return useMemo(() => new URLSearchParams(search), [search]) } }
})
vi.mock('next/link', () => ({
  default: ({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...rest} onClick={(e) => { e.preventDefault(); nav.push(href) }} />,
}))

const { usePathname } = await import('next/navigation')
/** The same routes as the app folder. */
function Site() {
  const [, , page, id, step] = usePathname().split('/')
  return <Shell>{page === 'guide' ? (id ? <GuidePlan key={id} id={id} /> : <GuideHome />) : page === 'workflows' ? <WorkflowScreen /> : page === 'agents' ? <AgentsScreen /> : page === 'new' ? <NewEvaluation /> : page === 'providers' ? <Providers /> : page === 'connection' ? <ConnectionScreen /> : page === 'evaluations' ? <EvaluationScreen key={id} id={id} step={step} /> : <List />}</Shell>
}
export const open = (url: string) => { nav.state.url = url; render(<Site />); return userEvent.setup() }
export const soon = { timeout: 10_000 }
export const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-27T12:00:00Z') })
  // Missing from jsdom.
  Element.prototype.scrollIntoView = () => {}
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  vi.stubGlobal('fetch', async (path: string) => {
    if (path !== '/sample-companies.csv') throw new TypeError('Failed to fetch')
    return new Response(readFileSync(resolve('public/sample-companies.csv')))
  })
})
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals() })
