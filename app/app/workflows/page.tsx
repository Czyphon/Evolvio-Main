import type { Metadata } from 'next'
import { Suspense } from 'react'
import { WorkflowScreen } from '../../../src/workflow/WorkflowScreen.tsx'

export const metadata: Metadata = { title: 'Workflows' }

export default function Page() {
  return <Suspense><WorkflowScreen /></Suspense>
}
