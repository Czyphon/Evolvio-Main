import type { FieldRule } from './backend/contract.ts'

const rule = (id: string, label: string, kind: FieldRule['kind'], required: boolean, compare: FieldRule['compare'], tolerance = 0): FieldRule => ({ id, label, kind, required, compare, tolerance })

/** What every company-data provider is mapped to, so their answers can be compared.
 *  To test another kind of API, change this list. Nothing else names a field. */
export const STANDARD_FIELDS: FieldRule[] = [
  rule('legal_name', 'Legal name', 'text', true, 'exact'),
  rule('employee_count', 'Employees', 'number', true, 'within', 0.15),
  rule('industry', 'Industry', 'text', false, 'exact'),
  rule('country', 'Country', 'text', true, 'exact'),
  rule('founded_year', 'Founded', 'number', false, 'within', 0),
]
/** Words that often name a field in a provider's response, to suggest a mapping. */
export const HINTS: Record<string, RegExp> = {
  legal_name: /(^|[_.])(legal_?name|name|title)$/i, employee_count: /employee|people|headcount|staff|size/i, industry: /industry|sector|field|category/i,
  country: /country/i, founded_year: /found|since|established|year/i,
}