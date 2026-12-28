'use client'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useActivity } from '../ui/Progress.tsx'
import { BackendError, isActive, type Additions, type Backend, type Connection, type Evaluation, type Info, type Run } from '../backend/index.ts'

export interface Workspace {
  backend: Backend
  connection: Connection
  connect: (next: Connection) => void
  info: Info
  /** Goes up whenever something was created or changed, so lists elsewhere reload. */
  changes: number
  changed: () => void
}
const Context = createContext<Workspace | null>(null)
export const WorkspaceProvider = Context.Provider
export function useWorkspace() {
  const workspace = useContext(Context)
  if (!workspace) throw new Error('useWorkspace needs a WorkspaceProvider')
  return workspace
}
export const useProject = () => useWorkspace().info.projects[0].id

export const messageOf = (error: unknown) => (error instanceof BackendError ? error.message : 'Something went wrong on this page. Reload it to try again.')

/** Loads when `key` changes, and again on retry. The last data stays up while newer data loads. */
export function useLoad<T>(key: string, load: (backend: Backend, signal: AbortSignal) => Promise<T>) {
  const { backend } = useWorkspace()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ key: string; data?: T; error?: string; busy: boolean }>({ key, busy: true })
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    const stop = new AbortController()
    setState((old) => ({ key, data: old.key === key ? old.data : undefined, busy: true }))
    latest.current(backend, stop.signal).then(
      (data) => stop.signal.aborted || setState({ key, data, busy: false }),
      (error) => stop.signal.aborted || setState((old) => ({ ...old, error: messageOf(error), busy: false })),
    )
    return () => stop.abort()
  }, [backend, key, attempt])
  return { ...state, retry: useCallback(() => setAttempt((n) => n + 1), []) }
}

export const POLL_MS = 1000

/** An evaluation and its run, followed until the run ends. A failed update keeps the last known
 *  state on screen and keeps trying. */
export function useEvaluation(id: string) {
  const { backend, changes } = useWorkspace()
  const [evaluation, setEvaluation] = useState<Evaluation>()
  const [run, setRun] = useState<Run | null>(null)
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let failed = 0
    const poll = async () => {
      let again = false
      try {
        const next = await backend.getEvaluation(id, stop.signal)
        const nextRun = next.runId ? await backend.getRun(next.runId, stop.signal) : null
        if (stop.signal.aborted) return
        setEvaluation(next)
        setRun(nextRun)
        setError(undefined)
        failed = 0
        again = !!nextRun && isActive(nextRun.status)
      } catch (e) {
        if (stop.signal.aborted) return
        setError(messageOf(e))
        again = !(e instanceof BackendError && e.code === 'not_found') && ++failed < 30
      }
      if (again) timer = setTimeout(poll, POLL_MS * Math.min(5, failed + 1))
    }
    poll()
    return () => { stop.abort(); clearTimeout(timer) }
  }, [backend, id, attempt, changes])
  return { evaluation, run, error, reload: useCallback(() => setAttempt((n) => n + 1), []) }
}
export type Followed = { evaluation: Evaluation; run: Run | null; reload: () => void }

/** Runs one action at a time and keeps its error. */
export function useAction(label?: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useActivity(busy ? label : undefined)
  const act = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try { await work() } catch (e) { setError(messageOf(e)) }
    setBusy(false)
  }, [])
  return { busy, error, act }
}

export type Added = Additions & { /** The backend can't benchmark more providers on this run. */ fixed?: boolean }
/** A run together with whatever has been benchmarked on its inputs since, followed while another one is going. */
export function useAdditions(runId: string | undefined) {
  const { backend } = useWorkspace(), [stamp, setStamp] = useState(0), [running, setRunning] = useState<Run | null>(null), [last, setLast] = useState<{ runId?: string; data?: Added }>({})
  const { data, error } = useLoad(`additions/${runId}/${stamp}`, async (b, signal): Promise<Added | undefined> => {
    if (!runId) return
    try { return await b.getAdditions(runId, signal) } catch (e) {
      // Older backends don't know about this. Wiring by hand still works on what the run recorded.
      if (!(e instanceof BackendError) || e.code !== 'not_found') throw e
      return { fixed: true, providers: [], running: null, benchmark: (await b.getRun(runId, signal)).benchmark, cases: (await b.getCases(runId, signal)).cases.filter((c) => c.split === 'training') }
    }
  })
  const reload = useCallback(() => setStamp((n) => n + 1), [])
  useEffect(() => { if (data) { setLast({ runId, data }); setRunning(data.running) } }, [data, runId])
  const active = running?.id
  useEffect(() => {
    if (!active) return
    let stop = false, timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await backend.getRun(active)
        if (stop) return
        setRunning(next)
        if (!isActive(next.status)) return reload()
      } catch { /* The next try may work. */ }
      if (!stop) timer = setTimeout(poll, POLL_MS)
    }
    timer = setTimeout(poll, POLL_MS)
    return () => { stop = true; clearTimeout(timer) }
  }, [backend, active, reload])
  return { data: last.runId === runId ? last.data : undefined, running: running && isActive(running.status) ? running : null, ended: running && !isActive(running.status) ? running : null, error, reload, follow: setRunning }
}
