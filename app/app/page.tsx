import type { Metadata } from 'next'
import { List } from '../../src/workspace/List.tsx'

export const metadata: Metadata = { title: 'Evaluations' }
export default function Page() {
  return <List />
}
