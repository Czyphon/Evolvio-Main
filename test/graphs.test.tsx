// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { vi } from 'vitest'
import type { End, GraphEdge, GraphNode, Point } from '../src/graph/arrange.ts'
import { DRAG_TYPE, Graph, type Picked } from '../src/graph/Graph.tsx'

const nodes: GraphNode[] = [
  { id: 'in', kind: 'input', title: 'Symbols', icon: null, outputs: [{ id: 'items' }] },
  { id: 'api', kind: 'source', title: 'Prices API', icon: null, inputs: [{ id: 'in' }], outputs: [{ id: 'pass', label: 'Passes', value: '8' }, { id: 'fail', label: 'Fails', value: '2' }] },
  { id: 'out', kind: 'output', title: 'Daily prices', icon: null, inputs: [{ id: 'in' }] },
]
const wired: GraphEdge[] = [{ id: 'a', from: 'in', out: 'items', to: 'api', in: 'in' }]
const spies = () => ({ onConnect: vi.fn<(a: End, b: End) => void>(), onRemove: vi.fn<(p: Picked) => void>(), onAdd: vi.fn<(what: string, at: Point) => void>() })
function Editor({ onConnect, onRemove, onAdd, refuse }: ReturnType<typeof spies> & { refuse?: (a: End, b: End) => string | undefined }) {
  const [positions, setPositions] = useState<Record<string, Point>>({}), [picked, pick] = useState<Picked>()
  return <Graph label="A workflow" nodes={nodes} edges={wired} positions={positions} onMove={(id, to) => setPositions({ ...positions, [id]: to })} onTidy={() => setPositions({})} picked={picked} onPick={pick} refuse={refuse} onConnect={onConnect} onRemove={onRemove} onAdd={onAdd} />
}
const card = (name: string) => screen.getByText(name).closest('article')!
// jsdom only knows pointers it made itself.
beforeEach(() => { Element.prototype.setPointerCapture = () => {} })
afterEach(cleanup)

it('moves components with the keyboard, and tidies them again', async () => {
  const s = spies(), user = userEvent.setup()
  render(<Editor {...s} />)
  const start = card('Prices API').style.left
  screen.getByRole('button', { name: 'Prices API' }).focus()
  await user.keyboard('{ArrowRight}{Shift>}{ArrowDown}{/Shift}')
  expect(parseInt(card('Prices API').style.left)).toBe(parseInt(start) + 8)
  await user.click(screen.getByRole('button', { name: 'Tidy up' }))
  expect(card('Prices API').style.left).toBe(start)
  expect(s.onConnect).not.toHaveBeenCalled()
})

it('connects from a named port, and only offers ports that fit', async () => {
  const s = spies(), user = userEvent.setup(), refuse = (_: End, to: End) => (to.node === 'out' ? undefined : 'Items have to go through a source first.')
  render(<Editor {...s} refuse={refuse} />)
  screen.getByRole('button', { name: 'Connect from Prices API, fails' }).focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect to Prices API' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Connect to Daily prices' }))
  expect(s.onConnect).toHaveBeenCalledExactlyOnceWith({ node: 'api', port: 'fail' }, { node: 'out', port: 'in' })
  // Escape gives up without connecting.
  screen.getByRole('button', { name: 'Connect from Symbols' }).focus()
  await user.keyboard('{Enter}{Escape}')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect to Daily prices' }).disabled).toBe(true)
})

it('selects and removes a connection like any other part', async () => {
  const s = spies(), user = userEvent.setup()
  render(<Editor {...s} />)
  await user.click(screen.getByRole('button', { name: 'Connection from Symbols to Prices API' }))
  await user.click(screen.getByRole('button', { name: 'Remove the connection from Symbols to Prices API' }))
  expect(s.onRemove).toHaveBeenLastCalledWith({ edge: 'a' })
  screen.getByRole('button', { name: 'Daily prices' }).focus()
  await user.keyboard('{Enter}{Delete}')
  expect(s.onRemove).toHaveBeenLastCalledWith({ node: 'out' })
})

it('drags a wire from port to port', () => {
  const s = spies()
  render(<Editor {...s} />)
  const graph = screen.getByRole('group', { name: 'A workflow' }), scale = Number(/scale\(([\d.]+)\)/.exec(graph.querySelector<HTMLElement>('.graph-plane')!.style.transform)![1])
  const [x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(graph.querySelector<HTMLElement>('.graph-plane')!.style.transform)!.slice(1).map(Number), out = card('Daily prices')
  const at = { clientX: x + (parseInt(out.style.left) + 6) * scale, clientY: y + (parseInt(out.style.top) + 27) * scale }
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Connect from Prices API, passes' }), { button: 0, clientX: 0, clientY: 0 })
  fireEvent.pointerMove(graph, at)
  expect(screen.getByText('Connect to Daily prices')).toBeTruthy()
  fireEvent.pointerUp(graph, at)
  expect(s.onConnect).toHaveBeenCalledExactlyOnceWith({ node: 'api', port: 'pass' }, { node: 'out', port: 'in' })
})

it('takes a component dropped from a palette', () => {
  const s = spies()
  render(<Editor {...s} />)
  const data = { types: [DRAG_TYPE], getData: () => 'new part' }
  fireEvent.drop(screen.getByRole('group', { name: 'A workflow' }), { dataTransfer: data, clientX: 300, clientY: 200 })
  expect(s.onAdd).toHaveBeenCalledWith('new part', expect.objectContaining({ x: expect.any(Number) }), expect.objectContaining({ in: { x: 0, y: 0 } }))
})
