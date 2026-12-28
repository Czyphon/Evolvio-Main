import { readFileSync } from 'node:fs'
import { STANDARD_FIELDS } from '../src/fields.ts'
import { FileError, guessColumns, lookupsIn, parseCsv, readTable, toCases } from '../src/inputs.ts'

describe('reading a file', () => {
  it('handles quotes, commas, line breaks, blank lines and a byte order mark', () => {
    expect(parseCsv('\ufeffname,note\r\n"Bell, Ltd","says ""hi""\nthere"\r\n\r\nPlain,\r\n')).toEqual([['name', 'note'], ['Bell, Ltd', 'says "hi"\nthere'], ['Plain', '']])
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('explains what is wrong with a file', () => {
    const says = (name: string, text: string) => { try { readTable(name, text) } catch (e) { expect(e).toBeInstanceOf(FileError); return (e as Error).message } }
    expect(says('x.csv', 'a,b\n"1,2')).toMatch(/quoted value never ends/)
    expect(says('x.csv', 'a,a\n1,2')).toMatch(/own name/)
    expect(says('x.csv', 'a,b\n1,2\n1,2,3')).toMatch(/^Row 3 has more values/)
    expect(says('x.csv', 'a,b\n')).toMatch(/no inputs/)
    expect(says('x.csv', '')).toMatch(/no inputs/)
    expect(says('x.json', '{"a":1}')).toMatch(/list of objects/)
    expect(says('x.json', '[1,')).toMatch(/valid JSON/)
  })
  it('flattens nested JSON', () => {
    expect(readTable('x.json', '[{"id":1,"truth":{"country":"SE"}},{"id":2,"extra":null}]')).toEqual({
      columns: ['id', 'truth.country', 'extra'], rows: [{ id: '1', 'truth.country': 'SE' }, { id: '2', extra: '' }],
    })
  })
})

describe('turning rows into inputs', () => {
  const table = readTable('x.csv', 'Domain,Region,Date,known_employee_count,known_country\na.example,EU,2026-01-02,"1,200",SE\nb.example,,,51-200,\n')
  const columns = guessColumns(table.columns, ['domain'], STANDARD_FIELDS)
  it('guesses the columns', () => {
    expect(columns).toMatchObject({ id: '', lookup: { domain: 'Domain' }, segment: 'Region', date: 'Date', truth: { employee_count: 'known_employee_count', country: 'known_country', industry: '' } })
  })
  it('treats an answer it can’t read as unknown, never as zero', () => {
    expect(toCases(table, columns, STANDARD_FIELDS)).toEqual({
      unreadable: 1,
      cases: [
        { id: 'row-1', input: { domain: 'a.example' }, segment: 'EU', at: '2026-01-02', truth: { employee_count: 1200, country: 'SE' } },
        { id: 'row-2', input: { domain: 'b.example' }, segment: 'Not given', at: null, truth: null },
      ],
    })
  })
  it('puts everything together when there are no segments', () => {
    expect(toCases(table, { ...columns, segment: '' }, STANDARD_FIELDS).cases.map((c) => c.segment)).toEqual(['Everything', 'Everything'])
  })
  it('reads the sample file completely', () => {
    const sample = readTable('sample.csv', readFileSync(new URL('../public/sample-companies.csv', import.meta.url), 'utf8'))
    const guess = guessColumns(sample.columns, ['domain'], STANDARD_FIELDS)
    expect(Object.values({ ...guess, ...guess.lookup, ...guess.truth }).every(Boolean)).toBe(true)
    const { cases, unreadable } = toCases(sample, guess, STANDARD_FIELDS)
    expect(unreadable).toBe(0)
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
  })
})

it('finds what an address needs', () => expect(lookupsIn('https://x.example/{country}?d={domain}&again={domain}')).toEqual(['country', 'domain']))
