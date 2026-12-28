// @vitest-environment jsdom
// The real screens on the sample adapter, used the way a person would.

import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  return <Shell>{page === 'new' ? <NewEvaluation /> : page === 'providers' ? <Providers /> : page === 'connection' ? <ConnectionScreen /> : page === 'evaluations' ? <EvaluationScreen key={id} id={id} step={step} /> : <List />}</Shell>
}
const open = (url: string) => { nav.state.url = url; render(<Site />); return userEvent.setup() }
const soon = { timeout: 10_000 }
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)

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

it('goes from a file to a tested route', async () => {
  const user = open('/app/new')
  await user.type(await screen.findByLabelText('Name'), 'Supplier cleanup')
  await user.click(screen.getByRole('button', { name: 'Save evaluation' }))
  expect(screen.getByRole('alert').textContent).toMatch(/still need an answer/)

  for (const name of [/Larkfield/, /Mossbank/, /Ternway/]) await user.click(screen.getByRole('checkbox', { name }))
  await user.click(screen.getByRole('button', { name: 'Use the sample file' }))
  await user.click(await screen.findByRole('checkbox', { name: /allowed to send/ }))
  expect(screen.queryByRole('alert')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Save evaluation' }))

  // Nothing is spent before a cap is agreed.
  expect(await screen.findByRole('heading', { level: 1, name: 'Supplier cleanup' })).toBeTruthy()
  const cap = screen.getByLabelText('Never spend more than')
  await user.clear(cap)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start paid calls' }).disabled).toBe(true)
  await user.type(cap, '60')
  await user.click(screen.getByRole('button', { name: 'Start paid calls' }))
  expect(await screen.findByRole('button', { name: 'Cancel the run' })).toBeTruthy()

  later(30_000)
  await user.click(await screen.findByRole('link', { name: 'Find the best route' }, soon))
  await user.click(await screen.findByRole('button', { name: 'Freeze this route' }, soon))
  expect(await screen.findByText(/hidden until a frozen route has been tested/)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /^Test it on \d+ unseen inputs$/ }))
  expect(await screen.findByRole('heading', { level: 2, name: /^The (route|test) .*(unseen inputs|to be sure)$/ }, soon)).toBeTruthy()
  expect(screen.getByText('Nothing. Evolvio has not sent any live traffic through this route.')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText(/hidden until a frozen route has been tested/)).toBeNull(), soon)
}, 40_000)

it('cancels a run and says what that means', async () => {
  const user = open('/app/evaluations/lead-scoring')
  await user.click(await screen.findByRole('button', { name: 'Start paid calls' }))
  later(3000)
  await user.click(await screen.findByRole('button', { name: 'Cancel the run' }))
  expect(await screen.findByRole('heading', { name: 'Cancelled before it finished' }, soon)).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Find the best route' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Run it again' })).toBeTruthy()
})

it('offers the smallest change when no route fits, and applies it', async () => {
  const user = open('/app/evaluations/credit-checks/route')
  expect(await screen.findByRole('heading', { name: 'No route meets this goal' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Freeze this route' })).toBeNull()
  await user.click(screen.getByRole('button', { name: /^Lower the target to/ }))
  expect(await screen.findByRole('button', { name: 'Freeze this route' })).toBeTruthy()
})

it('looks at another choice without changing the goal, and claims nothing it has not measured', async () => {
  const user = open('/app/evaluations/signup-autofill/route')
  await screen.findByRole('button', { name: 'Freeze this route' })
  const trace = () => fireEvent.keyDown(screen.getAllByRole('button', { name: /^Second call to \w+$/ })[0], { key: 'Enter' })
  trace()
  expect(screen.getByText(/^\d+ fail the checks$/)).toBeTruthy()

  const strip = within(screen.getByRole('list', { name: /^The best choices/ })).getAllByRole('button')
  await user.click(strip.at(-1)!)
  trace()
  expect(screen.queryByText(/^\d+ fail the checks$/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Freeze this route' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Back to the recommended route' }))
  expect(screen.getByRole('button', { name: 'Freeze this route' })).toBeTruthy()
})

it('recommends nothing from too few inputs', async () => {
  open('/app/evaluations/apac-pilot/route')
  expect(await screen.findByRole('heading', { name: 'Too few inputs to recommend a route' })).toBeTruthy()
  expect(screen.queryByText('Meets your goal')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Freeze this route' })).toBeNull()
})

it('filters and searches the list', async () => {
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Tested/ }))
  const names = () => within(screen.getByRole('table')).getAllByRole('link').map((l) => l.textContent)
  expect(names()).toEqual(['CRM enrichment', 'New company alerts'])
  await user.type(screen.getByRole('searchbox'), 'zzz')
  await user.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(names()).toHaveLength(8)
  await user.click(screen.getByRole('button', { name: 'Board' }))
  expect(within(screen.getByRole('group', { name: 'Board' })).getAllByRole('link')).toHaveLength(8)
})

it('opens an evaluation from the keyboard', async () => {
  const user = open('/app')
  await screen.findByRole('table')
  await user.keyboard('{Control>}k{/Control}')
  await user.type(await screen.findByRole('combobox'), 'worked')
  expect(await screen.findAllByRole('option')).toHaveLength(1)
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('heading', { level: 1, name: 'Worked example' })).toBeTruthy()
})

it('adds a provider and never shows its key', async () => {
  const user = open('/app/providers')
  await user.click(await screen.findByRole('button', { name: 'Add a provider' }))
  await user.click(await screen.findByRole('button', { name: 'Fill in Quillgate' }))
  await user.click(screen.getByRole('button', { name: 'Send one test call' }))
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Employees').value).toBe('organisation.people'))
  await user.click(screen.getByRole('button', { name: 'Add provider' }))
  expect(await screen.findByRole('rowheader', { name: /Quillgate/ })).toBeTruthy()
  expect(document.body.innerHTML).not.toContain('fake-key')
})

it('shows an error when a backend is down, never sample data', async () => {
  localStorage.setItem('evolvio.connection', '{"kind":"http","url":"http://localhost:9"}')
  const user = open('/app')
  expect(await screen.findByRole('heading', { name: 'Not connected' })).toBeTruthy()
  expect(screen.queryByText('CRM enrichment')).toBeNull()
  await user.click(screen.getByRole('link', { name: 'Change the connection' }))
  await user.click(await screen.findByRole('radio', { name: /Sample data/ }))
  await user.click(screen.getByRole('button', { name: 'Use sample data' }))
  await waitFor(() => expect(localStorage.getItem('evolvio.connection')).toBe('{"kind":"sample"}'))
  await user.click(await screen.findByRole('link', { name: 'Evaluations' }))
  expect(await screen.findByRole('table')).toBeTruthy()
})

it('says when an evaluation does not exist', async () => {
  open('/app/evaluations/nope')
  expect(await screen.findByText('This evaluation does not exist.')).toBeTruthy()
})
