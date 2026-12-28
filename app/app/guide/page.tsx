import type { Metadata } from 'next'
import { GuideHome } from '../../../src/guide/GuideHome.tsx'

export const metadata: Metadata = { title: 'New plan' }
export default function Page() {
  return <GuideHome />
}
