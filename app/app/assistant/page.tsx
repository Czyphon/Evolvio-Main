import type { Metadata } from 'next'
import { AgentPage } from '../../../src/workspace/AgentDock.tsx'

export const metadata: Metadata = { title: 'Agent' }
export default function Page() {
  return <AgentPage />
}
