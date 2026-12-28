// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import type { Provider } from '../src/backend/contract.ts'
import { EquityApproval, EquityResults, EquitySettings, exportSeries, withEquity } from '../src/workflow/EquityPanel.tsx'
import { Workflow, type Series, type WorkflowTest } from '../src/workflow/contract.ts'
import { alike, type Tests } from '../src/workflow/TestPanel.tsx'
import { price } from '../dummy/engine/workflow.ts'

const symbols = ['NVDA', 'AAPL', 'MSFT', 'ORCL']
const e = { symbols, start: '2026-12-23', interval: '5m', derive: ['1d'], reconcileDaily: true }
const live = ['yahoo-finance', 'alpaca'].map((id, i) => ({ id, name: id, intervals: i ? ['5m', '7m', '1d'] : ['5m', '1d'], credential: i ? 'missing' : 'not_needed', pricePerCall: 0.01 })) as Provider[]
const graph = Workflow.parse({ name: 'Stocks', schemaVersion: 2, per: 'run', evidence: null, note: '',
  components: [{ id: 'in', name: 'Tickers', type: 'input', items: 1 }, { id: 'out', name: 'Bars', type: 'output', takes: [] },
    ...live.map(p => ({ id: p.id, type: 'source', name: p.name, provider: p.id, unitMicros: 10000, perItem: 1, passRate: 1, gives: [] }))],
  connections: live.flatMap(p => [{ from: 'in', port: 'items', to: p.id }, { from: p.id, port: 'data', to: 'out' }]) })

it('retains ticker settings, refreshes quotes, and approves only connected sources with comparison costs', async () => {
  const workflow = Workflow.parse(withEquity(graph, e))
  expect(price(workflow).calls).toBe(16)
  expect(alike(workflow, withEquity(graph, { ...e, interval: '1d' }))).toBe(false)
  const start = vi.fn()
  render(<EquityApproval workflow={workflow} live={live} tests={{ start } as unknown as Tests} />)
  expect(screen.getByText(/Skipped until connected/).textContent).toContain('alpaca')
  expect(start).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /Approve up to 8 calls/ }))
  expect(start).toHaveBeenCalledWith(4, 8, .08, undefined, undefined)
})

it('edits dates and symbols in the graph and restricts the selector to common intervals', async () => {
  const edit = vi.fn(), user = userEvent.setup()
  render(<EquitySettings workflow={graph} live={live} edit={edit} />)
  await user.click(screen.getByText('Set tickers and bars'))
  await user.type(screen.getByLabelText('Tickers'), 'NVDA, aapl, MSFT, ORCL')
  expect(screen.queryByRole('option', { name: '7m' })).toBeNull()
  await user.click(screen.getByLabelText('Latest session'))
  await user.type(screen.getByLabelText('Start date'), '2026-12-23')
  await user.click(screen.getByLabelText('Compare with native daily bars'))
  await user.click(screen.getByText('Apply settings'))
  expect(edit.mock.calls[0][0].equity).toMatchObject(e)
})

it('displays partial series, native deltas and timestamped CSV for each origin', async () => {
  const bar = { timestamp: '2026-12-23T09:30:00-05:00', values: { open: 10, high: 12, low: 8, close: 11, volume: 300 } }
  const s: Series = { symbol: 'AAPL', provider: 'alpaca', warnings: ['Missing session'], outcome: 'partial', interval: '5m',
    latencyMs: 1, bars: [bar], derived: { '1d': [bar] }, comparisons: [{ date: '2026-12-23', native: bar.values, delta: { ...bar.values, close: -1 } }] }
  render(<EquityResults test={{ series: [s] } as WorkflowTest} />)
  await userEvent.click(screen.getByText('AAPL'))
  expect(await screen.findByText('Missing session')).toBeTruthy()
  expect(screen.getByText('2026-12-23 · Derived minus native')).toBeTruthy()
  expect(exportSeries([s])).toContain('AAPL,alpaca,derived minus native,1d,2026-12-23,10,12,8,-1,300,partial')
})
