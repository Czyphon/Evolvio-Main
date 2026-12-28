// Sends real items through a workflow. It never calls anyone: it works out who has to be asked next, and is run again with the answers.
// So the browser, the sample data and the Python service all follow exactly the same path, and a fallback is only asked once it is needed.

import type { Answer, Component, Connection, TestItem, Trace, Traced, Workflow } from '../../src/workflow/contract.ts'
import { chance } from './stats.ts'
import { PORTS, shape, wireId } from './workflow.ts'

type Values = Answer['values']
interface Token { item: number; ok: boolean; values: Values; by: string[]; ms: number; made: boolean; path: string[]; /** Remembered from an earlier item. */ same?: number }
export const answerKey = (source: string, item: string) => `${source}|${item}`

const plain = (v: string | number) => String(v).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const alike = (a: Values[string], b: Values[string]) => a === null || a === undefined || b === null || b === undefined ? a === b
  : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.01 + 1e-9 : plain(a) === plain(b)
/** Two answers agree when every field both of them filled in matches, and there is at least one. */
export function agree(a: Values, b: Values) { const both = Object.keys(a).filter((k) => a[k] !== null && b[k] !== null && b[k] !== undefined); return both.length > 0 && both.every((k) => alike(a[k], b[k])) }

/** A rehearsal can use items with nothing in them. Then the assumed shares decide. */
const empty = (item: TestItem) => !Object.keys(item.input).length
type Filter = Extract<Component, { type: 'filter' }>
function keeps({ id, test, keepRate }: Filter, item: TestItem) {
  if (empty(item)) return chance('filter', id, item.id) < keepRate
  if (!test?.field.trim()) return true
  const v = item.input[test.field] ?? '', n = Number(v), limit = Number(test.value)
  return test.is === 'filled' ? v.trim() !== '' : test.is === 'equal' ? plain(v) === plain(test.value) : test.is === 'contains' ? plain(v).includes(plain(test.value)) : test.is === 'over' ? n > limit : n < limit
}

/** `answers` are what sources said so far. `pretend` holds a pass rate for sources nobody should be asked. */
export function runWorkflow(w: Workflow, items: TestItem[], answers: Record<string, Answer>, pretend: Record<string, number> = {}): Trace {
  const components = w.components.filter((c) => c.type !== 'note'), ids = new Set(components.map((c) => c.id)), wires = w.connections.filter((c) => ids.has(c.from) && ids.has(c.to)), { on, order } = shape(components, wires)
  const tokens = new Map<string, Token[]>(), waiting = new Set<number>(), missing: Trace['missing'] = [], parts: Trace['parts'] = {}
  const log = items.map((): Traced['steps'] => []), cost = items.map(() => 0), person = new Set<number>(), skipped = new Set<number>(), landed = new Map<string, Map<number, Token>>(), travelled = items.map(() => new Set<string>())
  const say = (item: number, at: string, text: string) => log[item].push({ at, text })
  for (const c of order) {
    if (!on(c.id)) continue
    const into = wires.filter((x) => x.to === c.id && on(x.from)), given = into.flatMap((x) => tokens.get(wireId(x)) ?? []), part = parts[c.id] = { items: new Set(given.map((t) => t.item)).size, calls: 0, passed: 0, micros: 0 }
    const emit = (port: Connection['port'], t: Token) => {
      const next = wires.filter((x) => x.from === c.id && x.port === port && on(x.to))
      for (const x of next) { const id = wireId(x); tokens.set(id, [...(tokens.get(id) ?? []), { ...t, path: [...t.path, id] }]); travelled[t.item].add(id) }
      if (!next.length && PORTS[c.type].length > 1) say(t.item, c.id, 'It stopped here, because nothing is connected.')
    }
    /** One of each item, however many ways it arrived. */
    const once = () => [...new Map(given.map((t) => [t.item, t])).values()]
    const together = () => { const by = new Map<number, Token[]>(); for (const t of given) by.set(t.item, [...(by.get(t.item) ?? []), t]); return by }
    switch (c.type) {
      case 'input': part.items = items.length; items.forEach((_, item) => emit('items', { item, ok: false, values: {}, by: [], ms: 0, made: false, path: [] })); break
      case 'source':
        for (const t of once()) {
          const id = items[t.item].id, rate = pretend[c.id], a = answers[answerKey(c.id, id)] ?? (rate === undefined ? undefined : made(rate, c.id, id, Math.round(c.unitMicros * c.perItem)))
          if (!a) { missing.push({ source: c.id, item: id }); waiting.add(t.item); continue }
          if (!a.made) part.calls++
          part.passed += +a.ok
          part.micros += a.micros
          cost[t.item] += a.micros
          say(t.item, c.id, a.made ? (a.ok ? 'Pretended to answer.' : 'Pretended to fail.') : `${a.outcome[0].toUpperCase()}${a.outcome.slice(1).replaceAll('_', ' ')} in ${Math.round(a.ms)} ms.`)
          emit('data', { ...t, ok: a.ok, values: a.values, by: [...t.by, c.id], ms: t.ms + a.ms, made: t.made || !!a.made })
        }
        break
      case 'check': for (const t of given) { part.passed += +t.ok; say(t.item, c.id, t.ok ? 'Passed.' : 'Failed.'); emit(t.ok ? 'pass' : 'fail', t) } break
      case 'transform': for (const t of given) { part.passed += +t.ok; const micros = c.unitMicros; part.micros += micros; cost[t.item] += micros; say(t.item, c.id, 'Passed through. A test doesn’t do the work itself.'); emit('data', t) } break
      case 'cache': {
        const seen = new Map<string, number>()
        for (const t of once()) {
          if (empty(items[t.item])) { const known = chance('cache', c.id, items[t.item].id) < c.hitRate; part.passed += +known; if (known) say(t.item, c.id, 'Pretended to know it already.'); emit(known ? 'hit' : 'miss', known ? { ...t, ok: true, made: true } : t); continue }
          const key = JSON.stringify(items[t.item].input), first = seen.get(key)
          if (first === undefined) { seen.set(key, t.item); emit('miss', t) } else { part.passed++; say(t.item, c.id, `Already asked for ${items[first].id}, so that answer is used again.`); emit('hit', { ...t, ok: true, same: first }) }
        }
        break
      }
      case 'split': for (const t of once()) { const first = chance('split', c.id, items[t.item].id) < c.share; say(t.item, c.id, first ? 'Went with the first share.' : 'Went with the rest.'); emit(first ? 'a' : 'b', t) } break
      case 'filter': for (const t of once()) if (keeps(c, items[t.item])) { part.passed++; emit('items', t) } else { skipped.add(t.item); say(t.item, c.id, 'Left out, so nobody was asked.') } break
      case 'limit': once().forEach((t, n) => { if (n < c.max) part.passed++; else say(t.item, c.id, 'Over the limit.'); emit(n < c.max ? 'items' : 'over', t) }); break
      case 'merge': case 'vote':
        for (const [item, list] of together()) {
          // Deciding before everyone has answered could send an item to a fallback it doesn't need.
          if (waiting.has(item)) continue
          const joined: Token = { item, ok: list.every((t) => t.ok), values: Object.assign({}, ...[...list].reverse().map((t) => t.values)), by: [...new Set(list.flatMap((t) => t.by))], ms: Math.max(...list.map((t) => t.ms)), made: list.some((t) => t.made), path: [...new Set(list.flatMap((t) => t.path))] }
          if (c.type === 'merge') { joined.ok &&= list.length === into.length; part.passed += +joined.ok; say(item, c.id, joined.ok ? 'Joined.' : 'Only part of it arrived.'); emit('data', joined); continue }
          const good = list.filter((t) => t.ok), same = good.length > 1 && (joined.made ? chance('vote', c.id, items[item].id) < c.agreeRate : good.every((t) => agree(good[0].values, t.values)))
          part.passed += +same
          say(item, c.id, same ? 'They agree.' : good.length > 1 ? 'They gave different answers.' : 'Too few answers to compare.')
          emit(same ? 'pass' : 'fail', { ...joined, ok: same, values: same ? good[0].values : {} })
        }
        break
      case 'review': for (const t of once()) { person.add(t.item); part.micros += c.unitMicros; say(t.item, c.id, 'Would go to a person.') } break
      case 'output': { const got = new Map<number, Token>(); for (const t of given) if (!got.get(t.item)?.ok) got.set(t.item, t); landed.set(c.id, got); part.passed = [...got.values()].filter((t) => t.ok).length }
    }
  }
  const outputs = components.filter((c) => c.type === 'output' && on(c.id)), traced = items.map((item, n): Traced => {
    const got = outputs.map((o) => landed.get(o.id)?.get(n)), first = got.find((t) => t)
    const source = first?.same === undefined ? undefined : outputs.map((o) => landed.get(o.id)?.get(first.same!)).find((t) => t?.ok), usable = outputs.length > 0 && got.every((t) => t?.ok && (t.same === undefined || source))
    return {
      id: item.id, input: item.input, state: waiting.has(n) ? 'waiting' : usable ? 'usable' : skipped.has(n) ? 'skipped' : person.has(n) ? 'person' : 'failed',
      values: usable ? Object.assign({}, source?.values, ...got.map((t) => t!.values)) : {}, by: usable ? [...new Set((source ?? first!).by)] : [], ms: Math.max(0, ...got.map((t) => t?.ms ?? 0)), micros: cost[n], made: got.some((t) => t?.made), path: [...travelled[n]], steps: log[n],
    }
  })
  return { items: traced, parts, missing, wires: Object.fromEntries(wires.map((x) => [wireId(x), new Set((tokens.get(wireId(x)) ?? []).map((t) => t.item)).size])) }
}
/** The same item always gets the same luck, so a rehearsal can be repeated. `micros` is what asking for real would cost. */
const made = (rate: number, source: string, item: string, micros: number): Answer => ({ ok: chance('pretend', source, item) < rate, values: {}, ms: 0, micros, outcome: 'pretended', made: true })
