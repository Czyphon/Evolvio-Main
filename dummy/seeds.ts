// Evaluations that exist from the start, one for each way an evaluation can turn out.
// Only the setup is written here. Every result is worked out by the engine.

import type { Goal, NewEvaluation } from '../src/backend/contract.ts'
import { STANDARD_FIELDS } from '../src/fields.ts'
import { shuffle } from './engine/stats.ts'
import { COMPANIES, exampleCases, toCase, type Region } from './world.ts'

export interface Seed {
  id: string
  at: string
  request: NewEvaluation
  /** Left out when it hasn't been run. */
  spendCap?: number
  freeze?: 'untested' | 'tested'
}

export const FIELDS = STANDARD_FIELDS
const ALL = ['larkfield', 'mossbank', 'ternway']
const goal = (minUsable: number, more: Partial<Goal> = {}): Goal => ({ objective: 'cost', minUsable, maxCostPer1k: null, deadlineMs: null, allowed: ALL, maxCalls: 2, ...more })
const companies = (salt: string, count: number, only?: Region[]) =>
  shuffle(COMPANIES.filter((c) => !only || only.includes(c.region)), (c) => `${salt}/${c.domain}`).slice(0, count).map(toCase)
const base = { fields: FIELDS, acceptance: 'checks_and_truth' as const, segmentBy: 'region', holdoutShare: 0.3, splitBy: 'entity' as const, providerIds: ALL }

export const SEEDS: Seed[] = [
  {
    id: 'crm-enrichment', at: '2026-12-22T15:20:00Z', spendCap: 50, freeze: 'tested',
    request: { ...base, name: 'CRM enrichment', useCase: 'Fill in company details when a sales rep adds an account.', monthlyInputs: 120_000, goal: goal(0.94, { deadlineMs: 2000 }), cases: companies('crm', 960) },
  },
  {
    id: 'signup-autofill', at: '2026-12-21T09:05:00Z', spendCap: 40, freeze: 'untested',
    request: { ...base, name: 'Signup autofill', useCase: 'Fill the signup form while someone waits.', monthlyInputs: 45_000, goal: goal(0.9, { deadlineMs: 900 }), cases: companies('signup', 700) },
  },
  {
    id: 'new-company-alerts', at: '2026-12-19T13:40:00Z', spendCap: 40, freeze: 'tested',
    request: { ...base, name: 'New company alerts', useCase: 'Look up companies soon after they appear.', monthlyInputs: 18_000, splitBy: 'time', goal: goal(0.95), cases: companies('alerts', 800, ['US', 'EU']) },
  },
  {
    id: 'credit-checks', at: '2026-12-17T10:30:00Z', spendCap: 40,
    request: { ...base, name: 'Credit pre-checks', useCase: 'Every company needs a correct size before it can be scored.', monthlyInputs: 9_000, goal: goal(0.995), cases: companies('credit', 600) },
  },
  {
    id: 'worked-example', at: '2026-12-16T08:00:00Z', spendCap: 40, freeze: 'untested',
    request: {
      ...base, name: 'Worked example', useCase: 'The two-provider example from section 5 of the product brief.', monthlyInputs: 1000, holdoutShare: 0,
      providerIds: ['provider-a', 'provider-b'], acceptance: 'checks', segmentBy: 'segment', fields: [FIELDS[0], FIELDS[1]],
      goal: goal(0.97, { allowed: ['provider-a', 'provider-b'] }), cases: exampleCases(),
    },
  },
  {
    id: 'apac-pilot', at: '2026-12-12T11:15:00Z', spendCap: 10,
    request: { ...base, name: 'APAC pilot', useCase: 'A first look before the full list is ready.', monthlyInputs: 3_000, goal: goal(0.9), cases: companies('pilot', 30, ['APAC']).concat(companies('pilot', 22, ['EU'])) },
  },
  {
    id: 'partner-directory', at: '2026-12-10T16:45:00Z', spendCap: 12,
    request: { ...base, name: 'Partner directory', useCase: 'Clean up the partner list once a quarter.', monthlyInputs: 2_000, goal: goal(0.92), cases: companies('partners', 500) },
  },
  {
    id: 'lead-scoring', at: '2026-12-09T14:00:00Z',
    request: { ...base, name: 'Lead scoring', useCase: 'Company size and industry for new leads.', monthlyInputs: 60_000, goal: goal(0.92, { objective: 'quality', maxCostPer1k: 24 }), cases: companies('leads', 640) },
  },
]
