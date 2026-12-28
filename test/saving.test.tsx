// @vitest-environment jsdom
// Whatever the agent makes can be kept: before a key is there, without opening it, and right up to leaving the page.
import { screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { compose, type Service } from '../dummy/engine/assemble.ts'
import type { Evaluation, NewEvaluation, Provider } from '../src/backend/contract.ts'
import type { Saved, Workflow } from '../src/workflow/contract.ts'
import { open, soon } from './site.tsx'

const provider = (id: string, name: string, more: Partial<Provider> = {}): Provider => ({ id, name, workload: 'news', apiVersion: '1', mappingVersion: 1, endpoint: `https://${id}.example/search?q={topic}`, auth: 'header', authName: 'X-Api-Key', pricePerCall: 0, billsFailures: true, timeoutMs: 2000, mapping: { headline: 'title' }, credential: 'missing', ...more })
const field = { id: 'headline', label: 'Headline', kind: 'text' as const, required: true, compare: 'exact' as const, tolerance: 0 }
const tier = { name: 'Free', monthlyUSD: 0, providers: 3, components: 12, connections: 24, inputs: 1000, segments: 5, rehearsal: 1000, testItems: 25, agentRequests: 12, restricted: [] }
const goal = { objective: 'cost' as const, minUsable: 0.9, maxCostPer1k: null, deadlineMs: null, allowed: ['gnews', 'the-news-api'], maxCalls: 2 as const }
const wanted: NewEvaluation = { name: 'News headlines', useCase: 'News', providerIds: ['gnews', 'the-news-api'], fields: [field], acceptance: 'checks', segmentBy: null, monthlyInputs: 10_000, goal, holdoutShare: 0, splitBy: 'entity', cases: [{ id: '1', input: { topic: 'climate' }, segment: 'All', at: null, truth: null }] }
const plan = (more: object = {}) => ({
  workload: 'news', title: 'News headlines', gives: 'the newest headline about a topic', unit: 'topics', others: [], inputs: 24, setAside: 0, enough: false, waits: false, calls: 48, usd: 0, seconds: 60, monthlyInputs: 10_000, monthlyUsd: 0, target: 90, objective: 'cost', warning: '', request: wanted,
  providers: [{ id: 'gnews', name: 'GNews', about: 'News', needsKey: true, pricePerCall: 0 }, { id: 'the-news-api', name: 'The News API', about: 'News', needsKey: true, pricePerCall: 0 }], ...more,
})

let providers: Provider[], evaluations: Evaluation[], workflows: Saved[], replies: object[], asked: { path: string; body: Record<string, unknown> }[]
const freeze = (request: NewEvaluation): Evaluation => ({
  id: 'e'.repeat(32), projectId: 'private', createdAt: '2026-12-27T12:00:00Z', result: 'ready', runId: null, policies: [],
  spec: { ...request, version: 1, frozenAt: '2026-12-27T12:00:00Z', providers: request.providerIds.map((id) => providers.find((p) => p.id === id)!), segments: [{ id: 's1', label: 'All', inputs: 1, training: 1, holdout: 0 }], inputs: 1, training: 1, holdout: 0, duplicatesRemoved: 0, withoutTruth: 1, estimate: { calls: 2, usd: 0 }, preview: request.cases },
})
function answer(path: string, body: Record<string, unknown>): object | string {
  if (path === 'info') return { name: 'Built-in service', version: '1', fake: false, projects: [{ id: 'private', name: 'Private' }], limits: tier, subscription: { tier: 'free', plans: { free: tier, pro: tier }, date: '2026-12-27', agentUsed: 0 } }
  if (path === 'providers') return { providers }
  if (path === 'studio') return { vault: true, providers, workloads: [{ id: 'news', name: 'News headline search', warning: '', lookups: ['topic'], fields: [field], examples: [{ topic: 'climate' }] }] }
  if (path === 'catalog') return { providers: [] }
  if (path === 'agent') return { configured: true, model: 'm', standIn: null, used: 0, limit: 300, trouble: null }
  if (path === 'plans') return plan()
  if (path === 'workflows') return { workflows }
  if (path === 'workflows/save') { const entry = { ...(body as unknown as Omit<Saved, 'updatedAt'>), updatedAt: '2026-12-27T12:00:00Z' }; workflows = [entry, ...workflows.filter((w) => w.id !== entry.id)]; return entry }
  if (path === 'assistant/stream') return JSON.stringify({ type: 'reply', reply: replies.shift() })
  if (path.endsWith('/credential')) { const id = path.split('/')[1]; providers = providers.map((p) => (p.id === id ? { ...p, credential: 'set' } : p)); evaluations = evaluations.map((e) => ({ ...e, spec: { ...e.spec, providers: e.spec.providers.map((p) => (p.id === id ? { ...p, credential: 'set' } : p)) } })); return { saved: true } }
  if (path === 'projects/private/evaluations') {
    if (body.providerIds) { const made = freeze(body as unknown as NewEvaluation); evaluations = [made, ...evaluations]; return made }
    return { evaluations: evaluations.map((e) => ({ id: e.id, name: e.spec.name, createdAt: e.createdAt, result: e.result, headline: 'Ready', providers: e.spec.providers, inputs: 1, spend: null })) }
  }
  return evaluations.find((e) => path === 'evaluations/' + e.id) ?? {}
}
beforeEach(() => {
  providers = [provider('gnews', 'GNews'), provider('the-news-api', 'The News API')]
  evaluations = []; workflows = []; replies = []; asked = []
  HTMLDialogElement.prototype.close = function () { this.open = false }
  localStorage.setItem('evolvio.connection', JSON.stringify({ kind: 'studio' }))
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/demo/', ''), body = init?.body ? JSON.parse(String(init.body)) : {}
    if (init?.method === 'POST') asked.push({ path, body })
    const data = answer(path, body)
    return new Response(typeof data === 'string' ? data : JSON.stringify(data))
  })
})
const services: Service[] = [{ id: 'ecb', name: 'European Central Bank', workload: 'fx_daily_reference_rate', micros: 0, live: true }, { id: 'frankfurter', name: 'Frankfurter', workload: 'fx_daily_reference_rate', micros: 0, live: true }]
const built = (): { workflow: Workflow; calls: number; totalMicros: number; usable: number | null } => { const { workflow, quote } = compose({ services: ['ecb', 'frankfurter'], items: 5000 }, services); return { workflow: { ...workflow, name: 'Invoice rates' }, calls: quote.calls, totalMicros: quote.totalMicros, usable: quote.usable } }

it('saves an evaluation the agent planned before its keys are there, and runs it once they are', async () => {
  replies = [{ source: 'Rules', tool: 'draft_benchmark', answer: 'Compare GNews and The News API.', plan: plan() }]
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  await user.type(await screen.findByLabelText('Ask the agent'), 'Compare news headlines{Enter}')
  await user.click(await screen.findByRole('button', { name: 'Save this test' }))
  expect(await screen.findByRole('heading', { name: 'Saved. It needs a key before it can run' })).toBeTruthy()
  expect(evaluations).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Approve and run' })).toBeNull()
  for (const name of ['GNews', 'The News API']) {
    await user.click(await screen.findByRole('button', { name: `Enter the ${name} key` }))
    await user.type(await screen.findByLabelText('API key'), 'fixture-key')
    await user.click(screen.getByRole('button', { name: 'Save key and connect' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: `Enter the ${name} key` })).toBeNull(), soon)
  }
  expect(await screen.findByRole('button', { name: 'Approve and run' })).toBeTruthy()
  expect(asked.some((a) => a.path.endsWith('/runs'))).toBe(false)
  // The card in the chat now leads to the one that was saved, so it isn't saved twice.
  expect(screen.queryByRole('button', { name: 'Save this test' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Open the saved test' }).getAttribute('href')).toBe(`/app/evaluations/${'e'.repeat(32)}/setup`)
}, 20_000)

it('keeps a guided plan for later without a key, and only starts it with one', async () => {
  replies = [{ source: 'Rules', tool: 'draft_benchmark', answer: 'Compare them.', plan: plan() }]
  const user = open('/app/guide')
  await user.click(await screen.findByRole('button', { name: 'News about our industry' }))
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Go ahead' })).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Save for later' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'I need your go-ahead' })).toBeTruthy()
  expect(evaluations).toHaveLength(1)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Go ahead' }).disabled).toBe(true)
  expect(screen.getByRole('button', { name: 'Enter the GNews key' })).toBeTruthy()
})

it('saves a plan whose services have nothing left today', async () => {
  replies = [{ source: 'Rules', tool: 'draft_benchmark', answer: 'Compare them.', plan: plan({ waits: true, providers: plan().providers.map((p) => ({ ...p, needsKey: false })) }) }]
  const user = open('/app/guide')
  await user.click(await screen.findByRole('button', { name: 'News about our industry' }))
  expect(await screen.findByText(/Today’s allowance for one of these services is used up/)).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Go ahead' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Save for later' }))
  await waitFor(() => expect(evaluations).toHaveLength(1))
})

it('sets one up by hand with services that still need a key', async () => {
  const user = open('/app/new?workload=news&providers=gnews,the-news-api')
  expect(await screen.findByText('2 of 3 connected')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Enter the GNews key' })).toBeTruthy()
  await user.click(await screen.findByLabelText(/^I’m allowed to send these inputs/))
  await user.click(screen.getByRole('button', { name: 'Save evaluation' }))
  await waitFor(() => expect(evaluations).toHaveLength(1))
  expect(await screen.findByRole('heading', { name: 'Saved. It needs a key before it can run' })).toBeTruthy()
})

it('saves a workflow the agent built without leaving the conversation', async () => {
  replies = [{ source: 'Groq', tool: 'build_workflow', answer: 'Two sources.', written: true, steps: [], build: built() }]
  const user = open('/app')
  await user.click(await screen.findByRole('button', { name: /^Agent/ }))
  await user.click(await screen.findByRole('button', { name: /^Build a workflow for exchange rates/ }))
  await user.click(await screen.findByRole('button', { name: 'Save workflow' }))
  expect(await screen.findByText('Saved to your workflows')).toBeTruthy()
  expect(workflows.map((w) => w.workflow.name)).toEqual(['Invoice rates'])
  // Closing the panel and coming back doesn't forget that, and opening it doesn't save a second copy.
  await user.click(screen.getByRole('button', { name: 'Close the agent' }))
  await user.click(screen.getByRole('button', { name: /^Agent/ }))
  expect(screen.queryByRole('button', { name: 'Save workflow' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Open on the canvas' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Invoice rates' })).toBeTruthy()
  expect(workflows).toHaveLength(1)
})

it('keeps the last change when someone leaves straight after making it', async () => {
  workflows = [{ id: 'wf-1', workflow: built().workflow, positions: {}, updatedAt: '2026-12-27T12:00:00Z' }]
  const user = open('/app/workflows?open=wf-1')
  await user.type(await screen.findByDisplayValue('Invoice rates'), '!')
  await user.click(screen.getAllByRole('link', { name: 'Workflows' })[0])
  await waitFor(() => expect(workflows[0].workflow.name).toBe('Invoice rates!'))
  expect(asked.filter((a) => a.path === 'workflows/save')).toHaveLength(1)
})

it('saves the workflow of a finished evaluation as it is', async () => {
  localStorage.setItem('evolvio.connection', JSON.stringify({ kind: 'sample' }))
  const user = open('/app/evaluations/crm-enrichment/workflow')
  await screen.findByRole('region', { name: 'Estimate' })
  expect(screen.getByText('Not saved')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(JSON.parse(localStorage.getItem('evolvio.workflows')!)).toHaveLength(1)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true)
})
