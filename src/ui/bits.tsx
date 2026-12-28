import type { CSSProperties, ReactNode, Ref } from 'react'
import type { Rate, Result } from '../backend/contract.ts'
import { num, pct, RESULT_TEXT, share } from '../format.ts'

/** The brand's logo. Its links carry the name, so the picture itself is silent. */
// eslint-disable-next-line @next/next/no-img-element
export const Wordmark = ({ dark }: { dark?: boolean }) => <img className="wordmark" src={dark ? '/logo-dark.svg' : '/logo.svg'} width="1364" height="296" alt="" />

/** A provider's letter in its color. The letter does the work where color can't. */
export const LETTERS = ['A', 'B', 'C']
export const Bullet = ({ slot }: { slot: number }) => <b className={`bullet line-${slot}`} aria-hidden="true">{LETTERS[slot]}</b>
export const ProviderName = ({ slot, name }: { slot: number; name: string }) => <span className="provider-name"><Bullet slot={slot} />{name}</span>

export const Failure = ({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) => (
  <div className="failure" role="alert"><p>{message}</p>{children}{onRetry && <button type="button" className="button small" onClick={onRetry}>Try again</button>}</div>
)
export const Loading = ({ what }: { what: string }) => <p className="loading" role="status">Loading {what}</p>
export const Warnings = ({ list }: { list: string[] }) => list.length > 0 && <ul className="plain">{list.map((w) => <li key={w}>{w}</li>)}</ul>

/** A part of a report that can be folded away. */
export const Block = ({ title, ref, children }: { title: string; ref?: Ref<HTMLDetailsElement>; children: ReactNode }) => (
  <details className="block" ref={ref} open><summary><h2 className="head">{title}</h2></summary><div className="block-body">{children}</div></details>
)

const LOOK: Record<Result, string> = {
  holds: 'solid', missed: 'outline', no_route: 'outline', not_enough_data: 'dashed', route_found: 'way', untested: 'way', ready: 'plain', running: 'plain', stopped: 'outline', failed: 'outline',
}
export const ResultTag = ({ result }: { result: Result }) => <span className={`tag ${LOOK[result]}`}>{RESULT_TEXT[result]}</span>

const SQUARES = 20, LINES = ['var(--line-a)', 'var(--line-b)', 'var(--line-c)']
/** Twenty squares for all of the inputs, filled from the left. A part with a slot takes that provider's color. */
export function Cells({ parts }: { parts: { slot?: number; share: number }[] }) {
  let end = 0
  const spans = parts.map((p) => ({ slot: p.slot, from: end * SQUARES, to: (end += p.share) * SQUARES }))
  return (
    <span className="cells" aria-hidden="true">
      {Array.from({ length: SQUARES }, (_, n) => {
        const inside = spans.map((s) => ({ slot: s.slot, on: Math.min(n + 1, s.to) - Math.max(n, s.from) })).filter((s) => s.on > 0.002)
        const [first, next] = inside, full = inside.reduce((sum, s) => sum + s.on, 0) > 0.998
        const style = { '--on': pct(first?.on ?? 0), ...(next && { '--next': next.slot === undefined ? 'var(--pale)' : LINES[next.slot] }) } as CSSProperties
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
