'use client'
import { GitBranch, ListChecks, Menu, Plug, Plus, Search, Server, Sparkles, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createBackend, loadConnection, saveConnection, type Backend, type Connection, type EvaluationSummary, type Info } from '../backend/index.ts'
import { Failure, Loading, Wordmark } from '../ui/bits.tsx'
import { messageOf, useWorkspace, WorkspaceProvider } from './hooks.ts'
import { QuickFind } from './QuickFind.tsx'

const NAV = [
  { href: '/app/new', name: 'New evaluation', Icon: Plus },
  { href: '/app/assistant', name: 'Assistant', Icon: Sparkles },
  { href: '/app', name: 'Evaluations', Icon: ListChecks },
  { href: '/app/workflows', name: 'Workflows', Icon: GitBranch },
  { href: '/app/providers', name: 'Providers', Icon: Server },
  { href: '/app/connection', name: 'Connection', Icon: Plug },
]

/** The frame around every screen. It holds the connection, so screens never know which backend they use. */
export function Shell({ children, studio = false }: { children: ReactNode; studio?: boolean }) {
  // Read after the first paint, because the server can't know what this browser has saved.
  const [connection, setConnection] = useState<Connection>()
  const path = usePathname()
  useEffect(() => setConnection(loadConnection(studio)), [studio])
  const connect = (next: Connection) => { saveConnection(next); setConnection(next) }
  const sampleLink = studio && connection?.kind === 'studio' && /^\/app\/evaluations\/[a-z]+-[a-z-]+(\/|$)/.test(path)
  const current: Connection | undefined = sampleLink ? { kind: 'sample' } : connection
  return current ? <Connected key={JSON.stringify(current)} connection={current} connect={connect}>{children}</Connected> : <Frame body={<Loading what="your workspace" />} />
}

function Connected({ connection, connect, children }: { connection: Connection; connect: (c: Connection) => void; children: ReactNode }) {
  const backend = useMemo(() => createBackend(connection), [connection])
  const [info, setInfo] = useState<Info>()
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [changes, setChanges] = useState(0)
  const [finding, setFinding] = useState(false)
  const path = usePathname()
  useEffect(() => {
    const stop = new AbortController()
    setError(undefined)
    backend.info(stop.signal).then((i) => stop.signal.aborted || setInfo(i), (e) => stop.signal.aborted || setError(messageOf(e)))
    return () => stop.abort()
  }, [backend, attempt])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setFinding((f) => !f) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  const workspace = useMemo(
    () => ({ backend, connection, connect, changes, changed: () => setChanges((n) => n + 1), info: info ?? { name: '', version: '', fake: false, projects: [{ id: '', name: '' }], limits: { providers: 3, segments: 5, inputs: 1000 } } }),
    [backend, connection, connect, changes, info],
  )
  // The connection page has to work when the backend doesn't.
  const body = info || path === '/app/connection' ? children
    : error ? <div className="page"><h1>Not connected</h1><Failure message={error} onRetry={() => setAttempt((n) => n + 1)}><Link className="button small" href="/app/connection">Change the connection</Link></Failure></div>
    : <Loading what="your workspace" />
  return (
    <WorkspaceProvider value={workspace}>
      <Frame body={body} find={info && (() => setFinding(true))} side={info && <Side />} />
      {finding && info && <QuickFind onClose={() => setFinding(false)} />}
    </WorkspaceProvider>
  )
}

function Frame({ body, find, side }: { body: ReactNode; find?: () => void; side?: ReactNode }) {
  const path = usePathname()
  const [open, setOpen] = useState(false), [mac, setMac] = useState(false)
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.userAgent)), [])
  const main = useRef<HTMLElement>(null), first = useRef(true)
  useEffect(() => {
    setOpen(false)
    if (first.current) first.current = false
    else main.current?.focus({ preventScroll: true })
  }, [path])
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <div className="shell">
        <div className={open ? 'sidebar open' : 'sidebar'}>
          <div className="sidebar-top">
            <Link href="/" aria-label="Evolvio home"><Wordmark /></Link>
            <button type="button" className="icon-button menu" aria-expanded={open} aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
          </div>
          <div className="sidebar-body">
            {find && <button type="button" className="side-item find" onClick={find}><Search aria-hidden />Find<kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd></button>}
            <nav aria-label="Main">
              {NAV.map(({ href, name, Icon }) => (
                <Link key={href} className="side-item" href={href} aria-current={path === href ? 'page' : undefined}><Icon aria-hidden />{name}</Link>
              ))}
            </nav>
            {side}
          </div>
        </div>
        <main id="main" ref={main} tabIndex={-1}>{body}</main>
      </div>
    </>
  )
}

function Side() {
  const { backend, connection, info, changes } = useWorkspace()
  const path = usePathname()
  const [recent, setRecent] = useState<EvaluationSummary[]>([])
  // The evaluations page reports errors. Here a failed load just shows no shortcuts.
  useEffect(() => {
    const stop = new AbortController()
    backend.listEvaluations(info.projects[0].id, stop.signal).then((list) => stop.signal.aborted || setRecent(list.slice(0, 6)), () => {})
    return () => stop.abort()
  }, [backend, info, path, changes])
  return (
    <>
      {recent.length > 0 && (
        <nav aria-label="Recent evaluations">
          <h2>Recent</h2>
          {recent.map((e) => <Link key={e.id} className="side-item" href={`/app/evaluations/${e.id}`} aria-current={path.startsWith(`/app/evaluations/${e.id}`) ? 'page' : undefined}><i className={`dot ${e.result}`} aria-hidden="true" /><span>{e.name}</span></Link>)}
        </nav>
      )}
      <SourceNote backend={backend} connection={connection} info={info} />
    </>
  )
}

function SourceNote({ backend, connection, info }: { backend: Backend; connection: Connection; info: Info }) {
  return (
    <Link className="source" href="/app/connection">
      <strong>{info.name}</strong>
      {info.fake ? 'Benchmark inputs and results use demo fixtures.' : 'Connected.'}
      {backend.kind === 'http' && connection.kind === 'http' && <span>{connection.url}</span>}
    </Link>
  )
}
