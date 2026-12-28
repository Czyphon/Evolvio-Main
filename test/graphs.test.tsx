// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { WorkflowCanvas, useGraphLayout } from '../src/workflow/WorkflowCanvas.tsx'
import { connections } from '../src/workflow/connections.ts'
import type { Estimate, BenchmarkDraft } from '../src/workflow/contract.ts'

const nodes: Estimate['nodes'] = [
  { id: 'rollup', label: 'Derive prices', kind: 'transform', row: 1, column: 0, detail: 'From ticks', active: true },
  { id: 'daily', label: 'Daily prices', kind: 'output', row: 1, column: 2, detail: 'Closing price', active: true },
]
const estimate = { nodes, edges: [{ source: 'rollup', target: 'daily', label: '' }] }
function Canvas({ connect }: { connect: (from: string, to: string) => void }) {
  const layout = useGraphLayout('test')
  return <WorkflowCanvas estimate={estimate} layout={layout} hint="Connect"
    targets={id => id === 'rollup' ? ['daily'] : []} onConnect={connect} />
}
afterEach(() => { cleanup(); sessionStorage.clear() })

it('keeps layout movement separate from wiring and restores it across visits', () => {
  const connect = vi.fn()
  const view = render(<Canvas connect={connect} />)
  const card = () => screen.getByText('Derive prices').closest('article')!
  const start = card().style.left
  fireEvent.keyDown(screen.getByRole('button', { name: 'Move Derive prices' }), { key: 'ArrowRight' })
  const moved = card().style.left
  expect(moved).not.toBe(start)
  view.unmount()
  render(<Canvas connect={connect} />)
  expect(card().style.left).toBe(moved)
  fireEvent.click(screen.getByText('Reset layout'))
  expect(card().style.left).toBe(start)
  expect(connect).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Connect from Derive prices' }))
  fireEvent.click(screen.getByRole('button', { name: 'Connect to Daily prices' }))
  expect(connect).toHaveBeenCalledWith('rollup', 'daily')
})

it('offers only compatible intervals and connects the shared five-minute source', () => {
  const choices = connections({ kind: 'equity', five: true, thirty: 'native', daily: 'native',
    symbols: 10, sessions: 20, unitMicros: 10, fiveProvider: 'alpaca', thirtyProvider: 'alpaca', dailyProvider: 'google-finance' })
  expect(Object.keys(choices['daily-api'])).toEqual(['daily'])
  expect(choices.rollup.daily).toMatchObject({ daily: 'rollup', thirty: 'native' })
  expect(choices['five-api'].thirty).toMatchObject({ daily: 'native', thirty: 'rollup' })
})

it('only allows fallback wiring backed by a measured recovery pair', () => {
  const draft: BenchmarkDraft = { kind: 'benchmark', runId: 'id', inputs: 100, sampleSize: 10,
    providers: ['first','second','third'].map(id => ({ id, name:id, passed:8, usable:8, calls:10, spendMicros:0 })),
    recovery: [{first:'first', then:'second', usable:1}], primary:'first', fallback:null }
  const choices = connections(draft)
  expect(choices['api-1'].output).toMatchObject({ primary: 'first', fallback: 'second' })
  expect(choices['api-2'].output).toBeUndefined()
  expect(choices['api-2'].check).toMatchObject({ primary: 'third', fallback: null })
})
