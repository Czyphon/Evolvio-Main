// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { later, open, soon } from './site.tsx'

describe('the Guided view', () => {
  it('shows a finished test in plain words, with the way to hand it over', async () => {
    open('/app/guide/crm-enrichment')
    expect(await screen.findByRole('heading', { level: 1, name: 'The best choice depends on the region' })).toBeTruthy()
    expect(await screen.findByText(/It worked on examples I hadn’t used before: right 94 out of 100/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy the instructions' })).toBeTruthy()
    expect(document.querySelector('.guide')!.textContent).not.toMatch(/p95|segment|holdout|benchmark|JSON/i)
  })

  it('says so when an answer did not hold up, and offers nothing to build', async () => {
    open('/app/guide/new-company-alerts')
    expect(await screen.findByRole('heading', { level: 1, name: 'My answer didn’t hold up' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy the instructions' })).toBeNull()
  })

  it('never finishes a technical evaluation just because someone looked at it', async () => {
    const user = open('/app/guide/signup-autofill')
    const check = await screen.findByRole('button', { name: 'Double-check it' })
    expect(screen.queryByText(/It worked on examples/)).toBeNull()
    await user.click(check)
    expect(await screen.findByText(/examples I hadn’t used before/, {}, soon)).toBeTruthy()
  })

  it('lets a person accept a lower bar when nothing reaches theirs', async () => {
    const user = open('/app/guide/credit-checks')
    expect(await screen.findByRole('heading', { level: 1, name: 'None of them is good enough yet' })).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: 'That’s good enough for me' }))
    expect(await screen.findByText(/examples I hadn’t used before/, {}, soon)).toBeTruthy()
  })

  it('goes from a go-ahead to a double-checked answer by itself', async () => {
    const user = open('/app/guide/lead-scoring')
    await user.click(await screen.findByRole('button', { name: 'Go ahead' }))
    expect(await screen.findByRole('progressbar')).toBeTruthy()
    later(60_000)
    expect(await screen.findByText(/examples I hadn’t used before/, {}, soon)).toBeTruthy()
  }, 30_000)

  it('refuses to guess from too little', async () => {
    open('/app/guide/apac-pilot')
    expect(await screen.findByRole('heading', { level: 1, name: 'I couldn’t test enough to be sure' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Plan a bigger test' })).toBeTruthy()
  })
})
