import type { Metadata } from 'next'
import { Providers } from '../../../src/workspace/Providers.tsx'

export const metadata: Metadata = { title: 'Providers' }
export default function Page() {
  return <Providers />
}
