import type { Metadata } from 'next'
import { AgentsScreen } from '../../../src/workspace/AgentsScreen.tsx'

export const metadata: Metadata = { title: 'Agents' }
export default function Page() {
  return <AgentsScreen />
}
