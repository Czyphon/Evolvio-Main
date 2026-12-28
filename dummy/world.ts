// A made-up world: 1,440 companies that don't exist, and fake data providers that know some
// of them. Every answer depends only on the company and the provider, so runs repeat exactly.
// Domains end in .example, which can never belong to anyone.

import type { NewCase, Provider } from '../src/backend/contract.ts'
import type { RawResponse } from './engine/judge.ts'
import { chance, shuffle } from './engine/stats.ts'

export type Region = 'US' | 'EU' | 'APAC'
export interface Company { domain: string; name: string; region: Region; country: string; industry: string; employees: number; founded: number; addedAt: string }

const PLACES = ['Aldmoor', 'Brackwith', 'Corvane', 'Dunmere', 'Elswick', 'Fennholt', 'Garrowby', 'Hollinby', 'Inverdale', 'Jorvale', 'Kelbrook', 'Lindgarth', 'Marrowby', 'Norwold', 'Oxcombe', 'Penhallow', 'Quernby', 'Rushmere', 'Saltmarsh', 'Thornaby', 'Ulverton', 'Varnholt', 'Wexcombe', 'Yarrowdale', 'Ashgrove', 'Birkfell', 'Cragside', 'Dellwood', 'Eastmere', 'Farrowdale', 'Glenmoor', 'Hartsease', 'Ivybridge', 'Junewell', 'Kirkwold', 'Larchmont', 'Millbeck', 'Netherby', 'Orrisdale', 'Pikehall', 'Ravenscar', 'Silverdale', 'Tarnbrook', 'Underhay', 'Vickerby', 'Westerdale', 'Yewcroft', 'Zennor']
const TRADES: [string, string][] = [['Foods', 'Food and drink'], ['Freight', 'Transport'], ['Dental', 'Healthcare'], ['Optics', 'Manufacturing'], ['Timber', 'Construction'], ['Robotics', 'Manufacturing'], ['Textiles', 'Retail'], ['Pumps', 'Manufacturing'], ['Legal', 'Legal services'], ['Books', 'Publishing'], ['Energy', 'Energy'], ['Labs', 'Biotech'], ['Payroll', 'Software'], ['Insurance', 'Insurance'], ['Bicycles', 'Retail'], ['Ceramics', 'Manufacturing'], ['Orchards', 'Farming'], ['Security', 'Software'], ['Travel', 'Travel'], ['Roofing', 'Construction'], ['Audio', 'Electronics'], ['Kitchens', 'Retail'], ['Mapping', 'Software'], ['Packaging', 'Manufacturing'], ['Clinics', 'Healthcare'], ['Records', 'Media'], ['Tutors', 'Education'], ['Boats', 'Leisure'], ['Printing', 'Publishing'], ['Metals', 'Mining']]
const COUNTRIES: Record<Region, string[]> = { US: ['US'], EU: ['DE', 'FR', 'NL', 'ES', 'PL', 'SE'], APAC: ['JP', 'SG', 'AU', 'IN'] }

const pickOf = <T>(list: readonly T[], n: number) => list[Math.min(list.length - 1, Math.floor(n * list.length))]
export const COMPANIES: Company[] = Array.from({ length: PLACES.length * TRADES.length }, (_, i) => {
  const place = PLACES[i % PLACES.length], [trade, industry] = TRADES[(Math.floor(i / PLACES.length) + i * 7) % TRADES.length]
  const domain = `${place}-${trade}.example`.toLowerCase()
  const where = chance(domain, 'region'), region: Region = where < 0.42 ? 'US' : where < 0.75 ? 'EU' : 'APAC'
  return {
    domain, industry, region, name: `${place} ${trade}`, country: pickOf(COUNTRIES[region], chance(domain, 'country')),
    employees: Math.round(8 * 10 ** (chance(domain, 'size') * 3)), founded: 1955 + Math.floor(chance(domain, 'founded') ** 0.6 * 70),
    addedAt: new Date(Date.UTC(2026, 0, 1) + Math.floor(chance(domain, 'added') * 350) * 86_400_000).toISOString(),
  }
})
const BY_DOMAIN = new Map(COMPANIES.map((c) => [c.domain, c]))

/** The worked example in section 5 of the brief: two segments of 500, with exact joint counts. */
const EXAMPLE = [
  { segment: 'Segment 1', both: 430, onlyA: 50, onlyB: 10, neither: 10 },
  { segment: 'Segment 2', both: 95, onlyA: 5, onlyB: 385, neither: 15 },
]
const EXAMPLE_CASES = new Map(EXAMPLE.flatMap(({ segment, both, onlyA, onlyB, neither }, s) => {
  const results = [...Array(both).fill([true, true]), ...Array(onlyA).fill([true, false]), ...Array(onlyB).fill([false, true]), ...Array(neither).fill([false, false])] as [boolean, boolean][]
  const order = shuffle(results.map((_, i) => i), (i) => `${segment}/${i}`)
  return order.map((at, i): [string, { segment: string; a: boolean; b: boolean; n: number }] => {
    const n = s * 500 + i + 1
    return [`input-${String(n).padStart(4, '0')}.example`, { segment, n, a: results[at][0], b: results[at][1] }]
  })
}))
export const exampleCases = (): NewCase[] => [...EXAMPLE_CASES].map(([domain, { segment, n }]) =>
  ({ id: `input-${String(n).padStart(4, '0')}`, input: { domain }, segment, at: null, truth: null }))

export const toCase = (c: Company): NewCase => ({
  id: c.domain.replace('.example', ''), input: { domain: c.domain }, segment: c.region, at: c.addedAt,
  truth: { legal_name: c.name, employee_count: c.employees, industry: c.industry, country: c.country, founded_year: c.founded },
})

// ---------------------------------------------------------------- Fake providers

type Kind = 'ok' | 'no_match' | 'missing' | 'text_size' | 'wrong' | 'malformed' | 'down' | 'hang'
interface Fake {
  /** Path on the fake API server. */
  path: string
  apiVersion: string
  /** Share of companies answered fully and correctly, by region. */
  good: Record<Region, number>
  /** Taken off `good` for companies added in the last months: new ones are harder to find. */
  recent: number
  /** How the other answers go wrong. */
  bad: [Kind, number][]
  /** Share of first tries that are told to slow down. */
  limited: number
  ms: [typical: number, spread: number]
  shape: (c: Company, kind: Kind) => unknown
}
const wrongSize = (c: Company) => Math.round(c.employees * 3.2) + 5
const FAKES: Record<string, Fake> = {
  larkfield: {
    path: '/larkfield/v2/companies', apiVersion: '2.4', good: { US: 0.925, EU: 0.56, APAC: 0.3 }, recent: 0.12, limited: 0.02, ms: [150, 0.45],
    bad: [['no_match', 0.62], ['missing', 0.27], ['wrong', 0.03], ['down', 0.04], ['hang', 0.04]],
    shape: (c, k) => ({ company: { legal_name: c.name, headcount: k === 'missing' ? null : k === 'wrong' ? wrongSize(c) : c.employees, sector: c.industry, hq: { country: c.country }, founded: c.founded }, version: '2.4' }),
  },
  mossbank: {
    path: '/mossbank/enrich', apiVersion: '2026-09-01', good: { US: 0.9, EU: 0.955, APAC: 0.77 }, recent: 0.02, limited: 0.05, ms: [420, 0.4],
    bad: [['no_match', 0.6], ['missing', 0.2], ['wrong', 0.06], ['malformed', 0.06], ['hang', 0.08]],
    shape: (c, k) => ({ data: { name: c.name, employees: k === 'missing' ? undefined : k === 'wrong' ? wrongSize(c) : c.employees, industry: { label: c.industry }, location: { country_code: c.country }, year_founded: c.founded } }),
  },
  ternway: {
    path: '/ternway/api/orgs', apiVersion: '1', good: { US: 0.7, EU: 0.66, APAC: 0.945 }, recent: 0.04, limited: 0.01, ms: [80, 0.5],
    bad: [['no_match', 0.5], ['text_size', 0.24], ['wrong', 0.16], ['malformed', 0.04], ['down', 0.06]],
    shape: (c, k) => ({ results: [{ org_name: c.name, size: k === 'text_size' ? '51-200' : k === 'wrong' ? wrongSize(c) : c.employees, vertical: c.industry, iso_country: c.country, inception: c.founded }], total: 1 }),
  },
  quillgate: {
    path: '/quillgate/lookup', apiVersion: '3', good: { US: 0.82, EU: 0.8, APAC: 0.8 }, recent: 0, limited: 0, ms: [230, 0.3],
    bad: [['no_match', 0.8], ['missing', 0.2]],
    shape: (c, k) => ({ organisation: { title: c.name, people: k === 'missing' ? null : c.employees, field: c.industry, country: c.country, since: c.founded } }),
  },
}

/** Providers that are already set up. Quillgate is left out, so there is one to add by hand. */
export function seedProviders(host: string): Provider[] {
  const make = (id: string, name: string, pricePerCall: number, billsFailures: boolean, timeoutMs: number, mapping: Provider['mapping']): Provider => ({
    id, name, pricePerCall, billsFailures, timeoutMs, mapping, mappingVersion: 1, auth: 'bearer', authName: '', credential: 'set',
    endpoint: `${host}${FAKES[id]?.path ?? `/${id}/lookup`}?domain={domain}`, apiVersion: FAKES[id]?.apiVersion ?? '1',
  })
  return [
    make('larkfield', 'Larkfield', 0.01, false, 1200, { legal_name: 'company.legal_name', employee_count: 'company.headcount', industry: 'company.sector', country: 'company.hq.country', founded_year: 'company.founded' }),
    make('mossbank', 'Mossbank', 0.025, true, 2000, { legal_name: 'data.name', employee_count: 'data.employees', industry: 'data.industry.label', country: 'data.location.country_code', founded_year: 'data.year_founded' }),
    make('ternway', 'Ternway', 0.016, false, 1000, { legal_name: 'results.0.org_name', employee_count: 'results.0.size', industry: 'results.0.vertical', country: 'results.0.iso_country', founded_year: 'results.0.inception' }),
    make('provider-a', 'Provider A', 0.01, true, 1000, { legal_name: 'name', employee_count: 'employees' }),
    make('provider-b', 'Provider B', 0.025, true, 1000, { legal_name: 'name', employee_count: 'employees' }),
  ]
}

const wait = (id: string, domain: string, [typical, spread]: Fake['ms']) => {
  const a = Math.max(1e-6, chance(id, domain, 'ms-a')), b = chance(id, domain, 'ms-b')
  return Math.round(typical * Math.exp(spread * Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b)))
}
/** Longer than any timeout, so the caller gives up first. */
export const HANG_MS = 60_000

/** What a fake provider says about a domain. `attempt` starts at 1. */
export function answer(fakeId: string, domain: string, attempt: number): RawResponse {
  const json = (status: number, body: unknown, latencyMs: number): RawResponse => ({ status, body: JSON.stringify(body), latencyMs })
  if (fakeId === 'provider-a' || fakeId === 'provider-b') {
    const known = EXAMPLE_CASES.get(domain), ms = wait(fakeId, domain, fakeId === 'provider-a' ? [120, 0.3] : [260, 0.3])
    if (!known) return json(404, { error: 'No match' }, ms)
    return json(200, { name: `Example company ${known.n}`, employees: (fakeId === 'provider-a' ? known.a : known.b) ? 10 + known.n : null }, ms)
  }
  const fake = FAKES[fakeId], company = BY_DOMAIN.get(domain.trim().toLowerCase())
  if (!fake) return json(404, { error: 'Unknown API' }, 5)
  const ms = wait(fakeId, domain, fake.ms)
  if (attempt === 1 && chance(fakeId, domain, 'limited') < fake.limited) return json(429, { error: 'Too many requests', retry_after_ms: 200 }, 25)
  if (!company) return json(404, { error: 'No match' }, ms)

  // Some companies are hard for everyone, so failures overlap more than chance alone would give.
  const luck = chance(domain, 'both') < 0.22 ? chance(domain, 'shared') : chance(fakeId, domain, 'own')
  const recent = Date.parse(company.addedAt) > Date.UTC(2026, 8, 15) ? fake.recent : 0
  let kind: Kind = 'ok'
  if (luck >= fake.good[company.region] - recent) {
    let left = chance(fakeId, domain, 'kind')
    kind = fake.bad.find(([, share]) => (left -= share) < 0)?.[0] ?? 'no_match'
  }
  if (kind === 'hang') return { status: null, body: '', latencyMs: HANG_MS }
  if (kind === 'down') return json(503, { error: 'Service unavailable' }, ms)
  if (kind === 'no_match') return json(404, { error: 'No match' }, ms)
  const body = JSON.stringify(fake.shape(company, kind))
  return { status: 200, latencyMs: ms, body: kind === 'malformed' ? body.slice(0, Math.floor(body.length * 0.6)) : body }
}

/** Which fake API an endpoint points at, or undefined if it isn't one of them. */
export function fakeFor(endpoint: string, host: string) {
  if (!endpoint.startsWith(`${host}/`)) return undefined
  const path = endpoint.slice(host.length).split('?')[0]
  return Object.keys(FAKES).find((id) => FAKES[id].path === path) ?? /^\/(provider-[ab])\/lookup$/.exec(path)?.[1]
}
export const FAKE_PATHS = Object.entries(FAKES).map(([id, { path }]) => ({ id, path }))

/** A workload anyone can upload to try the app, in the format the upload accepts. */
export function sampleCsv(count = 600) {
  const rows = shuffle(COMPANIES, (c) => `sample/${c.domain}`).slice(0, count)
  const head = 'id,domain,region,added_on,truth_legal_name,truth_employee_count,truth_industry,truth_country,truth_founded_year'
  return `${[head, ...rows.map((c) => [c.domain.replace('.example', ''), c.domain, c.region, c.addedAt.slice(0, 10), c.name, c.employees, c.industry, c.country, c.founded].join(','))].join('\n')}\n`
}
