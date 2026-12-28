'use client'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { BackendError, isActive, type Backend, type Connection, type Evaluation, type Info, type Run } from '../backend/index.ts'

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
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const act = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try { await work() } catch (e) { setError(messageOf(e)) }
    setBusy(false)
  }, [])
  return { busy, error, act }
}
