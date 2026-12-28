import { Progress } from './Progress.tsx'
import type { CSSProperties, ReactNode, Ref } from 'react'
import type { Rate, Result } from '../backend/contract.ts'
import { num, pct, RESULT_TEXT, share } from '../format.ts'

/** The brand's logo. Its links carry the name, so the picture itself is silent. The stylesheet shows the drawing that suits the theme. */
export const Wordmark = () => (
  <>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="wordmark for-dark" src="/logo.svg" width="1364" height="296" alt="" />
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="wordmark for-light" src="/logo-dark.svg" width="1364" height="296" alt="" />
  </>
)

/** A provider's letter in its color. The letter does the work where color can't. */
export const LETTERS = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
export const Bullet = ({ slot }: { slot: number }) => <b className={`bullet line-${slot}`} aria-hidden="true">{LETTERS[slot]}</b>
export const ProviderName = ({ slot, name }: { slot: number; name: string }) => <span className="provider-name"><Bullet slot={slot} />{name}</span>

export const Failure = ({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) => (
  <div className="failure" role="alert"><p>{message}</p>{children}{onRetry && <button type="button" className="button small" onClick={onRetry}>Try again</button>}</div>
)
export const Loading = ({ what }: { what: string }) => <span className="loading"><Progress label={'Loading ' + what} /></span>
export const Warnings = ({ list }: { list: string[] }) => list.length > 0 && <ul className="plain">{list.map((w) => <li key={w}>{w}</li>)}</ul>

/** A part of a report that can be folded away. */
export const Block = ({ title, ref, children }: { title: string; ref?: Ref<HTMLDetailsElement>; children: ReactNode }) => (
  <details className="block" ref={ref} open><summary><h2 className="head">{title}</h2></summary><div className="block-body">{children}</div></details>
)

/** Drawn differently for each result, so none of them depends on color. */
const DRAWING: Record<Result, ReactNode> = {
  ready: <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.3" />,
  running: <><circle cx="8" cy="8" r="6" /><path d="M8 8V4.5A3.5 3.5 0 0 1 11.5 8Z" fill="currentColor" stroke="none" /></>,
  route_found: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none" /></>,
  untested: <><circle cx="8" cy="8" r="6" /><path d="M8 4.2a3.8 3.8 0 0 1 0 7.6Z" fill="currentColor" stroke="none" /></>,
  holds: <><circle cx="8" cy="8" r="6.7" fill="currentColor" stroke="none" /><path d="m5.2 8.2 2 2 3.7-4.1" stroke="var(--bg)" /></>,
  missed: <><circle cx="8" cy="8" r="6" /><path d="m5.9 5.9 4.2 4.2m0-4.2-4.2 4.2" /></>,
  failed: <><circle cx="8" cy="8" r="6" /><path d="M8 4.8v3.6m0 2.3v.1" /></>,
  no_route: <><circle cx="8" cy="8" r="6" /><path d="M5.3 8h5.4" /></>,
  not_enough_data: <><circle cx="8" cy="8" r="6" strokeDasharray="1 2.15" /><path d="M5.6 8h.1m2.2 0h.1m2.2 0h.1" /></>,
  stopped: <><circle cx="8" cy="8" r="6" /><rect x="6" y="6" width="4" height="4" fill="currentColor" stroke="none" /></>,
}
export const StatusIcon = ({ result }: { result: Result }) => <svg className={`status-icon ${result}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{DRAWING[result]}</svg>
export const ResultTag = ({ result }: { result: Result }) => <span className={`status pill ${result}`}><StatusIcon result={result} />{RESULT_TEXT[result]}</span>

const SQUARES = 20, LINES = Array.from('abcdefgh', key => `var(--line-${key})`)
/** Twenty squares for all of the inputs, filled from the left. A part with a slot takes that provider's color. */
export function Cells({ parts }: { parts: { slot?: number; share: number }[] }) {
  let end = 0
  const spans = parts.map((p) => ({ slot: p.slot, from: end * SQUARES, to: (end += p.share) * SQUARES }))
  return (
    <span className="cells" aria-hidden="true">
      {Array.from({ length: SQUARES }, (_, n) => {
        const inside = spans.map((s) => ({ slot: s.slot, on: Math.min(n + 1, s.to) - Math.max(n, s.from) })).filter((s) => s.on > 0.002)
        const [first, next] = inside, full = inside.reduce((sum, s) => sum + s.on, 0) > 0.998
        const style = { '--on': pct(first?.on ?? 0), ...(next && { '--next': next.slot === undefined ? 'var(--text-3)' : LINES[next.slot % LINES.length] }) } as CSSProperties
        return <i key={n} className={`${next ? 'both' : full ? 'full' : 'part'}${first?.slot === undefined ? '' : ` line-${first.slot}`}`} style={style} />
      })}
    </span>
  )
}

/** A share with the range it could really be in. */
export function RateView({ rate, slot, digits = 1 }: { rate: Rate; slot?: number; digits?: number }) {
  if (!rate.of) return <span className="quiet">Not checked</span>
  return (
    <div className="rate">
      <strong>{pct(share(rate), digits)}</strong>
      {slot !== undefined && (
        <span className={`range line-${slot}`} aria-hidden="true">
          <i style={{ left: pct(rate.low), width: pct(rate.high - rate.low) }} /><b style={{ left: pct(share(rate)) }} />
        </span>
      )}
      <small>{num(rate.count)} of {num(rate.of)}{slot !== undefined && <span>likely {pct(rate.low, 0)} to {pct(rate.high, 0)}</span>}</small>
    </div>
  )
}
