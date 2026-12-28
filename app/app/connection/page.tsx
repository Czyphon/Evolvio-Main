import type { Metadata } from 'next'
import { ConnectionScreen } from '../../../src/workspace/ConnectionScreen.tsx'

export const metadata: Metadata = { title: 'Connection' }
export default function Page() {
  return <ConnectionScreen />
}
