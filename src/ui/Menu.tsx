'use client'
import { Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export interface Choice { label: string; about: string; run: () => void }
/** A button that opens a short list of files to download. */
export function DownloadMenu({ choices, busy, label = 'Download' }: { choices: Choice[]; busy?: boolean; label?: string }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!open) return
    list.current?.scrollIntoView({ block: 'nearest' })
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus() } }
    // The canvas keeps presses to itself, so this listens before it does.
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('focusin', away)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('focusin', away); document.removeEventListener('keydown', key, true) }
  }, [open])
  return (
    <div className="downloads" ref={box}>
      <button ref={button} type="button" className="button small" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}><Download aria-hidden /><span>{busy ? 'Preparing' : label}</span></button>
      {open && <ul ref={list} aria-label="Files">{choices.map((c) => <li key={c.label}><button type="button" onClick={() => { setOpen(false); button.current?.focus(); c.run() }}><strong>{c.label}</strong><span>{c.about}</span></button></li>)}</ul>}
    </div>
  )
}
