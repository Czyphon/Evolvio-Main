// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { assemble, compose, type Service } from '../dummy/engine/assemble.ts'
import { answerKey, runWorkflow } from '../dummy/engine/run.ts'
import { changes, price } from '../dummy/engine/workflow.ts'
import type { Answer, Saved, Workflow, WorkflowTest } from '../src/workflow/contract.ts'
import { open, soon } from './site.tsx'

// The built-in service, played by a few lines that keep to its contract.
const services: Service[] = [{ id: 'ecb', name: 'European Central Bank', workload: 'fx_daily_reference_rate', micros: 0, live: true }, { id: 'frankfurter', name: 'Frankfurter', workload: 'fx_daily_reference_rate', micros: 0, live: true }]
const provider = (s: Service) => ({ id: s.id, name: s.name, workload: s.workload, apiVersion: '1', mappingVersion: 1, endpoint: 'https://example.org/{date}', auth: 'none', authName: '', pricePerCall: 0, billsFailures: false, timeoutMs: 2000, mapping: { rate: 'rate' }, credential: 'not_needed' })
const plans = {
  free: { name: 'Free', monthlyUSD: 0, providers: 3, components: 12, connections: 24, inputs: 1000, segments: 5, rehearsal: 1000, testItems: 25, agentRequests: 12, restricted: ['split', 'merge', 'filter'] },
  pro: { name: 'Pro', monthlyUSD: 49, providers: 25, components: 80, connections: 160, inputs: 3000, segments: 8, rehearsal: 10000, testItems: 100, agentRequests: 120, restricted: [] },
}
let tier: keyof typeof plans
const subscription = () => ({ tier, plans, date: '2026-12-27', agentUsed: 4 })
let saved: Saved[], asked: { path: string; body: { tier?: keyof typeof plans; workflow?: Workflow; count?: number; callCap?: number; inputs?: string[][] } }[], test: WorkflowTest, replies: object[]
const answer = (path: string, body: (typeof asked)[number]['body']): object | string => {
  if (path === 'info') return { name: 'Evolvio', version: '1', fake: false, projects: [{ id: 'private', name: 'Private' }], limits: plans[tier], subscription: subscription() }
  if (path === 'subscription') { tier = body.tier!; return subscription() }
  if (path === 'providers') return { providers: services.map(provider) }
  if (path === 'studio') return { vault: true, providers: services.map(provider), workloads: [{ id: 'fx_daily_reference_rate', name: 'Exchange rates', warning: '', lookups: ['date'], fields: [], examples: [{ date: '2026-01-05' }] }] }
  if (path === 'catalog') return { providers: [] }
  if (path === 'agent') return { configured: true, model: 'openai/gpt-oss-20b', standIn: 'openai/gpt-oss-120b', used: 4, limit: 300, trouble: null }
  if (path === 'workflows') return { workflows: saved }
  if (path === 'workflows/save') { const entry = { ...(body as Omit<Saved, 'updatedAt'>), updatedAt: '2026-12-27T12:00:00Z' }; saved = [entry, ...saved.filter((w) => w.id !== entry.id)]; return entry }
  if (path === 'assistant/history') return { turns: [{ prompt: 'Use the same ticker', answer: 'Prepared a session', lookup: { provider: 'yahoo-finance', symbol: 'AAPL', interval: '5m' } }] }
  if (path === 'assistant/reset') return { turns: [] }
  if (path === 'assistant/stream') return [{ type: 'step', tool: 'build_workflow', title: 'Built the workflow', detail: 'Two sources and a cache.' }, { type: 'reply', reply: replies.shift() }].map((e) => JSON.stringify(e)).join('\n')
  if (path === 'tests') {
    const items = Array.from({ length: body.count! }, (_, n) => ({ id: `2026-01-0${n + 1}`, input: { date: `2026-01-0${n + 1}` } }))
    test = { id: 't1', status: 'running', error: null, startedAt: '2026-12-27T12:00:00Z', calls: 0, callCap: body.callCap!, spend: 0, spendCap: 0, pretended: [], workflow: body.workflow!, trace: runWorkflow(body.workflow!, items, {}) }
    return test
  }
  if (path === 'tests/t1') {
    const answers: Record<string, Answer> = {}, items = test.trace.items.map(({ id, input }) => ({ id, input }))
    let trace = runWorkflow(test.workflow, items, answers)
    while (trace.missing.length) { for (const m of trace.missing) answers[answerKey(m.source, m.item)] = { ok: m.source !== 'ecb' || m.item !== '2026-01-02', values: { rate: 1.09 }, ms: 120, micros: 0, outcome: m.source === 'ecb' && m.item === '2026-01-02' ? 'no_match' : 'usable' }; trace = runWorkflow(test.workflow, items, answers) }
    return { ...test, status: 'done', calls: Object.keys(answers).length, trace }
  }
  return path.endsWith('/evaluations') ? { evaluations: [] } : {}
}
beforeEach(() => {
  saved = []; asked = []; replies = []; tier = 'free'
  HTMLDialogElement.prototype.close = function () { this.open = false }
  localStorage.setItem('evolvio.connection', JSON.stringify({ kind: 'studio' }))
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/demo/', ''), body = init?.body ? JSON.parse(String(init.body)) : {}, data = answer(path, body)
    if (init?.method === 'POST') asked.push({ path, body })
    return new Response(typeof data === 'string' ? data : JSON.stringify(data))
  })
})
const made = () => { const { workflow, quote } = compose({ services: ['ecb', 'frankfurter'], items: 5000, cache: true }, services); return { workflow: { ...workflow, name: 'Invoice rates' }, calls: quote.calls, totalMicros: quote.totalMicros, usable: quote.usable } }

it.each(['/app', '/app/guide'])('shows progress and runs one approved index lookup in %s', async path => {
  const lookup = { name: 'Yahoo Finance', title: 'S&P 500 index (^GSPC)', provider: 'yahoo-finance',
    needsKey: false, inputs: { date: 'latest', symbol: '^GSPC' }, mappingVersion: 1, spendCap: 0 }
  replies = [{ source: 'Rules', tool: 'prepare_lookup', answer: 'Ready for approval.', lookup }]
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const previous = globalThis.fetch
  const calls: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/yahoo-finance/trial')) return previous(url, init)
    calls.push(JSON.parse(init.body as string))
    await waiting
    return Response.json({ providerId: 'yahoo-finance', values: { close: 4345.34 }, sessionDate: '2024-01-03', passedChecks: true,
      outcome: 'usable', wrong: [], missing: [], cost: 0, latencyMs: 15,
      attempts: [{ at: '2024-01-03T12:00:00Z', httpStatus: null, result: 'answered', latencyMs: 15, cost: 0 }] })
  })
  const user = open(path)
  if (path === '/app') await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: /Fetch the latest S&P 500/ }))
  const approve = await screen.findByRole('button', { name: /Approve 1 lookup/ })
  expect(calls).toEqual([])
  await user.click(approve)
  expect(await screen.findByRole('progressbar', { name: /Fetching data from Yahoo/ })).toBeTruthy()
  release()
  expect(await screen.findByText('4,345.34')).toBeTruthy()
  expect(screen.getByText(/Trading date · 2024-01-03/)).toBeTruthy()
  expect(calls).toEqual([{ inputs: lookup.inputs, mappingVersion: 1, spendCap: 0, callCap: 1 }])
})

it('retains an intraday request through approval, shows timestamped bars and clears its thread', async () => {
  const lookup = { name: 'Yahoo Finance', title: 'AAPL · 5m bars · latest session', provider: 'yahoo-finance',
    needsKey: false, inputs: { date: 'latest', symbol: 'AAPL', interval: '5m' }, mappingVersion: 1, spendCap: 0 }
  replies = [{ source: 'Groq', tool: 'prepare_lookup', answer: 'Prepared an intraday session.', lookup }]
  const previous = globalThis.fetch
  const trial = vi.fn()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!url.endsWith('/yahoo-finance/trial')) return previous(url, init)
    trial(JSON.parse(init.body as string))
    return Response.json({ providerId: 'yahoo-finance', values: { close: 155.0 }, sessionDate: '2026-01-05', passedChecks: true,
      interval: '5m', bars: [{ timestamp: '2026-01-05T09:30:00-05:00', values: { close: 154.8 } }, { timestamp: '2026-01-05T09:35:00-05:00', values: { close: 155.0 } }],
      outcome: 'usable', wrong: [], missing: [], cost: 0, latencyMs: 15,
      attempts: [{ at: '2026-01-05T14:35:00Z', httpStatus: null, result: 'answered', latencyMs: 15, cost: 0 }] })
  })
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: /Get 5-minute bars/ }))
  expect(trial).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: /Approve 1 lookup/ }))
  expect(await screen.findByText('2 × 5m bars · Exchange time')).toBeTruthy()
  expect(screen.getByRole('img', { name: /Intraday closes/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Download CSV' })).toBeTruthy()
  expect(trial).toHaveBeenCalledWith({ inputs: lookup.inputs, mappingVersion: 1, spendCap: 0, callCap: 1 })
  await user.click(screen.getByText('Conversation memory'))
  expect(await screen.findByText('Use the same ticker')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Clear conversation' }))
  await waitFor(() => expect(screen.queryByText('Prepared an intraday session.')).toBeNull())
  expect(asked.find(a => a.path === 'assistant/reset')?.body).toMatchObject({ thread: 'workspace' })
})

it('switches the open workspace without discarding a Pro workflow', async () => {
  const user = open('/app/workflows')
  await user.click(await screen.findByRole('button', { name: /^Free plan/ }))
  expect(screen.getByText('$49')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Switch to Pro' }))
  expect(await screen.findByText('4 / 120 agent requests today')).toBeTruthy()
  await user.click(screen.getByText('Four-source stock prices'))
  expect(await screen.findByText('Projected cost')).toBeTruthy()
  await waitFor(() => expect(saved).toHaveLength(1))
  await user.click(screen.getByRole('button', { name: /^Pro plan/ }))
  await user.click(screen.getByRole('button', { name: 'Switch to Free' }))
  expect(await screen.findByText('View only')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Export as a file' })).toBeTruthy()
  expect(asked.filter(r => r.path === 'workflows/save')).toHaveLength(1)
  expect(asked.filter(r => r.path === 'tests')).toHaveLength(0)
})

it('opens a workflow the agent built, and only saves it then', async () => {
  replies = [{ source: 'Groq', tool: 'build_workflow', answer: 'It remembers repeats, and asks Frankfurter when the central bank has nothing.', written: true, steps: [{ tool: 'build_workflow', title: 'Built the workflow', detail: 'Two sources and a cache.' }], build: made() }]
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  expect(await screen.findByText('gpt-oss-20b on Groq')).toBeTruthy()
  expect(screen.getByText('4 of 300 shared model calls today')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /^Build a workflow for exchange rates/ }))
  expect(await screen.findByText(/^It remembers repeats/)).toBeTruthy()
  expect(screen.getByText('Planned and written by Groq. Evolvio checked every number.')).toBeTruthy()
  expect(saved).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Open on the canvas' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Invoice rates' })).toBeTruthy()
  expect(saved.map((w) => w.workflow.name)).toEqual(['Invoice rates'])
  expect(screen.getByRole('button', { name: /^Memory: Remember answers/ })).toBeTruthy()
})

it('applies an explicit agent edit directly, saves it and lets Undo restore the original', async () => {
  const { workflow } = compose({ services: ['ecb', 'frankfurter'] }, services)
  const next = compose({ services: ['ecb', 'frankfurter'], cache: true }, services).workflow
  saved = [{ id: 'wf-1', workflow, positions: {}, updatedAt: '2026-12-27T12:00:00Z' }]
  const q = price(next)
  replies = [{ source: 'Groq', tool: 'edit_graph', apply: true, answer: 'Added cache.', edits: [{ id: 'patch', title: 'Graph changes', reason: '', workflow: next, changes: changes(workflow, next), calls: q.calls, totalMicros: q.totalMicros, deltaMicros: 0, usable: q.usable }] }]
  const user = open('/app/workflows?open=wf-1')
  await screen.findByRole('switch', { name: 'Auto layout' })
  await user.click(screen.getByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: 'Add a cache in front' }))
  expect(await screen.findByText(/Applied to the canvas/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull()
  await waitFor(() => expect(saved[0].workflow.components.some(c => c.type === 'cache')).toBe(true), soon)
  await user.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(saved[0].workflow.components.some(c => c.type === 'cache')).toBe(false), soon)
  expect(asked.some(r => r.path === 'tests')).toBe(false)
})

it('keeps a manual edit when a delayed Groq change arrives', async () => {
  const { workflow } = compose({ services: ['ecb', 'frankfurter'] }, services)
  saved = [{ id: 'wf-1', workflow, positions: {}, updatedAt: '2026-12-27T12:00:00Z' }]
  const next = made()
  replies = [{ source: 'Groq', tool: 'edit_graph', apply: true, answer: 'Added cache.', edits: [{ id: 'patch', title: 'Graph changes', reason: '', ...next, changes: changes(workflow, next.workflow), deltaMicros: 0 }] }]
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const previous = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/assistant/stream')) await waiting
    return previous(url, init)
  })
  const user = open('/app/workflows?open=wf-1')
  await screen.findByRole('switch', { name: 'Auto layout' })
  await user.click(screen.getByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: 'Add a cache in front' }))
  await user.type(screen.getByDisplayValue(workflow.name), ' revised')
  release()
  expect(await screen.findByText(/editor changed/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Preview on the canvas' })).toBeNull()
  await waitFor(() => expect(saved[0].workflow.name).toBe(workflow.name + ' revised'), soon)
  expect(saved[0].workflow.components.some(c => c.type === 'cache')).toBe(false)
})

it('allows the agent to change the benchmark graph without launching an evaluation', async () => {
  replies = [{ source: 'Groq', tool: 'select_sources', apply: true, answer: 'Selected ECB.', selection: { workload: 'fx_daily_reference_rate', providers: ['ecb'] } }]
  const user = open('/app/new')
  await screen.findByText('2 of 3 connected')
  await user.click(screen.getByRole('button', { name: /^Agent/ }))
  await user.type(await screen.findByLabelText('Ask the agent'), 'Select just ECB{Enter}')
  expect(await screen.findByText('Applied to the benchmark graph')).toBeTruthy()
  expect(screen.getByText('1 of 3 connected')).toBeTruthy()
  expect(asked.find(a => a.path === 'assistant/stream')?.body).toMatchObject({ sourceGraph: { workload: 'fx_daily_reference_rate', providers: ['ecb', 'frankfurter'], inputs: 1 } })
  expect(asked.some(r => r.path.endsWith('/evaluations'))).toBe(false)
})

it('shows catalog matches with key status and fields in the agent', async () => {
  replies = [{ source: 'Rules', tool: 'search_catalog', answer: 'Found Hacker News.', matches: [{
    name: 'Hacker News', id: 'hacker-news', access: 'public', status: 'ready', workload: 'tech_news', usdPerCall: 0,
    inputs: ['story'], fields: ['title'], summary: 'Technology stories.', docs: 'https://example.org/',
  }] }]
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  await user.click(screen.getByRole('button', { name: /Find news APIs/ }))
  await user.click(await screen.findByText('Ready · No key'))
  expect(screen.getByText('Fields · title')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Documentation' }).getAttribute('href')).toBe('https://example.org/')
})

it('previews a component the agent added before anything changes, and says when the model was not used', async () => {
  const { workflow } = compose({ services: ['ecb', 'frankfurter'] }, services), next = compose({ services: ['ecb', 'frankfurter'], cache: true }, services).workflow
  saved = [{ id: 'wf-1', workflow: { ...workflow, name: 'Rates' }, positions: {}, updatedAt: '2026-12-27T12:00:00Z' }]
  const q = price(next)
  replies = [{ source: 'Rules', tool: 'build_workflow', answer: 'Added a cache.', why: 'Groq took too long to answer. Built-in rules answered instead.', written: false, steps: [], edits: [{ id: 'built', title: 'The agent’s version', reason: '', workflow: next, changes: changes(workflow, next), calls: q.calls, totalMicros: q.totalMicros, deltaMicros: 0, usable: q.usable }] }]
  const user = open('/app/workflows?open=wf-1')
  await screen.findByRole('switch', { name: 'Auto layout' })
  await user.click(screen.getByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: 'Add a cache in front' }))
  expect(await screen.findByText('Groq took too long to answer. Built-in rules answered instead.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Preview on the canvas' }))
  expect(screen.getByRole('button', { name: /^Memory: Remember answers/ }).closest('article')!.className).toContain('fresh')
  await user.click(screen.getByRole('button', { name: 'Use it' }))
  await waitFor(() => expect(saved[0].workflow.components.some((c) => c.type === 'cache')).toBe(true), soon)
  expect(saved[0].workflow.name).toBe('Rates')
})

it('approves a real test with its limit, follows it, and finds it again', async () => {
  const { workflow } = compose({ services: ['ecb', 'frankfurter'] }, services)
  saved = [{ id: 'wf-1', workflow: { ...workflow, name: 'Rates' }, positions: {}, updatedAt: '2026-12-27T12:00:00Z' }]
  const user = open('/app/workflows?open=wf-1')
  await user.click(await screen.findByRole('button', { name: 'Test' }))
  await user.click(screen.getByRole('button', { name: 'Real calls' }))
  expect(await screen.findByText(/^Asks European Central Bank and Frankfurter for real/)).toBeTruthy()
  await user.click(screen.getByRole('radio', { name: 'My own' }))
  await user.type(screen.getByLabelText(/^One to a line/), '2026-01-01{Enter}2026-01-02')
  await user.click(screen.getByRole('button', { name: 'Approve up to 4 calls, $0.00' }))
  expect(asked.find((a) => a.path === 'tests')!.body).toMatchObject({ count: 2, callCap: 4, inputs: [['2026-01-01'], ['2026-01-02']] })
  await waitFor(() => expect(screen.getByRole('region', { name: 'What happened' }).textContent).toContain('2of 2 usable'), soon)
  expect(JSON.parse(localStorage.getItem('evolvio.tests')!)).toEqual({ 'wf-1': 't1' })
  // The backup was asked for one of them.
  expect(screen.getByRole('button', { name: /^Source: Frankfurter, 1 of 1 passed/ })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /^2026-01-02/ }))
  expect(screen.getByText('Usable in 120 ms.', { exact: false })).toBeTruthy()
}, 20_000)

it('tells a drafter exactly what to fix', () => {
  const rough = { components: [{ id: 'in', type: 'input' }, { id: 'a', type: 'source', service: 'fx_daily_reference_rate' }, { id: 'b', type: 'source', service: 'frankfurter' }, { id: 'ok', type: 'check' }, { id: 'out', type: 'output' }], connections: [{ from: 'in', to: 'a' }, { from: 'in', to: 'b' }, { from: 'a', to: 'ok' }, { from: 'b', to: 'ok' }, { from: 'ok', port: 'fail', to: 'b' }] }
  const said = assemble(rough, services).problems.join(' ')
  for (const part of ['is a kind of data, not a service. Use one of ecb, frankfurter', 'To compare answers for the same items, use a vote', 'ok.pass goes nowhere']) expect(said).toContain(part)
})
