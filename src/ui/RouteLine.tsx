import { ArrowRight } from 'lucide-react'
import type { Route } from '../backend/contract.ts'
import { pct } from '../format.ts'
import { Bullet, Cells, ProviderName } from './bits.tsx'
import { routeText, type Slots } from './slots.ts'

/** One segment's route. The squares are all of its inputs, colored by who gets the last call. */
export function RouteLine({ route, slots, second }: { route: Route; slots: Slots; second?: number | null }) {
  const first = slots[route.first], then = route.then ? slots[route.then] : null, share = then ? second ?? 0 : 0
  return (
    <div className="route" role="img" aria-label={`${routeText(route, slots)}${share ? `. ${pct(share, 0)} of inputs need the second call` : ''}`}>
      <div className="route-names">
        <ProviderName slot={first.slot} name={first.name} />
        {then && <><ArrowRight aria-hidden /><ProviderName slot={then.slot} name={then.name} /></>}
        {share > 0 && <small>gets the {pct(share, 0)} that fail the checks</small>}
      </div>
      <Cells parts={[{ slot: first.slot, share: 1 - share }, ...(then ? [{ slot: then.slot, share }] : [])]} />
    </div>
  )
}

/** The short form for tables. */
export const RouteChip = ({ route, slots }: { route: Route; slots: Slots }) => (
  <span className="route-chip" aria-label={routeText(route, slots)} role="img" title={routeText(route, slots)}>
    <Bullet slot={slots[route.first].slot} />{route.then && <><ArrowRight aria-hidden /><Bullet slot={slots[route.then].slot} /></>}
  </span>
)
