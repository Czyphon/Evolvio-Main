import type { ReactNode } from 'react'
import { Shell } from '../../src/workspace/Shell.tsx'

export default function Layout({ children }: { children: ReactNode }) {
  return <Shell studio>{children}</Shell>
}
