import type { Metadata } from 'next'
import { GuidePlan } from '../../../../src/guide/GuidePlan.tsx'

export const metadata: Metadata = { title: 'Your plan' }
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <GuidePlan id={decodeURIComponent((await params).id)} />
}
