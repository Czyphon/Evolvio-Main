// Reads a file of inputs and turns its columns into cases. Everything here happens in the browser.

import type { FieldRule, NewCase } from './backend/contract.ts'

export interface Table { columns: string[]; rows: Record<string, string>[] }
/** An error whose message is meant for the person who chose the file. */
export class FileError extends Error {}

export const MAX_BYTES = 5_000_000

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const endCell = () => { row.push(cell); cell = '' }
  const endRow = () => { endCell(); if (row.some((c) => c.trim())) rows.push(row); row = [] }
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === ',') endCell()
    else if (c === '\n') endRow()
    else if (c !== '\r') cell += c
  }
  if (quoted) throw new FileError('A quoted value never ends. Look for a missing quotation mark.')
  if (cell || row.length) endRow()
  return rows
}

/** { truth: { country: "SE" } } becomes truth.country, so nested files work too. */
const flatten = (value: object, prefix = ''): [string, string][] => Object.entries(value).flatMap(([key, v]) =>
  v !== null && typeof v === 'object' ? flatten(v, `${prefix}${key}.`) : [[`${prefix}${key}`, v === null ? '' : String(v)] as [string, string]])

export function readTable(name: string, text: string): Table {
  let columns: string[], rows: Record<string, string>[]
  if (/\.json$/i.test(name)) {
    let json: unknown
    try { json = JSON.parse(text) } catch { throw new FileError('This file isn’t valid JSON.') }
    if (!Array.isArray(json) || !json.every((x) => x && typeof x === 'object' && !Array.isArray(x))) throw new FileError('The JSON file has to be a list of objects, one for each input.')
    rows = json.map((x) => Object.fromEntries(flatten(x)))
    columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  } else {
    const [head, ...body] = parseCsv(text)
    columns = (head ?? []).map((c) => c.trim())
    if (columns.some((c) => !c) || new Set(columns).size !== columns.length) throw new FileError('Every column needs its own name in the first row.')
    const long = body.findIndex((r) => r.length > columns.length)
    if (long >= 0) throw new FileError(`Row ${long + 2} has more values than there are columns. Values with a comma need quotation marks.`)
    rows = body.map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? '').trim()])))
  }
  if (!rows.length) throw new FileError('This file has no inputs in it.')
  return { columns, rows }
}

export interface Columns {
  id: string
  /** Name in the provider's address to column. */
  lookup: Record<string, string>
  segment: string
  date: string
  /** Field id to column. Empty when there is no known answer. */
  truth: Record<string, string>
}

const like = (columns: string[], ...names: string[]) => names.map((n) => columns.find((c) => c.toLowerCase().replace(/[\s-]+/g, '_') === n)).find(Boolean) ?? ''
export const guessColumns = (columns: string[], lookups: string[], fields: FieldRule[]): Columns => ({
  id: like(columns, 'id', 'input_id', 'case_id', 'key'),
  lookup: Object.fromEntries(lookups.map((l) => [l, like(columns, l, `company_${l}`, ...(l === 'domain' ? ['website', 'url'] : []))])),
  segment: like(columns, 'segment', 'region', 'market', 'tier'),
  date: like(columns, 'added_on', 'created_at', 'date', 'at', 'timestamp'),
  truth: Object.fromEntries(fields.map((f) => [f.id, like(columns, `truth_${f.id}`, `truth.${f.id}`, `known_${f.id}`, f.id)])),
})

export function toCases({ rows }: Table, columns: Columns, fields: FieldRule[]): { cases: NewCase[]; unreadable: number } {
  let unreadable = 0
  const cases = rows.map((row, i): NewCase => {
    const truth: Record<string, string | number> = {}
    for (const f of fields) {
      const text = row[columns.truth[f.id]]?.trim()
      if (!text) continue
      const value = f.kind === 'number' ? Number(text.replace(/[,\s]/g, '')) : text
      // A size like "51-200" can't be compared, so that answer counts as unknown.
      if (typeof value === 'number' && !Number.isFinite(value)) unreadable++
      else truth[f.id] = value
    }
    return {
      id: row[columns.id]?.trim() || `row-${i + 1}`,
      input: Object.fromEntries(Object.entries(columns.lookup).map(([name, column]) => [name, row[column]?.trim() ?? ''])),
      segment: row[columns.segment]?.trim() || (columns.segment ? 'Not given' : 'Everything'),
      at: row[columns.date]?.trim() || null,
      truth: Object.keys(truth).length ? truth : null,
    }
  })
  return { cases, unreadable }
}

/** The {names} in a provider's address. */
export const lookupsIn = (endpoint: string) => [...new Set([...endpoint.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))]
