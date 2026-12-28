import type { Metadata } from 'next'
import { Suspense } from 'react'
import { EvaluationScreen } from '../../../../../src/workspace/EvaluationScreen.tsx'

export const metadata: Metadata = { title: 'Evaluation' }
export default async function Page({ params }: { params: Promise<{ id: string; step?: string[] }> }) {
  const { id, step } = await params
  return <Suspense><EvaluationScreen id={decodeURIComponent(id)} step={step?.[0]} /></Suspense>
}
