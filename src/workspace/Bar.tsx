'use client'
import { Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { useAgent } from './AgentDock.tsx'

/** The line across the top of every technical screen: where you are, and what you can do about it. */
export function Bar({ title, before, after, children }: { title: string; before?: ReactNode; after?: ReactNode; children?: ReactNode }) {
  const agent = useAgent()
  return (
    <header className="bar">
      <div className="bar-title">{before}<h1>{title}</h1>{after}</div>
      <div className="bar-actions">
        {children}
        {agent && <button type="button" className="icon-button" aria-pressed={agent.open} aria-label="Agent" title="Agent (Ctrl J)" onClick={() => agent.setOpen(!agent.open)}><Sparkles aria-hidden /></button>}
      </div>
    </header>
  )
}
