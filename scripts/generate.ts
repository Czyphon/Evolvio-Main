// npm run generate: writes the files that are made from code, so they always match it.

import { mkdirSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { sampleCsv } from '../dummy/world.ts'
import * as contract from '../src/backend/contract.ts'

const NAMES = ['Info', 'Provider', 'ProviderDraft', 'TestCallRequest', 'TestCall', 'NewEvaluation', 'Evaluation', 'EvaluationSummary', 'Run', 'Cases', 'OptimizeRequest', 'Optimization', 'Policy', 'PolicyDocument'] as const
const at = (path: string) => new URL(`../${path}`, import.meta.url)

mkdirSync(at('public'), { recursive: true })
writeFileSync(at('public/sample-companies.csv'), sampleCsv())
writeFileSync(at('contract.schema.json'), `${JSON.stringify(Object.fromEntries(NAMES.map((n) => [n, z.toJSONSchema(contract[n])])), null, 2)}\n`)
console.log('Wrote public/sample-companies.csv and contract.schema.json')
