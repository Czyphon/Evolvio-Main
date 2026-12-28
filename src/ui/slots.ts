import type { Route } from '../backend/contract.ts'

/** Which letter and color each provider has. It never changes within an evaluation. */
export type Slots = Record<string, { slot: number; name: string }>
export const slotsOf = (providers: { id: string; name: string }[]): Slots => Object.fromEntries(providers.map(({ id, name }, slot) => [id, { slot, name }]))
export const routeText = (route: Route, slots: Slots) => (route.then ? `${slots[route.first].name}, then ${slots[route.then].name}` : `${slots[route.first].name} only`)
