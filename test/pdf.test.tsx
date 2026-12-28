// The PDFs are made without a library, so these read the finished files back the way a viewer would.

import { readFileSync } from 'node:fs'
import { compose } from '../dummy/engine/assemble.ts'
import { price } from '../dummy/engine/workflow.ts'
import type { Evaluation, Policy, Provider, Run } from '../src/backend/contract.ts'
import { createSampleBackend } from '../src/backend/sample.ts'
import { arrange } from '../src/graph/arrange.ts'
import { Doc } from '../src/pdf/doc.ts'
import { LOGO } from '../src/pdf/logo.ts'
import { encode, Pdf, widthOf, wrap } from '../src/pdf/pdf.ts'
import { reportPdf, schematicPdf, workflowPdf } from '../src/pdf/reports.ts'
import { policySchematic, workflowSchematic, type Schematic } from '../src/schematic.ts'
import { keysOf, SERVICES } from '../src/services.ts'
import type { Workflow } from '../src/workflow/contract.ts'
import { TEMPLATES } from '../src/workflow/templates.ts'
import { toGraph } from '../src/workflow/view.tsx'

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
const backend = createSampleBackend({ now: () => Date.parse('2026-12-27T12:00:00Z'), storage: memory() })

/** Follows the table at the end of the file, as a viewer does, and picks out what is on each page. */
function open(bytes: Uint8Array) {
  const file = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  expect(file.startsWith('%PDF-1.4')).toBe(true)
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)![1]), size = Number(/^xref\n0 (\d+)\n/.exec(file.slice(table))![1])
  const objects = Array.from({ length: size - 1 }, (_, i) => {
    const line = file.slice(table).split('\n')[3 + i], at = Number(line.slice(0, 10)), head = `${i + 1} 0 obj\n`
    expect(file.slice(at, at + head.length)).toBe(head)
    return file.slice(at + head.length, file.indexOf('\nendobj', at))
  })
  for (const o of objects) { const m = /\/Length (\d+) >>\nstream\n/.exec(o); if (m) expect(o.slice(m.index + m[0].length, o.lastIndexOf('\nendstream'))).toHaveLength(Number(m[1])) }
  const pages = objects.filter((o) => o.startsWith('<< /Type /Page ')).map((o) => ({ ops: objects[Number(/\/Contents (\d+)/.exec(o)![1]) - 1], box: /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(o)!.slice(1).map(Number) }))
  const words = (ops: string) => [...ops.matchAll(/\((.*?[^\\]|)\) Tj/g)].map((m) => m[1].replace(/\\(.)/g, '$1').replace(/[\x80-\x9f]/g, (c) => new TextDecoder('windows-1252').decode(Uint8Array.of(c.charCodeAt(0))))).join(' ')
  return { file, pages, text: pages.map((p) => words(p.ops)).join(' ') }
}
/** Every page has the logo, and nothing is written off its edge. */
function sound(bytes: Uint8Array) {
  const pdf = open(bytes)
  for (const { ops, box } of pdf.pages) {
    expect(ops).toContain('/Logo Do')
    for (const m of ops.matchAll(/ Tf .*? rg (-?[\d.]+) (-?[\d.]+) Td/g)) { expect(Number(m[1])).toBeGreaterThanOrEqual(0); expect(Number(m[1])).toBeLessThan(box[0]); expect(Number(m[2])).toBeGreaterThan(20); expect(Number(m[2])).toBeLessThan(box[1]) }
  }
  return pdf
}

describe('the PDF writer', () => {
  it('draws the same logo as the site', () => {
    const svg = readFileSync('public/logo-dark.svg', 'utf8'), has = (d: string) => expect(svg.replace(/\s+/g, ' ')).toContain(d)
    expect(svg).toContain(`viewBox="${LOGO.view.join(' ')}"`)
    for (const s of [...LOGO.ribbons, ...LOGO.letters]) has(s.d)
    for (const [x, y, r] of [...LOGO.beads.at, ...LOGO.rings.at]) expect(svg).toMatch(new RegExp(`cx="${x}"[^>]*cy="${y}"[^>]*r="${r}"`))
    for (const { stops } of Object.values(LOGO.shades)) for (const [, color] of stops) has(color)
  })

  it('keeps every letter it can, and never breaks the file on one it can’t', () => {
    expect(encode('“Zoë” – €5…')).toBe('\x93Zo\xeb\x94 \x96 \x805\x85')
    expect(encode('Łódź 漢 → ≥')).toBe('?\xf3dz ? > >=')
    const pdf = new Pdf()
    pdf.page().text('a) \\ (b', 10, 20)
    expect(open(pdf.bytes('漢字 (test)')).text).toBe('a) \\ (b')
  })

  it('breaks lines that don’t fit, even without a space', () => {
    const url = `https://example.com/${'long-path/'.repeat(20)}?a={b}`
    for (const line of wrap(`GET ${url}`, 'mono', 8, 200)) expect(widthOf(line, 'mono', 8)).toBeLessThanOrEqual(200)
    expect(wrap(url, 'mono', 8, 200).join('')).toBe(url)
    expect(wrap('one two', 'regular', 10, 1000)).toEqual(['one two'])
  })

  it('carries a long table over several pages, with its headings on each', () => {
    const doc = new Doc('Long', 'Test')
    doc.table([{ head: 'Heading', share: 1 }, { head: 'Other', share: 2 }], Array.from({ length: 120 }, (_, i) => [`Row ${i}.`, 'word '.repeat(i === 60 ? 2500 : 30)]))
    const { pages, text } = sound(doc.bytes())
    expect(pages.length).toBeGreaterThan(4)
    expect(text.match(/Heading/g)).toHaveLength(pages.length)
    for (let i = 0; i < 120; i++) expect(text).toContain(`Row ${i}.`)
    expect(text.match(/word/g)).toHaveLength(119 * 30 + 2500)
  })
})

describe.each(['crm-enrichment', 'new-company-alerts'])('the report and schematic for %s', (id) => {
  let evaluation: Evaluation, run: Run, policy: Policy
  beforeAll(async () => { evaluation = await backend.getEvaluation(id); run = await backend.getRun(evaluation.runId!); policy = await backend.getPolicy(evaluation.policies[0].id) })

  it('reports what the page shows, and that the answers were made up', () => {
    const { text, file } = sound(reportPdf(evaluation, run, policy))
    expect(text).toContain(evaluation.spec.name)
    expect(text).toContain('Made up.')
    expect(text).toContain('Evolvio has not sent any live traffic')
    for (const p of evaluation.spec.providers) expect(text).toContain(p.name)
    for (const m of run.benchmark!.providers) expect(text).toContain(`${((m.usable.count / m.usable.of) * 100).toFixed(1)}%`)
    expect(text).not.toMatch(/certified|undefined|NaN|\[object/i)
    expect(file).not.toContain('fake-key')
  })

  it('reports a run that has no route yet', () => {
    expect(sound(reportPdf(evaluation, run, null)).text).toContain('No route has been frozen')
  })

  it('describes the frozen route step by step', () => {
    const s = policySchematic(evaluation, run, policy), byId = new Map(s.steps.map((x) => [x.id, x]))
    whole(s)
    // Following the steps gives the same order of services as the policy file.
    const follow = (segment: string | null) => {
      const asked: string[] = []
      let at = 'input'
      while (at !== 'none' && at !== 'result') {
        const step = byId.get(at)!
        if (step.service) asked.push(step.service)
        const next = step.type === 'choose' ? step.next.find((n) => (segment === null ? n.when.includes('anything else') : n.when.includes(`“${segment}”`)))! : step.next.find((n) => n.port === 'fail') ?? step.next[0]
        at = next.to[0]
      }
      return asked
    }
    const { segment_rules, default_route } = policy.document, ids = (r: { primary: string; fallback: string | null }) => [r.primary, r.fallback].filter(Boolean)
    for (const r of segment_rules) expect(follow(r.predicate.equals)).toEqual(ids(r))
    if (byId.has('choose')) expect(follow(null)).toEqual(ids(default_route))
    expect(s.open_questions.join(' ')).toContain('made up')
    // The columns are named, but nobody's data is in a file that is meant to be passed on.
    const text = JSON.stringify(s)
    for (const c of evaluation.spec.preview) for (const [column, value] of Object.entries(c.input)) { if (column !== evaluation.spec.segmentBy) expect(text).not.toContain(value) }
  })

  it('says the same in the PDF as in the JSON', () => {
    const s = policySchematic(evaluation, run, policy), { text } = sound(schematicPdf(s)), flat = text.replace(/\s+/g, '')
    const has = (part: string) => expect(flat).toContain(encoded(part))
    for (const x of s.steps) { has(x.name); has(x.does) }
    for (const v of s.services) { has(v.name); if (v.request && 'url' in v.request) has(v.request.url); for (const k of v.auth) has(k.environment_variable); for (const [f, path] of Object.entries(v.response!.fields)) has(`${f}=${path}`) }
    for (const line of [...s.rules, ...s.tests, ...s.open_questions, ...s.how_to_use]) has(line)
  })
})
/** What a text looks like once it is in a PDF, without the spaces that line breaks add or take. */
const encoded = (text: string) => encode(text).replace(/[\x80-\x9f]/g, (c) => new TextDecoder('windows-1252').decode(Uint8Array.of(c.charCodeAt(0)))).replace(/\s+/g, '')

/** Every step leads somewhere that exists, or says what happens instead. */
function whole(s: Schematic) {
  const ids = new Set(s.steps.map((x) => x.id)), order = new Map(s.steps.map((x) => [x.id, x.order]))
  expect(ids.size).toBe(s.steps.length)
  for (const step of s.steps) {
    for (const n of step.next) { expect(n.to.length > 0 || !!n.otherwise).toBe(true); for (const to of n.to) { expect(ids.has(to)).toBe(true); expect(order.get(to)!).toBeGreaterThan(step.order) } }
    if (step.service) expect(s.services.map((v) => v.id)).toContain(step.service)
  }
  expect(JSON.parse(JSON.stringify(s))).toEqual(s)
  expect(JSON.stringify(s)).not.toMatch(/fake-key|undefined|NaN/)
}

const every: Workflow = {
  schemaVersion: 2, name: 'Everything “at once” – 漢', per: 'day', evidence: null, note: '',
  components: [
    { id: 'in', name: 'In', type: 'input', items: 5000 }, { id: 'note', name: 'Remember the weekend', type: 'note' }, { id: 'filter', name: 'Only EU', type: 'filter', keepRate: 0.5, test: { field: 'region', is: 'equal', value: 'EU' } },
    { id: 'cache', name: 'Memory', type: 'cache', hitRate: 0.2 }, { id: 'limit', name: 'Cap', type: 'limit', max: 1000 }, { id: 'split', name: 'Halves', type: 'split', share: 0.5 },
    { id: 'a', name: 'Known service', type: 'source', provider: 'kraken', gives: ['Crypto price'], perItem: 1, unitMicros: 200, passRate: 0.9 }, { id: 'b', name: 'My own service', type: 'source', provider: '', gives: ['Crypto price'], perItem: 2, unitMicros: 100, passRate: 0.8 },
    { id: 'vote', name: 'Agree', type: 'vote', agreeRate: 0.9 }, { id: 'review', name: 'Ask someone', type: 'review', unitMicros: 500_000, passRate: 1 }, { id: 'merge', name: 'Join', type: 'merge' }, { id: 'check', name: 'Check', type: 'check', rule: '' },
    { id: 'work', name: 'Round it', type: 'transform', takes: [], gives: ['Rounded price'], unitMicros: 0 }, { id: 'out', name: 'Out', type: 'output', takes: ['Rounded price'] }, { id: 'loose', name: 'Loose end', type: 'merge' },
  ],
  connections: [
    { from: 'in', port: 'items', to: 'filter' }, { from: 'filter', port: 'items', to: 'cache' }, { from: 'cache', port: 'miss', to: 'limit' }, { from: 'cache', port: 'hit', to: 'work' }, { from: 'limit', port: 'items', to: 'a' }, { from: 'limit', port: 'items', to: 'b' }, { from: 'limit', port: 'over', to: 'split' }, { from: 'split', port: 'a', to: 'review' },
    { from: 'a', port: 'data', to: 'vote' }, { from: 'b', port: 'data', to: 'vote' }, { from: 'vote', port: 'pass', to: 'check' }, { from: 'vote', port: 'fail', to: 'review' }, { from: 'review', port: 'data', to: 'check' }, { from: 'check', port: 'pass', to: 'work' }, { from: 'work', port: 'data', to: 'out' },
  ],
}
const kraken: Provider = { id: 'kraken', name: 'Kraken', endpoint: 'https://api.kraken.com/0/public/Ticker?pair={asset}USD', auth: 'none', authName: '', pricePerCall: 0, billsFailures: true, timeoutMs: 12000, mapping: { price: 'c.0' }, mappingVersion: 1, apiVersion: 'catalog-v1', credential: 'not_needed' }

describe('a workflow', () => {
  it.each([...TEMPLATES.map((t) => t.workflow), every, { ...every, components: [], connections: [] }].map((w) => [w.name, w] as const))('%s becomes a PDF and a schematic', (_, w) => {
    const { text } = sound(workflowPdf(w, price(w))), s = workflowSchematic(w, { providers: [kraken] })
    for (const c of w.components) expect(text.replace(/\s+/g, '')).toContain(encoded(c.name))
    expect(text).not.toMatch(/undefined|NaN|\[object/)
    whole(s)
    expect(sound(schematicPdf(s)).text).not.toMatch(/undefined|NaN|\[object/)
  })

  it('says what is missing instead of making it up', () => {
    const s = workflowSchematic(every, { providers: [kraken] }), open = s.open_questions.join('\n')
    expect(open).toContain('How is My own service called?')
    expect(open).toContain('What exactly does “Check” check?')
    expect(open).toContain('How exactly does “Round it” work out Rounded price?')
    expect(open).toContain('How long does an answer in “Memory” stay valid?')
    expect(open).toContain('“Join” and “Loose end” aren’t on a way from an input to an output')
    expect(s.steps.find((x) => x.id === 'check')!.next.find((n) => n.port === 'fail')).toMatchObject({ to: [], otherwise: expect.stringContaining('ends without an answer') })
    expect(s.notes).toEqual(['Remember the weekend'])
    expect(s.services.find((v) => v.id === 'kraken')).toMatchObject({ request: { method: 'GET', url: kraken.endpoint, inputs: ['asset'] }, response: { fields: { price: 'c.0' } }, auth: [] })
    expect(s.services.find((v) => v.id === 'b')).toMatchObject({ request: null, response: null })
  })

  it('has the parameters and rules for a stock pipeline', () => {
    const w: Workflow = { ...TEMPLATES.find((t) => t.id === 'equity')!.workflow, equity: { symbols: ['AAPL', 'MSFT'], start: '2026-12-01', end: '2026-12-03', interval: '5m', derive: ['1h', '1d'], reconcileDaily: true } }
    const s = workflowSchematic(w)
    expect(s.equity_data).toMatchObject({ symbols: ['AAPL', 'MSFT'], roll_up_to: ['1h', '1d'], requests: { alpaca: { parameters: { timeframe: '5Min', feed: 'iex' } } } })
    expect(sound(schematicPdf(s)).text).toContain('timeframe: 5Min')
  })

  it('is drawn on a page wide enough to read, however long it is', () => {
    const n = 12, chain: Workflow = { ...every, name: 'Chain', components: [every.components[0], ...Array.from({ length: n }, (_, i) => [{ ...every.components[6], id: `s${i}`, name: `Service ${i}` }, { id: `c${i}`, name: `Check ${i}`, type: 'check', rule: 'ok' }] as Workflow['components']).flat(), every.components[13]], connections: [{ from: 'in', port: 'items', to: 's0' }, ...Array.from({ length: n }, (_, i): Workflow['connections'] => [{ from: `s${i}`, port: 'data', to: `c${i}` }, { from: `c${i}`, port: 'pass', to: 'out' }, ...(i < n - 1 ? [{ from: `c${i}`, port: 'fail', to: `s${i + 1}` } as const] : [])]).flat()] }
    const { pages } = sound(workflowPdf(chain, price(chain))), sizes = pages.flatMap((p) => [...p.ops.matchAll(/\/F\d ([\d.]+) Tf/g)].map((m) => Number(m[1])))
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(5)
    expect(pages.filter((p) => p.box[0] > 792)).toHaveLength(1)
  })

  it('leaves no page nearly empty under a drawing', () => {
    const services = [{ id: 'ecb', name: 'ECB', workload: 'fx', micros: 0, live: true }, { id: 'frankfurter', name: 'Frankfurter', workload: 'fx', micros: 0, live: true }]
    const drawn = (cache: boolean) => { const { workflow } = compose({ services: services.map((x) => x.id), items: 5000, cache }, services); return sound(workflowPdf(workflow, price(workflow))).pages }
    // With five parts across there is room for words below. Six need a wider page, which is only as tall as the drawing.
    expect(drawn(false)).toHaveLength(2)
    expect(drawn(true).map((p) => p.box[1])).toEqual([792, 340, 792])
  })

  it('uses the places that were chosen by hand', () => {
    const w = TEMPLATES[0].workflow, q = price(w), { nodes, edges } = toGraph(w, q), { at } = arrange(nodes, edges), moved = Object.fromEntries(Object.entries(at).map(([id, p]) => [id, { x: p.y * 3, y: p.x }]))
    expect(sound(workflowPdf(w, q, moved)).file).not.toBe(sound(workflowPdf(w, q)).file)
  })
})

describe('the services', () => {
  it('are the ones the backend can call', () => {
    const [, listed] = /MAPPINGS = \{([\s\S]*?)\n\}/.exec(readFileSync('backend/adapters.py', 'utf8'))!
    expect(Object.keys(SERVICES).sort()).toEqual([...listed.matchAll(/"([\w-]+)": \[/g)].map((m) => m[1]).sort())
  })

  it('name their keys the way .env.example does, and never hold one', () => {
    const names = Object.entries({ newsapi: 'X-Api-Key', gnews: 'X-Api-Key', 'the-news-api': 'api_token', openalex: 'api_key', openweather: 'appid', weatherapi: 'key', 'alpha-vantage': 'apikey', 'twelve-data': 'Authorization', 'google-finance': 'api_key' }).map(([id, authName]) => keysOf({ id, name: id, auth: 'query', authName })[0].name)
    const example = readFileSync('.env.example', 'utf8')
    for (const name of names) expect(example).toContain(`${name}=`)
    expect(keysOf({ id: 'alpaca', name: 'Alpaca', auth: 'header', authName: 'APCA-API-KEY-ID' }).map((k) => k.name)).toEqual(['APCA_API_KEY_ID', 'APCA_API_SECRET_KEY'])
    expect(keysOf({ id: 'own-1f2', name: 'My API (v2)', own: true, auth: 'bearer', authName: '' })[0].name).toBe('MY_API_V2_API_KEY')
  })
})
