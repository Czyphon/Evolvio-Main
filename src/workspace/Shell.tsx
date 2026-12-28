'use client'
import { Bot, GitBranch, ListChecks, Menu, PenLine, Plug, Plus, Search, Server, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createBackend, loadConnection, saveConnection, type Backend, type Connection, type EvaluationSummary, type Info } from '../backend/index.ts'
import { Failure, Loading, StatusIcon, Wordmark } from '../ui/bits.tsx'
import { ActivityBar } from '../ui/Progress.tsx'
import { ThemeSwitch } from '../ui/theme.tsx'
import { AgentProvider, Dock, useAgent } from './AgentDock.tsx'
import { Bar } from './Bar.tsx'
import { messageOf, useWorkspace, WorkspaceProvider } from './hooks.ts'
import { PlanPicker } from './PlanPicker.tsx'
import { QuickFind } from './QuickFind.tsx'
import './workspace.css'

const NAV = [
  { href: '/app', name: 'Evaluations', Icon: ListChecks },
  { href: '/app/workflows', name: 'Workflows', Icon: GitBranch },
  { href: '/app/providers', name: 'Providers', Icon: Server },
  { href: '/app/agents', name: 'Agents', Icon: Bot },
  { href: '/app/connection', name: 'Connection', Icon: Plug },
]
export const isGuided = (path: string) => path === '/app/guide' || path.startsWith('/app/guide/')

/** The frame around every screen. It holds the connection, so screens never know which backend they use. */
export function Shell({ children, studio = false }: { children: ReactNode; studio?: boolean }) {
  // Read after the first paint, because the server can't know what this browser has saved.
  const [connection, setConnection] = useState<Connection>()
  const path = usePathname()
  useEffect(() => setConnection(loadConnection(studio)), [studio])
  const connect = (next: Connection) => { saveConnection(next); setConnection(next) }
  const sampleLink = studio && connection?.kind === 'studio' && /^\/app\/(evaluations|guide)\/[a-z]+-[a-z-]+(\/|$)/.test(path)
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
  const path = usePathname(), changed = useCallback(() => setChanges((n) => n + 1), [])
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
  useEffect(() => {
    if (connection.kind !== 'studio') return
    const refresh = () => setAttempt(n => n + 1)
    window.addEventListener('evolvio:usage', refresh)
    window.addEventListener('focus', refresh)
    const tomorrow = new Date()
    tomorrow.setUTCHours(24, 0, 1, 0)
    const reset = setTimeout(refresh, tomorrow.getTime() - Date.now())
    return () => {
      window.removeEventListener('evolvio:usage', refresh)
      window.removeEventListener('focus', refresh)
      clearTimeout(reset)
    }
  }, [connection.kind, info?.subscription?.date])
  const workspace = useMemo(
    () => ({ backend, connection, connect, changes, changed, info: info ?? { name: '', version: '', fake: false, projects: [{ id: '', name: '' }], limits: { providers: 3, segments: 5, inputs: 1000 } } }),
    [backend, connection, connect, changes, changed, info],
  )
  // The connection page has to work when the backend doesn't.
  const body = info || path === '/app/connection' ? children
    : error ? <><Bar title="Not connected" /><div className="page"><Failure message={error} onRetry={() => setAttempt((n) => n + 1)}><Link className="button small" href="/app/connection">Change the connection</Link></Failure></div></>
    : <Loading what="your workspace" />
  return (
    <WorkspaceProvider value={workspace}>
      <AgentProvider>
        <Frame body={body} find={info && (() => setFinding(true))} side={info && <>
          {connection.kind === 'studio' && info.subscription && <PlanPicker current={info.subscription} onChange={subscription => {
            const { providers, segments, inputs } = subscription.plans[subscription.tier]
            setInfo(prev => prev && { ...prev, subscription, limits: { providers, segments, inputs } })
            setAttempt(n => n + 1)
          }} />}
          <Side />
        </>} dock={info && <Dock />} />
        {finding && info && <QuickFind onClose={() => setFinding(false)} />}
      </AgentProvider>
    </WorkspaceProvider>
  )
}

function Frame({ body, find, side, dock }: { body: ReactNode; find?: () => void; side?: ReactNode; dock?: ReactNode }) {
  const path = usePathname(), guided = isGuided(path), agent = useAgent()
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
      <ActivityBar />
      <a className="skip" href="#main">Skip to content</a>
      <div className={agent?.open && !guided ? 'shell docked' : 'shell'}>
        <div className={open ? 'sidebar open' : 'sidebar'}>
          <div className="sidebar-top">
            <Link href="/" aria-label="Evolvio home"><Wordmark /></Link>
            <button type="button" className="icon-button menu" aria-expanded={open} aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
          </div>
          <nav className="segments" aria-label="View">
            <Link href="/app/guide" aria-current={guided ? 'true' : undefined} title="The agent plans it for you">Guided</Link>
            <Link href="/app" aria-current={guided ? undefined : 'true'} title="Every setting and number">Technical</Link>
          </nav>
          <div className="sidebar-body">
            {guided ? <Link className="side-item" href="/app/guide" aria-current={path === '/app/guide' ? 'page' : undefined}><PenLine aria-hidden />New plan</Link> : (
              <>
                <div>
                  {find && <button type="button" className="side-item" onClick={find}><Search aria-hidden />Find<kbd>{mac ? '⌘K' : 'Ctrl K'}</kbd></button>}
                  <Link className="side-item" href="/app/new" aria-current={path === '/app/new' ? 'page' : undefined}><Plus aria-hidden />New evaluation</Link>
                </div>
                <nav aria-label="Main">{NAV.map(({ href, name, Icon }) => <Link key={href} className="side-item" href={href} aria-current={path === href ? 'page' : undefined}><Icon aria-hidden />{name}</Link>)}</nav>
              </>
            )}
            {side}
          </div>
          <div className="sidebar-foot"><ThemeSwitch /></div>
        </div>
        <main id="main" ref={main} tabIndex={-1}>{body}</main>
        {!guided && dock}
      </div>
    </>
  )
}

function Side() {
  const { backend, connection, info, changes } = useWorkspace()
  const path = usePathname(), guided = isGuided(path), base = guided ? '/app/guide/' : '/app/evaluations/'
  const [recent, setRecent] = useState<EvaluationSummary[]>([])
  // The evaluations page reports errors. Here a failed load just shows no shortcuts.
  useEffect(() => {
    const stop = new AbortController()
    backend.listEvaluations(info.projects[0].id, stop.signal).then((list) => stop.signal.aborted || setRecent(list.slice(0, guided ? 12 : 7)), () => {})
    return () => stop.abort()
  }, [backend, info, path, changes, guided])
  return (
    <>
      {recent.length > 0 && (
        <nav aria-label={guided ? 'Your plans' : 'Recent evaluations'}>
          <h2>{guided ? 'Your plans' : 'Recent'}</h2>
          {recent.map((e) => <Link key={e.id} className="side-item" href={base + e.id} aria-current={path === base + e.id || path.startsWith(`${base + e.id}/`) ? 'page' : undefined}><StatusIcon result={e.result} /><span>{e.name}</span></Link>)}
        </nav>
      )}
      {!guided && <SourceNote backend={backend} connection={connection} info={info} />}
    </>
  )
}

function SourceNote({ backend, connection, info }: { backend: Backend; connection: Connection; info: Info }) {
  return (
    <Link className="connected-to" href="/app/connection">
      <strong>{info.name}</strong>
      <span>{info.fake ? 'Made-up companies and results' : 'Live services, private to this browser'}</span>
      {backend.kind === 'http' && connection.kind === 'http' && <span>{connection.url}</span>}
    </Link>
  )
}
