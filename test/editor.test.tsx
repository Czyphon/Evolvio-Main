// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { open, soon } from './site.tsx'

describe('the workflow editor', () => {
  const total = () => screen.getByRole('region', { name: 'Estimate' }).querySelector('.total strong')!.textContent
  it('prices a change before it is used, and undoes it', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: /^Stock prices at three intervals/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Stock prices at three intervals' })).toBeTruthy()
    expect(total()).toBe('$0.12')
    await user.click(screen.getByRole('button', { name: /^Make 30 min dataset and Daily dataset from one request/ }))
    expect(total()).toBe('$0.09')
    await user.click(screen.getByRole('button', { name: 'Keep mine' }))
    expect(total()).toBe('$0.12')
    await user.click(screen.getByRole('button', { name: /^Make 30 min dataset and Daily dataset from one request/ }))
    await user.click(screen.getByRole('button', { name: 'Use it' }))
    expect(screen.getByText(/less than when you opened it/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(total()).toBe('$0.12')
  })

  it('builds one from nothing, and finds it again later', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: 'New workflow' }))
    expect(await screen.findByText('Nothing is connected to Result.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Your own service/ }))
    expect(screen.queryByText('Nothing is connected to Result.')).toBeNull()
    const cost = screen.getByLabelText(/^Price for 1,000 requests/)
    await user.clear(cost)
    await user.type(cost, '4')
    await user.click(screen.getByRole('button', { name: 'Close details' }))
    expect(total()).toBe('$4.00')
    // Removing the only way in leaves the output unfed, and says so.
    await user.click(screen.getByRole('button', { name: 'Connection from Inputs to Your own service' }))
    await user.click(screen.getByRole('button', { name: 'Remove this connection' }))
    expect(screen.getByText('Result isn’t reached from any input.')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy(), soon)
    await user.click(screen.getAllByRole('link', { name: 'Workflows' })[0])
    expect(await screen.findByRole('link', { name: 'Untitled workflow' })).toBeTruthy()
  }, 20_000)

  it('starts from what a benchmark measured', async () => {
    const user = open('/app/evaluations/crm-enrichment/workflow')
    expect(await screen.findByRole('region', { name: 'Estimate' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Source: Larkfield/ }))
    expect(screen.getByText(/^Measured on \d+ inputs/)).toBeTruthy()
  })

  const places = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>('.graph [data-node]')].map((c) => [c.dataset.node!, `${c.style.left} ${c.style.top}`]))
  const overlaps = () => { const all = [...document.querySelectorAll<HTMLElement>('.graph [data-node]')].map((c) => ({ x: parseFloat(c.style.left), y: parseFloat(c.style.top), w: parseFloat(c.style.width), h: parseFloat(c.style.height) })); return all.some((a, i) => all.some((b, k) => k > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)) }
  it('keeps every card where it is once auto layout is off', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: /^Exchange rate with a backup/ }))
    const auto = await screen.findByRole('switch', { name: 'Auto layout' }), before = places()
    expect([auto.getAttribute('aria-checked'), screen.queryByRole('button', { name: 'Tidy up' })]).toEqual(['true', null])
    await user.click(auto)
    expect([auto.getAttribute('aria-checked'), places()]).toEqual(['false', before])
    await user.click(screen.getByRole('button', { name: 'Add component' }))
    await user.click(screen.getByRole('button', { name: /^Remember answers/ }))
    await user.click(screen.getByRole('button', { name: /^Note/ }))
    const { cache, note, ...rest } = places()
    expect(rest).toEqual(before)
    expect([!!cache, !!note, overlaps()]).toEqual([true, true, false])
    // Taking one away and undoing it doesn't move anything either.
    await user.click(screen.getByRole('button', { name: /^Source: Frankfurter/ }))
    await user.click(screen.getByRole('button', { name: 'Remove this component' }))
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(places()).toEqual({ ...before, cache, note })
    // It is remembered with the workflow, and for the next new one.
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy(), soon)
    const [saved] = JSON.parse(localStorage.getItem('evolvio.workflows')!)
    expect([saved.locked, Object.keys(saved.positions).length]).toEqual([true, 7])
    await user.click(screen.getByRole('button', { name: 'Tidy up' }))
    expect(screen.getByRole('switch', { name: 'Auto layout' }).getAttribute('aria-checked')).toBe('false')
    await user.click(screen.getByRole('switch', { name: 'Auto layout' }))
    expect(overlaps()).toBe(false)
    await waitFor(() => expect(JSON.parse(localStorage.getItem('evolvio.workflows')!)[0]).toMatchObject({ locked: false, positions: {} }), soon)
  }, 20_000)

  it('turns auto layout off when a card is moved by hand', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: /^Exchange rate with a backup/ }))
    const before = places()
    screen.getByRole('button', { name: /^Source: Frankfurter/ }).focus()
    await user.keyboard('{ArrowDown}')
    const { frankfurter, ...rest } = places()
    expect(screen.getByRole('switch', { name: 'Auto layout' }).getAttribute('aria-checked')).toBe('false')
    expect(rest).toEqual(Object.fromEntries(Object.entries(before).filter(([k]) => k !== 'frankfurter')))
    expect(frankfurter).not.toBe(before.frankfurter)
  })

  it('has every kind of component, each with its own settings and ports', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: 'New workflow' }))
    await screen.findByRole('switch', { name: 'Auto layout' })
    for (const [name, setting] of [['Only what’s needed', /^Items it keeps/], ['Remember answers', /^Already known/], ['Limit', /^Items a run, at most/], ['Split', /^First share/], ['Compare answers', /^How often they agree/], ['Ask a person', /^They can answer/], ['Note', /^Text/]] as const) {
      await user.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }))
      expect(screen.getByLabelText(setting)).toBeTruthy()
    }
    for (const port of ['Remember answers, known', 'Remember answers, new', 'Split, first share', 'Compare answers, differ', 'Limit, over']) expect(screen.getByRole('button', { name: `Connect from ${port}` })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Connect from Note/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close details' }))
  }, 20_000)

  it('rehearses a workflow, shows the way one item went, and says when it is out of date', async () => {
    const user = open('/app/workflows')
    await user.click(await screen.findByRole('button', { name: /^Exchange rate with a backup/ }))
    await user.click(await screen.findByRole('button', { name: 'Test' }))
    // The sample data has nobody to call, so there is nothing to choose.
    expect(screen.queryByRole('button', { name: 'Real calls' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Rehearse' }))
    const happened = screen.getByRole('region', { name: 'What happened' })
    expect(happened.querySelector('.total')!.textContent).toMatch(/^(9\d|100)of 100 usable$/)
    expect(screen.getByRole('button', { name: /^Source: European Central Bank, \d+ of 100 passed/ })).toBeTruthy()
    // One that needed the backup.
    await user.click(screen.getAllByRole('button', { name: /^Item \d+\s?Frankfurter/ })[0])
    // Input → ECB → check → Frankfurter → output. The check's pass wire stays dark.
    expect(document.querySelectorAll('.wire.lit').length).toBe(4)
    await user.click(screen.getByRole('button', { name: /^Source: Frankfurter/ }))
    await user.click(screen.getByRole('button', { name: 'Remove this component' }))
    expect(screen.getByText('The workflow has changed since this test.')).toBeTruthy()
    expect(document.querySelectorAll('.wire.lit').length).toBe(0)
  }, 20_000)

  it('replays what the benchmark recorded through a wiring', async () => {
    const user = open('/app/evaluations/crm-enrichment/workflow')
    await screen.findByRole('region', { name: 'Estimate' })
    await user.click(screen.getByRole('button', { name: 'Test' }))
    expect(await screen.findByText(/^Sends recorded inputs through this wiring/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Rehearse' }))
    expect(await screen.findByText(/gave the answers the benchmark recorded/)).toBeTruthy()
    // The same inputs and the same answers can only come to the same share.
    const rows = [...document.querySelectorAll('.versus > div')].map((r) => [...r.children].map((c) => c.textContent)), [, saw, expected] = rows.find((r) => r[0] === 'Usable')!
    expect(Math.abs(parseFloat(saw!) - parseFloat(expected!))).toBeLessThan(6)
  }, 20_000)
})
