import type { Metadata } from 'next'
import { NewEvaluation } from '../../../src/workspace/NewEvaluation.tsx'

export const metadata: Metadata = { title: 'New evaluation' }
export default function Page() {
  return <NewEvaluation />
}
