import type { Route } from '../backend/contract.ts'
import { pct } from '../format.ts'
import { Bullet, LETTERS } from './bits.tsx'

export type Slots = Record<string, { slot: number; name: string }>
export const slotsOf = (providers: { id: string; name: string }[]): Slots => Object.fromEntries(providers.map(({ id, name }, slot) => [id, { slot, name }]))
export const routeText = (route: Route, slots: Slots) => (route.then ? `${slots[route.first].name}, then ${slots[route.then].name}` : `${slots[route.first].name} only`)

const FULL = 14
/** One segment's route, drawn like a train line. The second leg is as thick as the share of inputs that reach it. */
export function RouteLine({ route, slots, second }: { route: Route; slots: Slots; second?: number | null }) {
  const first = slots[route.first], then = route.then ? slots[route.then] : null
  const thick = second === null || second === undefined ? FULL / 2 : Math.max(3, FULL * second)
  return (
    <div className={then ? 'route two' : 'route'} role="img" aria-label={`${routeText(route, slots)}${then && second !== undefined && second !== null ? `. ${pct(second, 0)} of inputs need the second call` : ''}`}>
      <div className="leg">
        <span className="leg-name"><Bullet slot={first.slot} />{first.name}</span>
        <i className={`track line-${first.slot}`} style={{ height: FULL }} />
      </div>
      {then && (
        <>
          <svg className="change" width="64" height="58" viewBox="0 0 64 58" aria-hidden="true">
            <path d={`M2 ${FULL / 2}L62 51`} fill="none" stroke="currentColor" strokeWidth={thick} />
            <circle cx="2" cy={FULL / 2} r="9" /><circle cx="62" cy="51" r="9" />
          </svg>
          <div className="leg second">
            <i className={`track line-${then.slot}`} style={{ height: thick }} />
            <span className="leg-name"><Bullet slot={then.slot} />{then.name}{second !== undefined && second !== null && <small>gets the {pct(second, 0)} that fail the checks</small>}</span>
          </div>
        </>
      )}
    </div>
  )
}

/** The short form for tables. */
export function RouteChip({ route, slots }: { route: Route; slots: Slots }) {
  const { slot } = slots[route.first]
  return (
    <span className="route-chip" aria-label={routeText(route, slots)} role="img" title={routeText(route, slots)}>
      <b className={`bullet line-${slot}`}>{LETTERS[slot]}</b>
      {route.then && <><i /><b className={`bullet line-${slots[route.then].slot}`}>{LETTERS[slots[route.then].slot]}</b></>}
    </span>
  )
}
