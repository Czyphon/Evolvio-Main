import { Ban, Check, CircleDashed, CircleSlash, Clock, Flag, HelpCircle, Play, X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Rate, Result } from '../backend/contract.ts'
import { num, pct, RESULT_TEXT, share } from '../format.ts'

/** The brand's logo. Its links carry the name, so the picture itself is silent. */
// eslint-disable-next-line @next/next/no-img-element
export const Wordmark = () => <img className="wordmark" src="/logo.svg" width="1364" height="296" alt="" />

/** A provider's letter in its color, like the symbol of a train line. The letter does the work where color can't. */
export const LETTERS = ['A', 'B', 'C']
export const Bullet = ({ slot }: { slot: number }) => <b className={`bullet line-${slot}`} aria-hidden="true">{LETTERS[slot]}</b>
export const ProviderName = ({ slot, name }: { slot: number; name: string }) => <span className="provider-name"><Bullet slot={slot} />{name}</span>

export const Failure = ({ message, onRetry, children }: { message: string; onRetry?: () => void; children?: ReactNode }) => (
  <div className="failure" role="alert"><p>{message}</p>{children}{onRetry && <button type="button" className="button small" onClick={onRetry}>Try again</button>}</div>
)
export const Loading = ({ what }: { what: string }) => <p className="loading" role="status">Loading {what}</p>
export const Warnings = ({ list }: { list: string[] }) => list.length > 0 && <ul className="warnings">{list.map((w) => <li key={w}>{w}</li>)}</ul>

const LOOK: Record<Result, [LucideIcon, string]> = {
  holds: [Check, 'solid'], missed: [X, 'outline'], no_route: [CircleSlash, 'outline'], not_enough_data: [HelpCircle, 'dashed'],
  route_found: [Flag, 'way'], untested: [Flag, 'way'], ready: [Play, 'plain'], running: [Clock, 'plain'], stopped: [Ban, 'outline'], failed: [CircleDashed, 'outline'],
}
export function ResultTag({ result }: { result: Result }) {
  const [Icon, look] = LOOK[result]
  return <span className={`tag ${look}`}><Icon aria-hidden />{RESULT_TEXT[result]}</span>
}

/** A share with the range it could really be in. */
export function RateView({ rate, slot, digits = 1 }: { rate: Rate; slot?: number; digits?: number }) {
  if (!rate.of) return <span className="soft">Not checked</span>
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
