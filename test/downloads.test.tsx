// @vitest-environment jsdom
// Every download button hands the browser a real file.

import { screen, waitFor, within } from '@testing-library/react'
import { vi } from 'vitest'
import { Workflow } from '../src/workflow/contract.ts'
import { open, soon } from './site.tsx'

let files: { name: string; type: string; text: string }[]
beforeEach(() => {
  files = []
  let made: Blob
  URL.createObjectURL = (blob) => { made = blob as Blob; return 'blob:x' }
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const name = this.download, blob = made, reader = new FileReader()
    reader.onload = () => files.push({ name, type: blob.type, text: String(reader.result) })
    reader.readAsText(blob, 'windows-1252')
  })
})
afterEach(() => { vi.restoreAllMocks() })
const file = async (name: string) => { await waitFor(() => expect(files.map((f) => f.name)).toContain(name), soon); return files.find((f) => f.name === name)! }
const isPdf = (f: { type: string; text: string }) => { expect(f.type).toBe('application/pdf'); expect(f.text.startsWith('%PDF-1.4')).toBe(true); expect(f.text).toContain('/Logo Do') }

it('downloads a report and a pipeline schematic from an evaluation', async () => {
  const user = open('/app/evaluations/crm-enrichment/evidence')
  await user.click(await screen.findByRole('button', { name: 'Pipeline schematic (PDF)' }, soon))
  isPdf(await file('crm-enrichment-pipeline.pdf'))
  await user.click(screen.getByRole('button', { name: 'Pipeline schematic (JSON)' }))
  const pipeline = JSON.parse((await file('crm-enrichment-pipeline.json')).text)
  expect(pipeline).toMatchObject({ format: 'evolvio.pipeline', made_from: { kind: 'evaluation', version: 1 } })
  // One at the top of the page, one with the other files.
  const reports = screen.getAllByRole('button', { name: 'Report (PDF)' })
  expect(reports).toHaveLength(2)
  for (const button of reports) { files = []; await user.click(button); const f = await file('crm-enrichment-report.pdf'); isPdf(f); expect(f.text).toContain('(The route holds up on unseen inputs)') }
})

it('offers the same in the plain view', async () => {
  const user = open('/app/guide/crm-enrichment')
  await user.click(await screen.findByRole('button', { name: 'Pipeline schematic (for coding agents)' }, soon))
  await file('crm-enrichment-pipeline.json')
  await user.click(screen.getByRole('button', { name: 'Report (PDF)' }))
  isPdf(await file('crm-enrichment-report.pdf'))
})

it('downloads a workflow every way it comes', async () => {
  const user = open('/app/workflows'), choose = async (name: RegExp) => { await user.click(screen.getByRole('button', { name: 'Download' })); await user.click(within(screen.getByRole('list', { name: 'Files' })).getByRole('button', { name })) }
  await user.click(await screen.findByText('Exchange rate with a backup', undefined, soon))
  await screen.findByRole('button', { name: 'Download' })
  await choose(/^Workflow \(PDF\)/)
  isPdf(await file('exchange-rate-with-a-backup-workflow.pdf'))
  await choose(/^Pipeline schematic \(PDF\)/)
  isPdf(await file('exchange-rate-with-a-backup-pipeline.pdf'))
  await choose(/^Pipeline schematic \(JSON\)/)
  const pipeline = JSON.parse((await file('exchange-rate-with-a-backup-pipeline.json')).text)
  expect(pipeline.steps.map((s: { id: string }) => s.id)).toEqual(['input', 'ecb', 'check', 'frankfurter', 'output'])
  await choose(/^Workflow \(JSON\)/)
  expect(Workflow.parse(JSON.parse((await file('exchange-rate-with-a-backup-workflow.json')).text)).components).toHaveLength(5)
})

it('closes the list again without choosing', async () => {
  const user = open('/app/workflows')
  await user.click(await screen.findByText('Exchange rate with a backup', undefined, soon))
  const button = await screen.findByRole('button', { name: 'Download' })
  await user.click(button)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('list', { name: 'Files' })).toBeNull()
  await user.click(button)
  await user.click(screen.getByRole('heading', { name: 'Exchange rate with a backup' }))
  expect(screen.queryByRole('list', { name: 'Files' })).toBeNull()
  expect(files).toEqual([])
})
