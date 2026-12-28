// Prices a graph of components by following items along its connections, and works out better wirings.
// The browser and the Python service run this same file. It only uses types from elsewhere, so Node can run it as it is.

import type { Benchmark } from '../../src/backend/contract.ts'
import type { Change, Component, Connection, Issue, Proposal, Quote, Recovery, Source, Workflow } from '../../src/workflow/contract.ts'

export const wireId = (c: Connection) => `${c.from}.${c.port}>${c.to}`
type Kind = Component['type']
type Port = Connection['port']
/** The ways out of each component, and whether they carry items still to be looked up or answers. */
export const PORTS: Record<Kind, { port: Port; carries: 'items' | 'data'; label?: string }[]> = {
  input: [{ port: 'items', carries: 'items' }], source: [{ port: 'data', carries: 'data' }], transform: [{ port: 'data', carries: 'data' }], output: [], note: [],
  check: [{ port: 'pass', carries: 'data', label: 'Passes' }, { port: 'fail', carries: 'items', label: 'Fails' }],
  cache: [{ port: 'hit', carries: 'data', label: 'Known' }, { port: 'miss', carries: 'items', label: 'New' }],
  split: [{ port: 'a', carries: 'items', label: 'First share' }, { port: 'b', carries: 'items', label: 'The rest' }],
  filter: [{ port: 'items', carries: 'items' }], limit: [{ port: 'items', carries: 'items', label: 'Within' }, { port: 'over', carries: 'items', label: 'Over' }],
  merge: [{ port: 'data', carries: 'data' }], vote: [{ port: 'pass', carries: 'data', label: 'Agree' }, { port: 'fail', carries: 'items', label: 'Differ' }], review: [{ port: 'data', carries: 'data' }],
}
export const TAKES: Record<Kind, 'items' | 'data' | null> = {
  input: null, note: null, source: 'items', cache: 'items', split: 'items', filter: 'items', limit: 'items', review: 'items', check: 'data', transform: 'data', merge: 'data', vote: 'data', output: 'data',
}
export const carries = (type: Kind, port: Port) => PORTS[type].find((p) => p.port === port)?.carries

/** What a catalog provider gives, by what it is for. */
export const FORMATS: Record<string, string[]> = {
  fx_daily_reference_rate: ['EUR/USD rate'], crypto_usd: ['Crypto price'], equity_daily_bars: ['Daily bars'], current_weather: ['Celsius'], paper_metadata: ['Title'],
  tech_news: ['Story'], news: ['Headline', 'Publisher'], english_definitions: ['Definition', 'Part of speech'],
}

/** What reaches a component from everything upstream of it. A check passes on what it was given. */
function formatsFrom(w: Workflow, id: string, seen = new Set<string>()): string[] {
  const c = w.components.find((x) => x.id === id)
  if (!c || seen.has(id)) return []
  if (c.type === 'source' || c.type === 'transform') return c.gives
  seen.add(id)
  return [...new Set(w.connections.filter((x) => x.to === id && carries(w.components.find((a) => a.id === x.from)?.type ?? 'note', x.port) === 'data').flatMap((x) => formatsFrom(w, x.from, seen)))]
}
const mismatch = (gives: string[], takes: string[]) => gives.length > 0 && takes.length > 0 && !gives.some((g) => takes.includes(g))
export const reaches = (w: Workflow, from: string, to: string, seen = new Set<string>()): boolean =>
  from === to || (!seen.has(from) && !!seen.add(from) && w.connections.some((c) => c.from === from && reaches(w, c.to, to, seen)))

/** Why a connection can't be made, or nothing when it can. */
export function refuse(w: Workflow, next: Connection): string | undefined {
  const from = w.components.find((c) => c.id === next.from), to = w.components.find((c) => c.id === next.to)
  const carried = from && carries(from.type, next.port), wanted = to && TAKES[to.type]
  if (!from || !to || !carried) return 'That component isn’t here any more.'
  if (!wanted) return to.type === 'note' ? 'A note is only words.' : 'An input starts the flow, so nothing feeds it.'
  if (carried !== wanted) {
    if (to.type === 'source') return 'A source takes items, not answers. Connect an input, or what failed a check.'
    if (to.type === 'check') return 'A check looks at a source’s answers.'
    if (wanted === 'items') return `${to.name} takes items that still need an answer.`
    return next.port === 'items' ? 'Items have to go through a source first.' : 'These still need an answer, so they can only go to another source.'
  }
  if (reaches(w, to.id, from.id)) return 'That would make a loop.'
  const takes = to.type === 'transform' || to.type === 'output' ? to.takes : [], gives = formatsFrom(w, from.id)
  if (carried === 'data' && mismatch(gives, takes)) return `${to.name} needs ${takes.join(' or ')}, not ${gives.join(' or ')}.`
}

interface Flow { items: number; worst: number; pass: number; good: number; /** Which source answered, so a measured pair can be looked up. */ by?: string }
const total = (flows: Flow[], key: 'items' | 'worst' | 'pass' | 'good') => flows.reduce((sum, f) => sum + f[key], 0)

export function scenario(w: Workflow, multiplier: number, failed: string) {
  const down = w.components.find(c => c.id === failed && c.type === 'source')
  return price({ ...w, components: w.components.map(c => {
    if (c.type === 'input') return { ...c, items: Math.min(10_000_000, c.items * multiplier) }
    if (c.type === 'source' && down?.type === 'source' && (c.id === failed || (down.provider && c.provider === down.provider)))
      return { ...c, passRate: 0, usableRate: 0, measured: false }
    return c
  }) })
}

/** Expected calls, cost and usable results. Nothing is called. */
export function price(whole: Workflow): Quote {
  const w = { ...whole, components: whole.components.filter((c) => c.type !== 'note') }
  const byId = new Map(w.components.map((c) => [c.id, c])), wires = w.connections.filter((c) => byId.has(c.from) && byId.has(c.to))
  const into = (id: string) => wires.filter((c) => c.to === id), outOf = (id: string) => wires.filter((c) => c.from === id)
  const issues: Issue[] = [], parts: Quote['parts'] = {}, flows = new Map<string, Flow>(), { on, order } = shape(w.components, wires)
  if (order.length < w.components.length) issues.push({ level: 'stop', at: w.components.find((c) => !order.includes(c))!.id, text: 'These components feed each other in a loop. Remove one of the connections.' })

  let calls = 0, callLimit = 0, apiMicros = 0, workMicros = 0, demand = w.components.filter((c) => c.type === 'input' && on(c.id)).reduce((sum, c) => sum + (c.type === 'input' ? c.items : 0), 0)
  const outputs: Quote['outputs'] = []
  // Walk in dependency order. Parallel branches share a stage, while a
  // fallback adds a stage even when filters sit between it and the check.
  const depth = new Map<string, number>()
  for (const c of order) {
    const used = on(c.id), given = into(c.id).filter((x) => on(x.from)).map((x) => flows.get(wireId(x))).filter((f): f is Flow => !!f), items = c.type === 'input' ? c.items : total(given, 'items'), worst = c.type === 'input' ? c.items : total(given, 'worst')
    const part = parts[c.id] = { on: used, items: used ? items : 0, calls: 0, micros: 0 }
    if (used) depth.set(c.id, Math.max(0, ...into(c.id).map(x => depth.get(x.from) ?? 0)) + Number(c.type === 'source'))
    const send = (port: Port, flow: Flow, lost?: string) => {
      const next = outOf(c.id).filter((x) => x.port === port)
      for (const x of next) flows.set(wireId(x), flow)
      if (lost && !next.length && flow.items > 1e-9) issues.push({ level: 'warn', at: c.id, text: `${show(flow.items)} ${lost}` })
    }
    const ask = (n: number, most: number): Flow => ({ items: n, worst: most, pass: 0, good: 0 }), warn = (level: Issue['level'], text: string) => issues.push({ level, at: c.id, text })
    if (!used && c.type !== 'output') continue
    switch (c.type) {
      case 'input': send('items', ask(c.items, c.items)); break
      case 'source': {
        let pass = 0, good = 0
        for (const x of into(c.id).filter((x) => on(x.from))) {
          const f = flows.get(wireId(x))
          if (!f) continue
          // A second source often misses the same inputs, so a measured pair always beats its overall score.
          const pair = x.port === 'fail' && depth.get(x.from) === 1 ? pairFor(w, f.by, c) : undefined
          const per = pair?.calls !== undefined && pair.of ? pair.calls / pair.of : c.perItem, each = pair?.spendMicros !== undefined && pair.of ? pair.spendMicros / pair.of : c.perItem * c.unitMicros
          const rate = pair?.of ? pair.usable / pair.of : c.passRate, right = pair?.of ? rate : c.usableRate ?? c.passRate
          part.calls += f.items * per
          part.micros += f.items * each
          callLimit += Math.ceil(f.worst * Math.max(per, c.perItem) - 1e-9)
          pass += f.items * rate
          good += f.items * right
        }
        calls += part.calls
        apiMicros += part.micros
        if (c.capacity && part.calls > c.capacity) warn('warn', `About ${Math.round(part.calls).toLocaleString('en-US')} calls is over ${c.name}’s limit of ${c.capacity.toLocaleString('en-US')}.`)
        send('data', { items, worst, pass, good, by: c.id })
        break
      }
      case 'check': {
        const flow: Flow = { items, worst, pass: total(given, 'pass'), good: total(given, 'good'), by: given.length === 1 ? given[0].by : undefined }
        send('pass', { ...flow, items: flow.pass })
        send('fail', { ...ask(Math.max(0, items - flow.pass), worst), by: flow.by }, `that fail ${c.name} are dropped. Connect “Fails” to a second source to recover some.`)
        for (const x of outOf(c.id)) {
          const to = byId.get(x.to)!, first = flow.by ? byId.get(flow.by) : undefined
          if (x.port === 'fail' && to.type === 'source' && first?.type === 'source' && to.provider && to.provider === first.provider) issues.push({ level: 'warn', at: to.id, text: `${to.name} is asked again after it just failed. A different source is more likely to help.` })
        }
        break
      }
      case 'transform':
        part.micros = items * c.unitMicros
        workMicros += part.micros
        send('data', { items, worst, pass: total(given, 'pass'), good: total(given, 'good'), by: given.length === 1 ? given[0].by : undefined })
        break
      // What it remembers was accepted before, so it counts as usable. At worst it has seen none of them.
      case 'cache': { const known = items * c.hitRate; send('hit', { items: known, worst, pass: known, good: known }, `that ${c.name} already knows go nowhere. Connect “Known” to an output.`); send('miss', ask(items - known, worst), `that are new to ${c.name} go nowhere. Connect “New” to a source.`); break }
      case 'split': send('a', ask(items * c.share, worst * c.share), 'on the first share go nowhere.'); send('b', ask(items * (1 - c.share), worst * (1 - c.share)), 'in the rest go nowhere.'); break
      // Left out on purpose, so nobody is waiting for them.
      case 'filter': demand -= items * (1 - c.keepRate); send('items', ask(items * c.keepRate, worst)); break
      case 'limit': { const within = Math.min(items, c.max); send('items', ask(within, Math.min(worst, c.max))); send('over', ask(items - within, Math.max(0, worst - c.max)), `are over the limit of ${c.max.toLocaleString('en-US')} and get no answer.`); break }
      case 'merge': case 'vote': {
        const n = Math.max(0, ...given.map((f) => f.items)), both = (key: 'pass' | 'good') => given.reduce((left, f) => left * (f.items ? f[key] / f.items : 0), n)
        part.items = n
        if (given.length < 2) warn(c.type === 'vote' ? 'stop' : 'warn', `${c.name} needs at least two sources to ${c.type === 'vote' ? 'compare' : 'join'}.`)
        if (c.type === 'merge') { send('data', { items: n, worst: Math.max(0, ...given.map((f) => f.worst)), pass: both('pass'), good: both('good') }); break }
        const agreed = both('pass') * c.agreeRate
        send('pass', { items: agreed, worst: n, pass: agreed, good: agreed })
        send('fail', ask(n - agreed, Math.max(0, ...given.map((f) => f.worst))), `where ${c.name} finds no agreement are dropped. Connect “Differ” to a review or another source.`)
        break
      }
      case 'review': part.micros = items * c.unitMicros; workMicros += part.micros; send('data', { items, worst, pass: items * c.passRate, good: items * c.passRate }); break
      case 'output': if (!into(c.id).length) warn('stop', `Nothing is connected to ${c.name}.`); else if (!used) warn('stop', `${c.name} isn’t reached from any input.`)
    }
    const takes = c.type === 'transform' || c.type === 'output' ? c.takes : [], gives = takes.length ? [...new Set(into(c.id).flatMap((x) => formatsFrom(w, x.from)))] : []
    if (mismatch(gives, takes)) warn('stop', `${c.name} needs ${takes.join(' or ')}, but gets ${gives.join(' or ')}.`)
  }
  for (const c of order) if (c.type === 'output' && on(c.id)) {
    const given = into(c.id).map((x) => flows.get(wireId(x))).filter((f): f is Flow => !!f)
    const comparing = w.equity && given.length > 1 && given.every(f => f.items === demand && f.by)
    if (!comparing && total(given, 'items') > demand * 1.001) issues.push({ level: 'warn', at: c.id, text: `${c.name} is sent some items twice. Put a check after the first source, so the second is only called when it’s needed.` })
    // Parallel equity sources return separate series. Correlated misses are unknown.
    outputs.push({ id: c.id, usable: demand > 1e-9 ? Math.min(1, total(given, 'good') / (comparing ? demand * given.length : demand)) : 0 })
  }
  if (!w.components.some((c) => c.type === 'input')) issues.push({ level: 'stop', at: '', text: 'Add an input to say what goes through this workflow.' })
  if (!w.components.some((c) => c.type === 'output')) issues.push({ level: 'stop', at: '', text: 'Add an output to say what you need at the end.' })
  apiMicros = Math.round(apiMicros)
  workMicros = Math.round(workMicros)
  return {
    calls: Math.round(calls * 100) / 100, callLimit, apiMicros, workMicros, totalMicros: apiMicros + workMicros,
    longestChain: Math.max(0, ...depth.values()),
    usable: outputs.length ? Math.min(...outputs.map((o) => o.usable)) : null, outputs, parts, issues,
    wires: Object.fromEntries(wires.map((c) => [wireId(c), Math.round((flows.get(wireId(c))?.items ?? 0) * 10) / 10])),
  }
}
/** The order things happen in, and which components are on a way from an input to an output. */
export function shape(components: Component[], wires: Connection[]) {
  const byId = new Map(components.map((c) => [c.id, c])), forward = new Set<string>(), back = new Set<string>()
  const walk = (id: string, seen: Set<string>, next: (id: string) => string[]) => { if (!seen.has(id)) { seen.add(id); next(id).forEach((n) => walk(n, seen, next)) } }
  for (const c of components) {
    if (c.type === 'input') walk(c.id, forward, (id) => wires.filter((x) => x.from === id).map((x) => x.to))
    if (c.type === 'output') walk(c.id, back, (id) => wires.filter((x) => x.to === id).map((x) => x.from))
  }
  const waiting = new Map(components.map((c) => [c.id, wires.filter((x) => x.to === c.id).length])), ready = components.filter((c) => !waiting.get(c.id)), order: Component[] = []
  while (ready.length) { const c = ready.shift()!; order.push(c); for (const x of wires.filter((x) => x.from === c.id)) { const n = waiting.get(x.to)! - 1; waiting.set(x.to, n); if (!n) ready.push(byId.get(x.to)!) } }
  return { on: (id: string) => forward.has(id) && back.has(id), order }
}
const show = (n: number) => `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n).toLocaleString('en-US')} items`
function pairFor(w: Workflow, first: string | undefined, then: Source): Recovery | undefined {
  const a = w.components.find((c) => c.id === first)
  // An estimate on either side says nothing about how the two fail together.
  return a?.type === 'source' && trusted(a) && trusted(then) ? w.evidence?.recovery.find((r) => r.first === a.provider && r.then === then.provider) : undefined
}

export const trusted = (s: Source) => !!s.measured && !s.ignored

// ---------------------------------------------------------------- Better wirings

type Draft = { id: string; title: string; reason: string; workflow: Workflow }
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
const overlap = (a: string[], b: string[]) => !a.length || !b.length || a.some((x) => b.includes(x))
const without = (w: Workflow, gone: (c: Connection) => boolean): Workflow => ({ ...w, connections: w.connections.filter((c) => !gone(c)) })
const plus = (w: Workflow, ...more: Connection[]): Workflow => ({ ...w, connections: [...w.connections, ...more.filter((m) => !w.connections.some((c) => wireId(c) === wireId(m)))] })
export function freeId(w: Workflow, base: string) { let n = 1; while (w.components.some((c) => c.id === (n === 1 ? base : `${base}-${n}`))) n++; return n === 1 ? base : `${base}-${n}` }

/** Every simple change worth pricing. Each one uses components that are already here, and adds a check only where a fallback needs one. */
function candidates(w: Workflow): Draft[] {
  const quote = price(w), drafts: Draft[] = []
  const sources = w.components.filter((c): c is Source => c.type === 'source'), used = sources.filter((s) => quote.parts[s.id]?.on), spare = sources.filter((s) => !quote.parts[s.id]?.on)
  const inputs = w.components.filter((c) => c.type === 'input'), into = (id: string) => w.connections.filter((c) => c.to === id), outOf = (id: string) => w.connections.filter((c) => c.from === id)
  const measured = (a: Source, b: Source) => !w.evidence || !trusted(a) || !trusted(b) || w.evidence.recovery.some((r) => r.first === a.provider && r.then === b.provider && r.of > 0)

  for (const first of used) {
    const after = outOf(first.id), check = after.map((x) => w.components.find((c) => c.id === x.to)!).find((c) => c.type === 'check'), retry = check && outOf(check.id).find((x) => x.port === 'fail')
    const second = retry && sources.find((s) => s.id === retry.to)
    // A second source for what the first one fails.
    for (const b of spare) {
      if (!overlap(first.gives, b.gives) || b.provider === first.provider || !measured(first, b) || into(first.id).some((x) => x.port === 'fail')) continue
      if (check && !retry) drafts.push({ id: `backup-${first.id}-${b.id}`, title: `Ask ${b.name} when ${first.name} fails`, reason: 'Only the answers that fail the check are asked for again.', workflow: plus(without(w, (c) => c.to === b.id || c.from === b.id), { from: check.id, port: 'fail', to: b.id }, ...outOf(check.id).filter((x) => x.port === 'pass').map((x): Connection => ({ from: b.id, port: 'data', to: x.to }))) })
      else if (!check && after.length) {
        const id = freeId(w, 'check'), next = { ...without(w, (c) => c.from === first.id || c.to === b.id || c.from === b.id), components: [...w.components, { id, name: 'Check the answer', type: 'check' as const, rule: 'Every required field has a value.' }] }
        drafts.push({ id: `backup-${first.id}-${b.id}`, title: `Ask ${b.name} when ${first.name} fails`, reason: 'Adds a check, and asks again only for what fails it.', workflow: plus(next, { from: first.id, port: 'data', to: id }, ...after.map((x): Connection => ({ from: id, port: 'pass', to: x.to })), { from: id, port: 'fail', to: b.id }, ...after.map((x): Connection => ({ from: b.id, port: 'data', to: x.to }))) })
      }
    }
    if (retry && second) {
      drafts.push({ id: `alone-${first.id}`, title: `Use ${first.name} alone`, reason: `Saves the calls to ${second.name}, and gives up what it recovers.`, workflow: without(w, (c) => wireId(c) === wireId(retry) || c.from === second.id) })
      if (measured(second, first)) drafts.push({ id: `swap-${first.id}`, title: `Ask ${second.name} first`, reason: `${first.name} is then only asked about what ${second.name} fails.`, workflow: exchange(w, first.id, second.id) })
    }
    // Another source doing the same job.
    for (const b of spare) {
      if (!overlap(first.gives, b.gives) || b.provider === first.provider || into(first.id).some((x) => x.port === 'fail') || (second && !measured(b, second))) continue
      drafts.push({ id: `replace-${first.id}-${b.id}`, title: `Use ${b.name} instead of ${first.name}`, reason: second ? `${second.name} stays as the second call.` : 'One source, no second call.', workflow: exchange(w, first.id, b.id) })
    }
  }

  // One request that can serve several outputs.
  const outputs = w.components.filter((c) => c.type === 'output')
  const direct = outputs.flatMap((o) => into(o.id).filter((x) => used.some((s) => s.id === x.from)).map((x) => ({ o, from: x.from })))
  const derived: { o: (typeof outputs)[number]; s: Source; t: Component; old: string }[] = []
  for (const { o, from } of direct) for (const t of w.components) {
    if (t.type !== 'transform' || !overlap(t.gives, o.type === 'output' ? o.takes : [])) continue
    const s = used.find((s) => s.id !== from && overlap(s.gives, t.takes) && !mismatch(s.gives, t.takes))
    if (s && !derived.some((d) => d.o.id === o.id)) derived.push({ o, s, t, old: from })
  }
  const derive = (all: typeof derived) => all.reduce((next, { o, s, t, old }) => plus(without(next, (c) => c.from === old && c.to === o.id), { from: s.id, port: 'data', to: t.id }, { from: t.id, port: 'data', to: o.id }), w)
  if (derived.length > 1) drafts.push({ id: 'share', title: `Make ${list(derived.map((d) => d.o.name))} from one request`, reason: `${derived[0].s.name} is already called, so the rest can be worked out from what it sends.`, workflow: derive(derived) })
  for (const d of derived) drafts.push({ id: `derive-${d.o.id}`, title: `Make ${d.o.name} from ${d.s.name}`, reason: `${d.t.name} works it out from what ${d.s.name} already sends.`, workflow: derive([d]) })

  // Going back to a separate request for each.
  const separate = outputs.flatMap((o) => into(o.id).flatMap((x) => { const t = w.components.find((c) => c.id === x.from); const s = t?.type === 'transform' ? spare.find((s) => overlap(s.gives, o.type === 'output' ? o.takes : []) && !mismatch(s.gives, o.type === 'output' ? o.takes : [])) : undefined; return t && s ? [{ o, t, s }] : [] }))
  const split = (all: typeof separate) => all.reduce((next, { o, t, s }) => plus(without(next, (c) => c.from === t.id && c.to === o.id), ...inputs.map((i): Connection => ({ from: i.id, port: 'items', to: s.id })), { from: s.id, port: 'data', to: o.id }), w)
  if (separate.length > 1) drafts.push({ id: 'separate', title: `Fetch ${list(separate.map((d) => d.o.name))} separately`, reason: 'Each comes straight from its source, so nothing depends on the shared request.', workflow: split(separate) })
  for (const d of separate) drafts.push({ id: `fetch-${d.o.id}`, title: `Fetch ${d.o.name} from ${d.s.name}`, reason: 'A request of its own, so it no longer depends on the shared one.', workflow: split([d]) })
  return drafts
}
const exchange = (w: Workflow, a: string, b: string): Workflow => { const to = (id: string) => (id === a ? b : id === b ? a : id); return { ...w, connections: w.connections.map((c) => ({ ...c, from: to(c.from), to: to(c.to) })) } }
const sign = (w: Workflow) => w.connections.map(wireId).sort().join()

export function changes(from: Workflow, to: Workflow): Change[] {
  const old = new Set(from.connections.map(wireId)), next = new Set(to.connections.map(wireId))
  return [...from.connections.filter((c) => !next.has(wireId(c))).map((connection): Change => ({ op: 'remove', connection })), ...to.connections.filter((c) => !old.has(wireId(c))).map((connection): Change => ({ op: 'add', connection }))]
}

/** Other wirings of the same components, priced and ordered by what the goal asks for. */
export function improve(w: Workflow, goal = ''): Proposal[] {
  const now = price(w), seen = new Set([sign(w)]), wants = goal.toLowerCase()
  const order = /reliab|backup|coverage|quality|usable|complete|miss|fail|accura/.test(wants) ? 'usable' : /fewer|request|calls|quota|allowance|limit|rate/.test(wants) ? 'calls' : 'cost'
  return candidates(w).filter((d) => { const s = sign(d.workflow); return !seen.has(s) && !!seen.add(s) }).flatMap((d): Proposal[] => {
    const q = price(d.workflow)
    if (q.issues.some((i) => i.level === 'stop')) return []
    const guess = w.evidence ? d.workflow.components.find((c) => c.type === 'source' && !trusted(c) && q.parts[c.id]?.on) : undefined
    return [{ ...d, reason: guess ? `${d.reason} Counts on an estimate for ${guess.name}.` : d.reason, changes: changes(w, d.workflow), calls: q.calls, totalMicros: q.totalMicros, deltaMicros: q.totalMicros - now.totalMicros, usable: q.usable }]
  }).sort((a, b) => {
    const worse = (p: Proposal) => Number((p.usable ?? 0) < (now.usable ?? 0) - 1e-9), by = { usable: (b.usable ?? 0) - (a.usable ?? 0), calls: a.calls - b.calls, cost: a.totalMicros - b.totalMicros }
    return (order === 'usable' ? 0 : worse(a) - worse(b)) || by[order] || by.cost || by.usable || by.calls
  })
}

// ---------------------------------------------------------------- From a benchmark

export interface Measured { id: string; name: string; passed: number; usable: number; calls: number; spendMicros: number; capacity?: number | null }
export interface Evidence { runId: string; inputs: number; sample: number; provenance: 'sample' | 'measured'; providers: Measured[]; recovery: { first: string; then: string; usable: number; calls?: number; spendMicros?: number }[] }

/** The benchmark's own numbers as a graph: one source is asked first, and a second gets what fails. */
export function fromBenchmark(e: Evidence, first: string, then: string | null): Workflow {
  const failed = (id: string) => e.sample - e.providers.find((p) => p.id === id)!.passed
  return {
    schemaVersion: 2, name: 'Benchmarked route', per: 'month',
    components: [
      { id: 'inputs', name: 'Monthly inputs', type: 'input', items: Math.min(10_000_000, Math.max(1, e.inputs)) },
      ...e.providers.map((p): Component => ({ id: p.id, name: p.name.slice(0, 80), type: 'source', provider: p.id, gives: [], perItem: p.calls / e.sample, unitMicros: p.calls ? p.spendMicros / p.calls : 0, passRate: p.passed / e.sample, usableRate: p.usable / e.sample, measured: true, capacity: p.capacity || null })),
      { id: 'check', name: 'Check the answer', type: 'check', rule: 'The same checks as the benchmark.' },
      { id: 'result', name: 'Accepted results', type: 'output', takes: [] },
    ],
    connections: [
      { from: 'inputs', port: 'items', to: first }, { from: first, port: 'data', to: 'check' }, { from: 'check', port: 'pass', to: 'result' },
      ...(then ? [{ from: 'check', port: 'fail', to: then }, { from: then, port: 'data', to: 'result' }] as Connection[] : []),
    ],
    evidence: { runId: e.runId, sample: e.sample, provenance: e.provenance, recovery: e.recovery.map((r) => ({ ...r, of: failed(r.first) })) },
    note: `Projected from ${e.sample.toLocaleString('en-US')} matched inputs. A second call uses what was measured on the inputs the first one failed.`,
  }
}
/** Extend a simple route in provider order. Keep prices, IDs and measured evidence. */
export function fallbackChain(w: Workflow): Workflow | undefined {
  const inputs = w.components.filter(c => c.type === 'input'), outputs = w.components.filter(c => c.type === 'output')
  const sources = w.components.filter(c => c.type === 'source'), checks = w.components.filter(c => c.type === 'check')
  if (inputs.length !== 1 || outputs.length !== 1 || sources.length < 3 || checks.length >= sources.length ||
      w.components.some(c => !['input', 'output', 'source', 'check', 'note'].includes(c.type))) return
  const ordered: typeof sources = []
  // Keep the active primary and its existing backups first.
  let cursor = inputs[0].id
  while (ordered.length < sources.length) {
    const to = w.connections.find(x => x.from === cursor && (x.port === 'items' || x.port === 'fail'))?.to
    const next = sources.find(c => c.id === to)
    if (!next || ordered.includes(next)) break
    ordered.push(next)
    const after = w.connections.find(x => x.from === next.id)?.to
    if (!checks.some(c => c.id === after)) break
    cursor = after!
  }
  if (ordered.length === sources.length) return
  ordered.push(...sources.filter(c => !ordered.includes(c)))
  const result: Workflow = { ...w, components: [...w.components], connections: [{ from: inputs[0].id, port: 'items', to: ordered[0].id }] }
  ordered.forEach((source, i) => {
    const backup = ordered[i + 1]
    if (!backup) { result.connections.push({ from: source.id, port: 'data', to: outputs[0].id }); return }
    const check = checks[i] ?? { id: freeId(result, 'check'), type: 'check' as const, name: 'Check the answer', rule: 'Every required field has a value.' }
    if (!checks[i]) result.components.push(check)
    result.connections.push({ from: source.id, port: 'data', to: check.id }, { from: check.id, port: 'pass', to: outputs[0].id }, { from: check.id, port: 'fail', to: backup.id })
  })
  return result
}

/** Puts what a benchmark measured into the sources it covers. One whose benchmark is ignored keeps its own numbers. */
export function withBenchmark(w: Workflow, runId: string, b: Pick<Benchmark, 'inputs' | 'provenance' | 'providers' | 'recovery'>): Workflow {
  const n = Math.max(1, b.inputs)
  return {
    ...w,
    components: w.components.map((c) => {
      const m = c.type === 'source' && !c.ignored ? b.providers.find((p) => p.providerId === c.provider) : undefined
      if (c.type !== 'source' || !m) return c
      const spend = Math.round(m.spend * 1e6)
      return { ...c, perItem: m.calls / n, unitMicros: m.calls ? spend / m.calls : 0, passRate: m.coverage.count / n, usableRate: m.usable.count / n, measured: true }
    }),
    evidence: { runId, sample: n, provenance: b.provenance, recovery: b.recovery.map((r) => ({ first: r.first, then: r.then, usable: r.usable.count, of: r.usable.of, ...(r.calls !== undefined && { calls: r.calls }), ...(r.spendMicros !== undefined && { spendMicros: r.spendMicros }) })).slice(0, 600) },
  }
}
/** Every single source and measured pair, priced. */
export const routes = (e: Evidence, allowed: string[], maxCalls: number) =>
  [...e.providers.map((p) => [p.id, null] as const), ...(maxCalls > 1 ? e.recovery.map((r) => [r.first, r.then] as const) : [])]
    .filter(([a, b]) => allowed.includes(a) && (!b || allowed.includes(b)))
    .map(([first, then]) => { const q = price(fromBenchmark(e, first, then)); return { id: then ? `${first}+${then}` : first, primary: first, fallback: then, calls: q.calls, monthlyUSD: q.totalMicros / 1e6, usable: q.usable ?? 0, inputs: e.inputs } })
