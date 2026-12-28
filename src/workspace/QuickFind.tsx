'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { EvaluationSummary } from '../backend/contract.ts'
import { RESULT_TEXT } from '../format.ts'
import { useProject, useWorkspace } from './hooks.ts'

const PAGES = [
  { name: 'New evaluation', detail: 'Page', href: '/app/new' }, { name: 'Evaluations', detail: 'Page', href: '/app' },
  { name: 'Workflows', detail: 'Page', href: '/app/workflows' }, { name: 'Providers', detail: 'Page', href: '/app/providers' },
  { name: 'Agent', detail: 'Page', href: '/app/assistant' }, { name: 'Connect an agent', detail: 'Page', href: '/app/agents' },
  { name: 'Guided view', detail: 'Page', href: '/app/guide' }, { name: 'Connection', detail: 'Page', href: '/app/connection' },
]

export function QuickFind({ onClose }: { onClose: () => void }) {
  const { backend } = useWorkspace(), project = useProject(), router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<EvaluationSummary[]>([])
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  useEffect(() => { dialog.current?.showModal?.() }, [])
  useEffect(() => {
    const stop = new AbortController()
    backend.listEvaluations(project, stop.signal).then((l) => stop.signal.aborted || setItems(l), () => {})
    return () => stop.abort()
  }, [backend, project])

  const results = [...items.map((e) => ({ name: e.name, detail: RESULT_TEXT[e.result], href: `/app/evaluations/${e.id}` })), ...PAGES]
    .filter((r) => `${r.name} ${r.detail}`.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 9)
  const go = (n: number) => { if (results[n]) { router.push(results[n].href); onClose() } }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((n) => (n + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(1, results.length))
    } else if (e.key === 'Enter') { e.preventDefault(); go(active) }
  }
  return (
    <dialog ref={dialog} className="find-dialog" aria-label="Find" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <input autoFocus role="combobox" aria-expanded="true" aria-controls="find-results" aria-activedescendant={results[active] ? `find-${active}` : undefined} aria-label="Find an evaluation or page" placeholder="Evaluation or page" value={text} onKeyDown={keys} onChange={(e) => { setText(e.target.value); setActive(0) }} />
      <ul id="find-results" role="listbox" aria-label="Results">
        {results.map((r, n) => <li key={r.href} id={`find-${n}`} role="option" aria-selected={n === active} onPointerMove={() => setActive(n)} onClick={() => go(n)}>{r.name}<span>{r.detail}</span></li>)}
      </ul>
      {results.length === 0 && <p>Nothing matches “{text.trim()}”.</p>}
    </dialog>
  )
}
