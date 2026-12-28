'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'

/** Only show a percentage when the server tells us how much work is left. */
export function Progress({ label, detail, done, total, active = true }: {
  label: string; detail?: string; done?: number; total?: number; active?: boolean
}) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (!active) return
    const start = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [active])
  const known = done !== undefined && total !== undefined && total > 0
  const percent = known ? Math.round(100 * Math.min(1, Math.max(0, done / total))) : undefined
  return <span className="task-progress">
    <span className="task-label"><span role="status">{label}</span><span>{percent !== undefined ? percent + '%' : active && seconds > 0 ? seconds + 's' : ''}</span></span>
    <span className="task-track" data-pending={!known && active} role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={known ? total : 100} aria-valuenow={known ? done : undefined} aria-valuetext={detail}>
      <span style={{ width: percent === undefined ? undefined : percent + '%' }} />
    </span>
    {detail && <span className="task-detail">{detail}</span>}
  </span>
}

// Keep concurrent actions separate. Finishing an old action must never hide a newer one.
const tasks = new Map<symbol, string>(), listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const current = () => [...tasks.values()].at(-1)
export function useActivity(label?: string) {
  useEffect(() => {
    if (!label) return
    const key = Symbol()
    const timer = setTimeout(() => { tasks.set(key, label); notify() }, 250)
    return () => { clearTimeout(timer); if (tasks.delete(key)) notify() }
  }, [label])
}
export function ActivityBar() {
  const label = useSyncExternalStore(subscribe, current, () => undefined)
  return label ? <div className="task-banner"><Progress key={label} label={label} /></div> : null
}
