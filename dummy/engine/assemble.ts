// Turns a rough draft, usually an agent's, into a complete workflow, or says exactly what is wrong with it.

import type { Component, Connection, Quote, Workflow } from '../../src/workflow/contract.ts'
import { carries, FORMATS, PORTS, price, refuse, TAKES } from './workflow.ts'

export interface Service { id: string; name: string; workload: string; micros: number; live: boolean }
export interface RoughPart { id: string; type: string; name?: string; service?: string; share?: number; max?: number; items?: number; usdPer1000?: number; note?: string; gives?: string[]; needs?: string[]; field?: string; is?: string; value?: string }
export interface Rough { name?: string; per?: string; components: RoughPart[]; connections: { from: string; port?: string; to: string }[] }
export type Assembled = { workflow: Workflow; quote: Quote; problems: string[] }

const NAMES: Record<Component['type'], string> = { input: 'Inputs', source: 'Your own service', check: 'Check the answer', transform: 'Work it out', output: 'Result', cache: 'Remember answers', split: 'Split', filter: 'Only what’s needed', limit: 'Limit', merge: 'Join', vote: 'Compare answers', review: 'Ask a person', note: 'Note' }
const between = (n: unknown, low: number, high: number, or: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : or)
/** A share, whether it was written as 0.2 or 20. */
const part = (n: unknown, or: number) => between(typeof n === 'number' && n > 1 ? n / 100 : n, 0, 1, or)

export function blankPart(type: Component['type'], id: string): Component {
  const base = { id, name: NAMES[type] }
  switch (type) {
    case 'input': return { ...base, type, items: 1000 }
    case 'source': return { ...base, type, provider: '', gives: [], perItem: 1, unitMicros: 0, passRate: 0.95 }
    case 'check': return { ...base, type, rule: 'Every required field has a value.' }
    case 'transform': return { ...base, type, takes: [], gives: [], unitMicros: 0 }
    case 'output': return { ...base, type, takes: [] }
    case 'cache': return { ...base, type, hitRate: 0.3 }
    case 'split': return { ...base, type, share: 0.5 }
    case 'filter': return { ...base, type, keepRate: 0.7, test: null }
    case 'limit': return { ...base, type, max: 500 }
    case 'vote': return { ...base, type, agreeRate: 0.9 }
    case 'review': return { ...base, type, unitMicros: 500_000, passRate: 0.98 }
    case 'merge': case 'note': return { ...base, type }
  }
}

export function buildPart(p: RoughPart, id: string, services: Service[], problems: string[], was?: Component): Component | undefined {
  if (!Object.hasOwn(PORTS, p.type)) { problems.push(`"${p.type}" is not a kind of component. Use ${Object.keys(PORTS).join(', ')}.`); return }
  const type = p.type as Component['type'], base = was?.type === type ? was : blankPart(type, id), name = (type === 'note' ? p.note ?? p.name : p.name)?.trim().slice(0, type === 'note' ? 400 : 80)
  const c = { ...base, id, ...(name && !(was && base === was) && { name }) } as Component, cents = p.usdPer1000 === undefined ? undefined : Math.round(between(p.usdPer1000, 0, 1e6, 0) * 1000)
  switch (c.type) {
    case 'input': return { ...c, items: Math.round(between(p.items, 1, 10_000_000, c.items)) }
    case 'source': {
      const s = p.service ? services.find((x) => x.id === p.service) : undefined
      if (p.service && !s) {
        const kind = services.filter((x) => x.workload === p.service)
        problems.push(kind.length ? `"${p.service}" is a kind of data, not a service. Use one of ${kind.slice(0, 6).map((x) => x.id).join(', ')}.` : `There is no service "${p.service}". Use an id from the list, or leave it out for one that isn’t listed.`)
      }
      if (s && !(was?.type === 'source' && was.provider === s.id)) return { ...blankPart('source', id), type: 'source', name: s.name.slice(0, 80), provider: s.id, gives: FORMATS[s.workload] ?? [], unitMicros: cents ?? s.micros, passRate: part(p.share, 0.95), perItem: 1 }
      return { ...c, ...(p.gives && { gives: p.gives.slice(0, 8) }), ...(cents !== undefined && { unitMicros: cents }), ...(p.share !== undefined && !c.measured && { passRate: part(p.share, c.passRate) }) }
    }
    case 'check': return { ...c, ...(p.note && { rule: p.note.slice(0, 200) }) }
    case 'transform': return { ...c, ...(p.needs && { takes: p.needs.slice(0, 8) }), ...(p.gives && { gives: p.gives.slice(0, 8) }), ...(cents !== undefined && { unitMicros: cents }) }
    case 'output': return { ...c, ...(p.needs && { takes: p.needs.slice(0, 8) }) }
    case 'cache': return { ...c, hitRate: part(p.share, c.hitRate) }
    case 'split': return { ...c, share: part(p.share, c.share) }
    case 'filter': return { ...c, keepRate: part(p.share, c.keepRate), test: p.field ? { field: p.field.slice(0, 60), is: (['filled', 'equal', 'contains', 'over', 'under'] as const).find((x) => x === p.is) ?? 'filled', value: (p.value ?? '').slice(0, 120) } : c.test }
    case 'limit': return { ...c, max: Math.round(between(p.max, 1, 10_000_000, c.max)) }
    case 'vote': return { ...c, agreeRate: part(p.share, c.agreeRate) }
    case 'review': return { ...c, ...(cents !== undefined && { unitMicros: cents }), passRate: part(p.share, c.passRate) }
    default: return c
  }
}

/** `on` is the workflow being changed, when there is one. Parts that keep their id keep their own name and numbers. */
export function assemble(rough: Rough, services: Service[], on?: Workflow): Assembled {
  const problems: string[] = [], used = new Set<string>(), names = new Map<string, string>(), components: Component[] = []
  for (const p of rough.components.slice(0, 80)) {
    let id = p.id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || p.type
    if (used.has(id)) { problems.push(`Two components are called "${p.id}". Give each its own id.`); while (used.has(id)) id += '-2' }
    used.add(id)
    names.set(p.id, id)
    const c = buildPart(p, id, services, problems, on?.components.find((x) => x.id === id))
    if (c) components.push(c)
  }
  // A model is never sent someone's notes, so it can't be the one to drop them.
  for (const n of on?.components ?? []) if (n.type === 'note' && !used.has(n.id)) components.push(n)
  let w: Workflow = { ...(on?.equity && { equity: on.equity }), schemaVersion: 2, name: (rough.name?.trim() || on?.name || 'New workflow').slice(0, 80), per: ['run', 'day', 'week', 'month'].includes(rough.per ?? '') ? rough.per! : on?.per ?? 'month', components, connections: [], evidence: on?.evidence ?? null, note: on?.note ?? '' }
  // Data that has nothing to do with each other can't be told apart by the engine unless every format is known.
  for (const x of rough.connections.slice(0, 160)) {
    const from = components.find((c) => c.id === (names.get(x.from) ?? x.from)), to = components.find((c) => c.id === (names.get(x.to) ?? x.to))
    if (!from || !to) { problems.push(`The connection from "${x.from}" to "${x.to}" names a component that isn’t there.`); continue }
    const ways = PORTS[from.type], wanted = TAKES[to.type], fits = ways.filter((p) => p.carries === wanted), asked = ways.find((p) => p.port === x.port)
    const port = asked && asked.carries === wanted ? asked.port : fits.length === 1 ? fits[0].port : undefined
    if (!port && from.type === 'source' && wanted === 'items') { problems.push(`${from.id} gives answers, and ${to.id} takes items. Put a check after ${from.id}, and connect its fail to ${to.id} and its pass to an output.`); continue }
    if (!port) { problems.push(ways.length ? `${from.id} can’t feed ${to.id}${x.port ? ` from "${x.port}"` : ''}. Its ports are ${ways.map((p) => `${p.port} (${carries(from.type, p.port)})`).join(', ')}, and a ${to.type} takes ${wanted ?? 'nothing'}.` : `${from.id} is a${/^[aeiou]/.test(from.type) ? 'n' : ''} ${from.type}, so nothing leaves it.`); continue }
    const next: Connection = { from: from.id, port, to: to.id }, why = refuse(w, next)
    if (why) problems.push(`${from.id} to ${to.id}: ${why}`)
    else if (!w.connections.some((c) => c.from === next.from && c.port === next.port && c.to === next.to)) w = { ...w, connections: [...w.connections, next] }
  }
  const quote = price(w)
  for (const c of w.components) if (c.type !== 'note' && !quote.parts[c.id]?.on && c.type !== 'output') problems.push(`${c.id} isn’t on a way from an input to an output. Connect it or leave it out.`)
  if (!w.components.some((c) => c.type === 'split')) for (const c of w.components) {
    const from = [...new Set(w.connections.filter((x) => x.to === c.id).map((x) => x.from))]
    if (c.type === 'check' && from.length > 1) problems.push(`${c.id} gets answers from ${from.join(' and ')}. To compare answers for the same items, use a vote. For a backup, connect the first source’s check to the second source through fail.`)
  }
  for (const c of w.components) if (quote.parts[c.id]?.on || w.connections.some(x => x.to === c.id)) for (const p of PORTS[c.type]) if (p.carries === 'data' && !w.connections.some((x) => x.from === c.id && x.port === p.port)) problems.push(`${c.id}.${p.port} goes nowhere, so those answers are lost. Connect it on towards an output.`)
  problems.push(...quote.issues.filter((i) => i.level === 'stop').map((i) => i.text))
  return { workflow: w, quote, problems: [...new Set(problems)] }
}

export interface Wish { services: string[]; items?: number; per?: string; cache?: boolean; vote?: boolean; review?: boolean; limit?: number }
/** A sound workflow for the usual wishes, for when no model is there to draft one. */
export function compose({ services: ids, items = 10_000, per = 'month', cache, vote, review, limit }: Wish, services: Service[]): Assembled {
  const selected = ids.map((id) => services.find((s) => s.id === id)).filter((s): s is Service => !!s), parts: RoughPart[] = [{ id: 'input', type: 'input', items }], wires: Rough['connections'] = []
  const [a, b] = selected
  let from = 'input', port = 'items'
  const then = (p: RoughPart, out: string) => { parts.push(p); wires.push({ from, port, to: p.id }); from = p.id; port = out }
  if (limit) then({ id: 'limit', type: 'limit', max: limit }, 'items')
  if (cache) { then({ id: 'cache', type: 'cache' }, 'miss'); wires.push({ from: 'cache', port: 'hit', to: 'output' }) }
  const start = { from, port }, last = { from: '', port: '' }
  if (vote && b) {
    parts.push({ id: 'compare', type: 'vote' })
    for (const s of [a, b]) { parts.push({ id: s.id, type: 'source', service: s.id }); wires.push({ ...start, to: s.id }, { from: s.id, port: 'data', to: 'compare' }) }
    wires.push({ from: 'compare', port: 'pass', to: 'output' })
    Object.assign(last, { from: 'compare', port: 'fail' })
  } else {
    then({ id: a.id, type: 'source', service: a.id }, 'data')
    then({ id: 'check', type: 'check' }, 'fail')
    wires.push({ from: 'check', port: 'pass', to: 'output' })
    Object.assign(last, { from: 'check', port: 'fail' })
  }
  const spares = selected.slice(vote && b ? 2 : 1)
  for (const [i, spare] of spares.entries()) {
    parts.push({ id: spare.id, type: 'source', service: spare.id })
    wires.push({ ...last, to: spare.id })
    if (review || i < spares.length - 1) {
      const check = 'check-' + (i + 2)
      parts.push({ id: check, type: 'check' })
      wires.push({ from: spare.id, port: 'data', to: check }, { from: check, port: 'pass', to: 'output' })
      Object.assign(last, { from: check, port: 'fail' })
    } else wires.push({ from: spare.id, port: 'data', to: 'output' })
  }
  if (review) { parts.push({ id: 'person', type: 'review' }); wires.push({ ...last, to: 'person' }, { from: 'person', port: 'data', to: 'output' }) }
  parts.push({ id: 'output', type: 'output' })
  return assemble({ name: `${a.name}${b ? ` with ${b.name}` : ''}`, per, components: parts, connections: wires }, services)
}
