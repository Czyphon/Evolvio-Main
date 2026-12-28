import type { Metadata } from 'next'
import { WorkflowScreen } from '../../../src/workflow/WorkflowScreen.tsx'

export const metadata: Metadata = { title: 'Workflow planner' }

export default function Page() {
  return <WorkflowScreen />
}
