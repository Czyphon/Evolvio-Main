// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react'
import { later, open, soon } from './site.tsx'

const bar = () => document.querySelector('.graph-bar')!.textContent!
const segment = (name: string) => screen.getByRole('button', { name: `Segment ${name}` })
const ROUTE = '/app/evaluations/signup-autofill/route'

describe('wiring a route by hand', () => {
  it('measures it straight away, and freezes it when it meets the goal', async () => {
    const user = open(ROUTE)
    await screen.findByRole('button', { name: 'Freeze this route' })
    await user.click(screen.getByRole('radio', { name: 'Get the most usable' }))
    await screen.findByText(/Drag from a dot to another/)
    segment('EU').focus()
    await user.keyboard('{Enter}')
    await user.selectOptions(screen.getByLabelText('First call'), 'Ternway')
    await user.selectOptions(screen.getByLabelText('If that fails'), 'Mossbank')
    expect(bar()).toMatch(/^Your route: \d+\.\d% usable for \$[\d.]+ per 1,000/)
    expect(bar()).toMatch(/than the recommended route/)
    // Back to a goal this route reaches, then it can be frozen like any other.
    const limit = screen.getByLabelText(/^Answer 95% within/)
    await user.clear(limit)
    const aim = screen.queryByRole('button', { name: /^Aim for/ })
    if (aim) await user.click(aim)
    await user.click(await screen.findByRole('button', { name: 'Freeze my route' }))
    expect(await screen.findByText(/Version 2 is frozen/, {}, soon)).toBeTruthy()
    expect(screen.getAllByText('Ternway').length).toBeGreaterThan(0)
  })

  it('connects and disconnects a second call on the graph', async () => {
    const user = open(ROUTE)
    await screen.findByText(/Drag from a dot to another/)
    screen.getByRole('button', { name: 'Connect from APAC' }).focus()
    await user.keyboard('{Enter}')
    const inputs = screen.getAllByRole<HTMLButtonElement>('button', { name: 'Connect to Mossbank' })
    // A segment can only start with a first call.
    expect(inputs.map((b) => b.disabled).sort()).toEqual([false, true])
    await user.click(inputs.find((b) => !b.disabled)!)
    expect(bar()).toMatch(/^Your route/)
    await user.click(screen.getByRole('button', { name: /^Back to the .* route$/ }))
    expect(bar()).not.toMatch(/^Your route/)
  })

  it('tries a new API on an estimate, benchmarks it midway, and keeps the result', async () => {
    const user = open(ROUTE)
    await user.click(await screen.findByRole('button', { name: 'Add an API' }))
    await user.click(await screen.findByRole('button', { name: /^Connect a new API/ }))
    const form = await screen.findByRole('dialog', { name: 'Connect an API' })
    await user.click(await within(form).findByRole('button', { name: 'Fill in Quillgate' }))
    await user.click(within(form).getByRole('button', { name: 'Send one test call' }))
    await waitFor(() => expect(within(form).getByLabelText<HTMLInputElement>('Employees').value).toBe('organisation.people'))
    await user.click(within(form).getByRole('button', { name: 'Add provider' }))

    // It is on the canvas, and honest about knowing nothing yet.
    expect(await screen.findByText('Quillgate hasn’t been benchmarked on these inputs.')).toBeTruthy()
    segment('EU').focus()
    await user.keyboard('{Enter}')
    await user.selectOptions(screen.getByLabelText('If that fails'), 'Quillgate')
    expect(bar()).toMatch(/about \d+% usable/)
    expect(bar()).toMatch(/counts on your estimate for Quillgate/)
    expect(screen.queryByRole('button', { name: /^(Freeze my route|Keep as)/ })).toBeNull()

    screen.getByRole('button', { name: /^Second call to Quillgate/ }).focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: /^Approve 700 calls, at most \$8\.40/ }))
    expect(await screen.findByRole('progressbar', { name: 'Benchmarking Quillgate' })).toBeTruthy()
    later(30_000)
    expect(await screen.findByText(/^Benchmarked on \d+ inputs/, {}, soon)).toBeTruthy()
    expect(bar()).not.toMatch(/estimate/)

    // Its benchmark can be left out again, and brought back.
    await user.click(screen.getByRole('checkbox', { name: 'Ignore this benchmark' }))
    expect(bar()).toMatch(/counts on your estimate for Quillgate/)
    await user.click(screen.getByRole('checkbox', { name: 'Ignore this benchmark' }))
    expect(bar()).not.toMatch(/estimate/)

    // Down to two services, it can be kept. That uses what was recorded, so it is there at once.
    for (const name of ['APAC', 'EU', 'US']) {
      segment(name).focus()
      await user.keyboard('{Enter}')
      await user.selectOptions(screen.getByLabelText('First call'), 'Mossbank')
      await user.selectOptions(screen.getByLabelText('If that fails'), 'Quillgate')
    }
    const limit = screen.getByLabelText(/^Answer 95% within/)
    await user.clear(limit)
    await user.click(await screen.findByRole('button', { name: 'Keep as its own evaluation' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Signup autofill with Quillgate' }, soon)).toBeTruthy()
    await waitFor(() => expect(bar()).toMatch(/^Your route: \d+\.\d% usable/), soon)
    expect(screen.queryByText(/hasn’t been benchmarked/)).toBeNull()
  }, 40_000)
})

it('benchmarks a service from inside a workflow, then ignores the result', async () => {
  const user = open('/app/workflows')
  await user.click(await screen.findByRole('button', { name: 'New workflow' }))
  await user.click(await screen.findByRole('button', { name: /^Ternway/ }))
  expect(await screen.findByText('Ternway hasn’t been benchmarked.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /^Approve 200 calls/ }))
  expect(await screen.findByRole('progressbar', { name: 'Benchmarking Ternway' })).toBeTruthy()
  later(30_000)
  expect(await screen.findByText(/^Benchmarked on 200 inputs/, {}, soon)).toBeTruthy()
  await waitFor(() => expect(screen.queryByLabelText(/^Price for 1,000 requests/)).toBeNull())
  const measured = document.querySelector('.figures')!.textContent

  await user.click(screen.getByRole('checkbox', { name: 'Ignore this benchmark' }))
  const passes = screen.getByLabelText(/^Answers that pass/)
  await user.clear(passes)
  await user.type(passes, '50')
  expect(screen.getByText('est.')).toBeTruthy()
  await user.click(screen.getByRole('checkbox', { name: 'Ignore this benchmark' }))
  await waitFor(() => expect(screen.queryByText('est.')).toBeNull())
  expect(document.querySelector('.figures')!.textContent).toBe(measured)
}, 25_000)
