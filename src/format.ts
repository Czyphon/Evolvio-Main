import type { AttemptResult, Outcome, Rate, Result } from './backend/contract.ts'

export const num = (n: number) => n.toLocaleString('en-US')
export const share = (r: Rate) => (r.of ? r.count / r.of : 0)
export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`
export const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Prices per call are fractions of a cent, so they keep more digits. */
export const price = (n: number) => (n === 0 ? '$0' : n >= 0.1 ? usd(n) : `$${n.toFixed(4).replace(/0$/, '')}`)
export const ms = (n: number | null) => (n === null ? 'No data' : n >= 1000 ? `${Number((n / 1000).toFixed(2))}\u00a0s` : `${Math.round(n)}\u00a0ms`)
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`
export const signed = (n: number, show: (n: number) => string) => (Math.abs(n) < 1e-9 ? 'The same' : `${n > 0 ? '+' : '−'}${show(Math.abs(n))}`)

export const OUTCOME_TEXT: Record<Outcome, string> = {
  usable: 'Usable', wrong_value: 'Wrong value', missing_field: 'Required field missing', unverified: 'No known answer to check',
  no_match: 'No match found', malformed: 'Unreadable response', rate_limited: 'Rate limited', timeout: 'Timed out', unavailable: 'Provider was down', rejected: 'Request refused',
}
export const ATTEMPT_TEXT: Record<AttemptResult, string> = {
  answered: 'Answered', no_match: 'No match found', malformed: 'Unreadable response', rate_limited: 'Rate limited', timeout: 'Timed out', unavailable: 'Provider was down', rejected: 'Request refused',
}
export const RESULT_TEXT: Record<Result, string> = {
  ready: 'Ready to run', running: 'Running', stopped: 'Stopped early', failed: 'Failed', route_found: 'Route found', no_route: 'No route fits',
  not_enough_data: 'Not enough evidence', untested: 'Route not tested', holds: 'Route holds up', missed: 'Missed on unseen inputs',
}
