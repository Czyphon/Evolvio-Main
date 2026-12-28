// A pipeline in enough detail to build it from: what happens in which order, how each service is called, what counts as a failure, and what is still open.
// The JSON and the PDF say the same thing. Neither ever has a key in it, only the name of the variable a key is read from.

import { PORTS, price, shape, trusted } from '../dummy/engine/workflow.ts'
import type { Evaluation, Policy, Provider, Run } from './backend/contract.ts'
import { and, ms, num, pct, plural, share, usd } from './format.ts'
import { keysOf, SERVICES } from './services.ts'
import type { CatalogEntry, Component, Connection, Kind, Workflow } from './workflow/contract.ts'

export interface Next { when: string; port: string; sends: 'items' | 'answers'; to: string[]; /** What to do when it goes nowhere. */ otherwise?: string }
export interface Step {
  order: number; id: string; name: string; type: Kind | 'choose'
  does: string
  service?: string
  settings?: Record<string, unknown>
  from: string[]
  next: Next[]
  expected?: { items: number; calls: number; cost_usd: number }
}
export interface Service {
  id: string; name: string; used_by: string[]
  request: { method: 'GET'; url: string; inputs: string[]; prepare: string } | { library: string; prepare: string } | null
  auth: { environment_variable: string; sent: string }[]
  timeout_ms: number | null
  response: { format: string; find_the_record: string; fields: Record<string, string>; how_to_read_a_path: string } | null
  price: { usd_per_call: number; failed_calls: 'charged' | 'free' | 'unknown'; note: string }
  most_calls: number | null
  api_version: string
  documentation: string | null
  usage_terms: string | null
  notes: string[]
}
export interface Schematic {
  format: 'evolvio.pipeline'; format_version: '1.0'
  name: string; purpose: string
  made_from: { kind: 'evaluation' | 'workflow'; id: string | null; version: number | null; at: string }
  how_to_use: string[]
  inputs: { count: number; per: string; fields: string[]; note: string }
  results: { name: string; type: string; /** Null when nobody has said. */ required: boolean | null }[]
  steps: Step[]
  services: Service[]
  equity_data: Record<string, unknown> | null
  rules: string[]
  limits: Record<string, number | string | null>
  expected: { basis: string; numbers: Record<string, string>; in_production: string }
  tests: string[]
  open_questions: string[]
  notes: string[]
  source: unknown
}
export interface Directory { providers?: Provider[]; catalog?: CatalogEntry[] }

const PATHS = 'Dots go one level down, and a number picks from a list, starting at 0. A name that exists exactly as written comes first.'
const HOW = [
  'Read the whole file first. Then look at the codebase you are in, and follow its language, HTTP client, settings, logging and tests.',
  'Build the steps in order. Each one says what it does and where its items or answers go next.',
  'Call a service only the way “services” describes it. If its documentation says otherwise, trust the documentation and say so.',
  'Read keys from the environment variables that are named. Never write a key into code, a test, a log or an error message.',
  'Ask about everything in “open_questions” before you write the part it touches. Don’t guess.',
  'Write the tests with recorded or made-up responses. Ask before making a live call, because it may cost money.',
]
const FAILURE = 'A call fails when it times out, comes back with an error status, can’t be read, finds no match, or lacks a required field. A 200 status alone is not a pass.'
const RULES = [
  FAILURE,
  'A failed call carries on to its check like any other answer, and the check decides where the item goes. If no check follows, the item ends without an answer.',
  'Ask a fallback only for the items that failed, and only after they failed.',
  'Don’t repeat a call that timed out or was refused. After a 429, one more try is fine if the service says how long to wait.',
  'An item that runs out of steps ends as “no answer”. Never fill in a guess.',
  'For every item, log which services were asked, whether each check passed, the time taken and the cost. That is what makes a comparison with real traffic possible.',
]
const KEY_TEST = 'Without a key in the environment, the program stops with a message that names the variable. No key ever appears in a log or an error.'
const plainList = (list: string[]) => and(list.map((x) => `“${x}”`))

function serviceOf(id: string, name: string, used_by: string[], p: Provider | undefined, entry: CatalogEntry | undefined, more: { usd?: number; most?: number | null } = {}): Service {
  const known = p?.own ? undefined : SERVICES[id], inputs = p ? [...new Set([...p.endpoint.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))] : [], cost = more.usd ?? p?.pricePerCall ?? 0
  const prepare = [known?.inputs, !known?.library && inputs.length && 'Percent-encode every value before it goes into the address.'].filter(Boolean).join(' ')
  return {
    id, name, used_by,
    request: known?.library ? { library: known.library, prepare } : !p ? null : { method: 'GET', url: p.endpoint, inputs, prepare },
    auth: (p ? keysOf(p) : known?.keys ?? []).map((k) => ({ environment_variable: k.name, sent: k.sent })),
    timeout_ms: p?.timeoutMs ?? null,
    response: p ? { format: known?.format ?? 'JSON', find_the_record: known?.pick ?? 'Read the fields straight from the answer.', fields: p.mapping, how_to_read_a_path: PATHS } : null,
    price: { usd_per_call: cost, failed_calls: !p ? 'unknown' : p.billsFailures ? 'charged' : 'free', note: cost ? 'As entered in Evolvio. Check it against the service’s own price list.' : 'No price was entered, so 0 may be wrong. Check the service’s own price list.' },
    most_calls: more.most ?? p?.capacity ?? null, api_version: p?.apiVersion || 'not given',
    documentation: entry?.documentation_url ?? null, usage_terms: entry?.usage_url ?? null,
    notes: [...(known?.notes ?? []), ...(entry?.notes ? [entry.notes] : [])],
  }
}
const askFor = (s: Service) => `How is ${s.name} called? Evolvio has no address for it. Find its address, how it takes a key and where each field is in its answer.`

// ---------------------------------------------------------------- From a workflow

const IS = { filled: 'has a value', equal: 'is', contains: 'contains', over: 'is over', under: 'is under' }
const WHEN: Partial<Record<Connection['port'], string>> = { pass: 'It passes', fail: 'It fails', hit: 'It is already known', miss: 'It is new', a: 'It falls in the first share', b: 'It falls in the rest', over: 'It is over the limit' }

function doing(c: Component, w: Workflow): { does: string; settings?: Record<string, unknown> } {
  const e = w.equity
  switch (c.type) {
    case 'input': return { does: e ? `Start with ${plural(e.symbols.length, 'symbol')}: ${e.symbols.join(', ')}.` : `Take in the items of one ${w.per}, about ${num(c.items)}. Each one goes through the steps on its own.`, settings: { items: c.items } }
    case 'source': return { does: e ? `Ask ${c.name} for ${e.interval} bars, once for each symbol${e.reconcileDaily ? ', and once more for daily bars to compare with' : ''}.` : `Ask ${c.name} about each item that arrives${c.perItem === 1 || !c.perItem ? ', one call an item' : `. Expect about ${Number(c.perItem.toFixed(2))} calls an item, counting pages and retries`}.${c.gives.length ? ` It gives ${and(c.gives)}.` : ''}`, settings: { gives: c.gives, calls_per_item: c.perItem, usd_per_call: c.unitMicros / 1e6, share_that_passes: c.passRate, share_usable: c.usableRate ?? null, numbers_are: trusted(c) ? 'measured' : 'assumed' } }
    case 'check': return { does: `${c.rule.trim() ? `Check every answer: ${c.rule.trim().replace(/[.\s]+$/, '')}.` : 'Check every answer. A required field has to have a value.'} A failed call fails the check too.`, settings: { rule: c.rule } }
    case 'transform': return { does: `Work out ${and(c.gives) || 'the result'}${c.takes.length ? ` from ${and(c.takes)}` : ''} in your own code. No service is called.`, settings: { takes: c.takes, gives: c.gives, usd_per_item: c.unitMicros / 1e6 } }
    case 'output': return { does: `Hand over ${c.takes.length ? and(c.takes) : 'the accepted answers'}. An item counts as done once an answer that passed arrives here.`, settings: { takes: c.takes } }
    case 'cache': return { does: 'Look the item up in what was accepted before, by all of its input values together. Remember every answer that is accepted later on, and for how long it stays valid.', settings: { expected_share_known: c.hitRate } }
    case 'split': return { does: `Send ${pct(c.share, 0)} of the items one way and the rest the other. Choose by a stable hash of the item, so the same item always goes the same way.`, settings: { first_share: c.share } }
    case 'filter': return { does: c.test?.field.trim() ? `Let an item through only when ${c.test.field} ${IS[c.test.is]}${c.test.is === 'filled' ? '' : ` ${c.test.value}`}. ${c.test.is === 'over' || c.test.is === 'under' ? 'Compare as numbers.' : 'Ignore capitals and punctuation.'} The others are left out on purpose, so nobody is asked about them.` : 'Let through only the items that need an answer. The rule isn’t written down yet.', settings: { rule: c.test, expected_share_kept: c.keepRate } }
    case 'limit': return { does: `Let the first ${num(c.max)} items of a ${w.per} through. Every item after that is over the limit.`, settings: { most_items: c.max } }
    case 'merge': return { does: 'Wait until every source has answered for the item, then join their fields into one answer. It passes only if all of them did. When two fill the same field, keep the one from the source that is listed first.' }
    case 'vote': return { does: 'Wait until every source has answered for the item, then compare the answers that passed. They agree when every field that both filled in matches: numbers within 1%, words apart from capitals and punctuation. It takes at least two answers.', settings: { expected_share_that_agrees: c.agreeRate } }
    case 'review': return { does: 'Give the item to a person, and carry on with the answer they enter.', settings: { usd_per_item: c.unitMicros / 1e6, expected_share_answered: c.passRate } }
    case 'note': return { does: c.name }
  }
}
const FRAMES: Record<string, string> = { m: 'Min', h: 'Hour', d: 'Day', wk: 'Week', mo: 'Month' }
/** Stock series are asked for in ranges, which the address of a single lookup doesn't show. */
function equityData(w: Workflow) {
  const e = w.equity
  if (!e) return null
  const [, size, unit] = /^(\d+)([a-z]+)$/.exec(e.interval) ?? ['', '1', 'd'], range = e.start === 'latest' ? 'the latest trading session' : `${e.start}${e.end ? ` through ${e.end}` : ''}`, used = new Set(w.components.flatMap((c) => (c.type === 'source' ? [c.provider] : [])))
  return {
    symbols: e.symbols, bars: e.interval, range, roll_up_to: e.derive, compare_with_native_daily_bars: e.reconcileDaily,
    requests: {
      ...(used.has('alpaca') && { alpaca: { url: 'https://data.alpaca.markets/v2/stocks/{symbol}/bars', parameters: { timeframe: `${size}${FRAMES[unit] ?? unit}`, start: 'start of the first day, New York time, with its offset', end: 'end of the last day, New York time, never later than now', feed: 'iex', adjustment: 'raw', limit: '10000', sort: 'asc' } } }),
      ...(used.has('yahoo-finance') && { 'yahoo-finance': { call: 'yfinance.Ticker(symbol).history', parameters: { interval: e.interval, start: 'the first day', end: 'the day after the last one', actions: false, auto_adjust: false, back_adjust: false, repair: false, prepost: false } } }),
    },
    rules: [
      'Keep every time in New York time, in rising order, without repeats.',
      'Reject a bar unless open, high, low, close and volume are all numbers, low is above zero and the lowest, high is the highest, and volume isn’t negative.',
      'Use the New York Stock Exchange calendar for trading days, opening times and early closes. Leave out bars outside regular hours.',
      ...(e.derive.length ? ['Roll up only a complete session: the first open, the highest high, the lowest low, the last close and the sum of the volumes. Mark the others as partial.'] : []),
      ...(e.reconcileDaily ? ['Compare each rolled-up day with the service’s own daily bar, and report the differences. Don’t correct them.'] : []),
      'Keep each service’s series apart. Don’t mix bars from two services in one series.',
    ],
  }
}

export function workflowSchematic(w: Workflow, { providers = [], catalog = [] }: Directory = {}, id: string | null = null, at = new Date()): Schematic {
  const parts = w.components.filter((c) => c.type !== 'note'), wires = w.connections.filter((x) => parts.some((c) => c.id === x.from) && parts.some((c) => c.id === x.to)), { on, order } = shape(parts, wires), quote = price(w)
  // A loop has no order, so what is in one comes last and is listed as a problem.
  const used = [...order, ...parts.filter((c) => !order.includes(c))].filter((c) => on(c.id)), idle = parts.filter((c) => !on(c.id)), nameOf = new Map(parts.map((c) => [c.id, c.name]))
  const steps = used.map((c, i): Step => ({
    order: i + 1, id: c.id, name: c.name, type: c.type, ...doing(c, w), ...(c.type === 'source' && { service: c.provider || c.id }),
    from: wires.filter((x) => x.to === c.id && on(x.from)).map((x) => x.from),
    next: PORTS[c.type].map((p): Next => {
      const to = wires.filter((x) => x.from === c.id && x.port === p.port && on(x.to)).map((x) => x.to)
      return { when: WHEN[p.port] ?? (c.type === 'filter' ? 'It is let through' : c.type === 'limit' ? 'It is within the limit' : 'Always'), port: p.port, sends: p.carries === 'items' ? 'items' : 'answers', to, ...(!to.length && { otherwise: 'Nothing is connected here, so the item ends without an answer. Report it.' }) }
    }),
    expected: { items: quote.parts[c.id]?.items ?? 0, calls: quote.parts[c.id]?.calls ?? 0, cost_usd: (quote.parts[c.id]?.micros ?? 0) / 1e6 },
  }))
  const sources = used.filter((c) => c.type === 'source'), ids = [...new Set(sources.map((c) => c.provider || c.id))]
  const equity = equityData(w), ranges = equity?.requests as Record<string, unknown> | undefined
  const services = ids.map((pid) => {
    const mine = sources.filter((c) => (c.provider || c.id) === pid), p = providers.find((x) => x.id === pid)
    const service = serviceOf(pid, p?.name ?? mine[0].name, mine.map((c) => c.id), p, catalog.find((x) => x.id === pid), { usd: mine[0].unitMicros / 1e6, most: mine[0].capacity })
    // A series is a different request from the single lookup the address is for.
    if (ranges?.[pid] && service.response) service.response.find_the_record = 'Use every bar in the answer. “equity_data” has the parameters to send for a range, and the rules for the bars.'
    return service
  })
  const outputs = used.filter((c) => c.type === 'output'), results = [...new Set(outputs.flatMap((c) => c.takes))], known = [...new Set(services.flatMap((s) => Object.keys(s.response?.fields ?? {})))]
  const inputs = [...new Set(services.flatMap((s) => (s.request && 'inputs' in s.request ? s.request.inputs : [])))], count = used.reduce((sum, c) => sum + (c.type === 'input' ? c.items : 0), 0), measured = sources.filter(trusted).length
  const basis = !w.evidence || !measured ? 'Assumptions entered on the canvas. Nothing here was measured.' : `${w.evidence.provenance === 'sample' ? 'Made-up sample answers' : 'Measurements'} on ${plural(w.evidence.sample, 'input')}, projected to ${num(count)} a ${w.per}.${w.evidence.provenance === 'sample' ? ' They say nothing about real services.' : ''}${measured < sources.length ? ` ${and(sources.filter((c) => !trusted(c)).map((c) => c.name))} ${sources.length - measured === 1 ? 'is' : 'are'} assumed, not measured.` : ''}`
  const has = (type: Kind) => used.filter((c) => c.type === type), backups = steps.flatMap((s) => s.next.filter((n) => n.port === 'fail').flatMap((n) => n.to.filter((to) => parts.find((c) => c.id === to)?.type === 'source').map((to) => ({ check: s.name, to: nameOf.get(to)! }))))
  return {
    format: 'evolvio.pipeline', format_version: '1.0', name: w.name,
    purpose: w.equity ? `Collect ${w.equity.interval} stock bars for ${plural(w.equity.symbols.length, 'symbol')} and check them before use.` : `Send about ${num(count)} items a ${w.per} through ${plural(steps.length, 'step')} and ${plural(services.length, 'service')}, and hand over ${results.length ? and(results) : 'the accepted answers'}.`,
    made_from: { kind: 'workflow', id, version: null, at: at.toISOString() }, how_to_use: HOW,
    inputs: { count, per: w.per, fields: inputs, note: inputs.length ? 'These names appear in braces in the addresses.' : 'Which fields an item has depends on the services. See “open_questions”.' },
    results: (known.length ? known : results).map((name) => ({ name, type: 'as the service returns it', required: null })),
    steps, services, equity_data: equity, rules: RULES,
    limits: { [`most_calls_a_${w.per}`]: quote.callLimit, most_services_one_after_the_other: quote.longestChain },
    expected: { basis, numbers: { Calls: `${num(Math.round(quote.calls))} a ${w.per}`, 'Calls at worst': `${num(quote.callLimit)} a ${w.per}`, 'Cost of calls': `${usd(quote.apiMicros / 1e6)} a ${w.per}`, ...(quote.workMicros > 0 && { 'Other work': `${usd(quote.workMicros / 1e6)} a ${w.per}` }), ...(quote.usable !== null && { 'Usable results': pct(quote.usable) }) }, in_production: 'Nothing here has run in production.' },
    tests: [
      ...backups.flatMap((b) => [`When an answer passes “${b.check}”, ${b.to} is not called for that item.`, `When the call before “${b.check}” times out, returns a 500, can’t be read or lacks a required field, ${b.to} is called once for that item.`]),
      ...has('cache').map((c) => `The same item twice in a row makes calls only the first time (“${c.name}”).`),
      ...has('split').map((c) => c.type === 'split' ? `Out of 1,000 made-up items, about ${pct(c.share, 0)} go to the first share of “${c.name}”, and a second run sends every item the same way.` : ''),
      ...has('limit').map((c) => c.type === 'limit' ? `Item ${num(c.max + 1)} is not let through by “${c.name}”.` : ''),
      ...has('filter').map((c) => `An item that “${c.name}” leaves out makes no calls, and isn’t counted as a failure.`),
      ...has('vote').map((c) => `Two answers that differ don’t pass “${c.name}”, and neither does a single answer.`),
      ...has('merge').map((c) => `“${c.name}” waits for the slowest source, and doesn’t pass when one of them failed.`),
      'When every service fails for an item, it ends as “no answer”, with no made-up values.',
      `A ${w.per} of ${num(count)} items never makes more than ${num(quote.callLimit)} calls.`,
      'Every item ends exactly once: at an output, left out on purpose, with a person, or as “no answer”.',
      ...(services.some((s) => s.auth.length) ? [KEY_TEST] : []),
    ],
    open_questions: [
      ...quote.issues.map((i) => i.text), ...services.filter((s) => !s.request).map(askFor),
      ...has('check').flatMap((c) => c.type === 'check' && !c.rule.trim() ? [`What exactly does “${c.name}” check?`] : []),
      ...has('filter').flatMap((c) => c.type === 'filter' && !c.test?.field.trim() ? [`Which items should “${c.name}” let through?`] : []),
      ...has('transform').flatMap((c) => c.type === 'transform' ? [`How exactly does “${c.name}” work out ${and(c.gives) || 'its result'}? Evolvio only has the name of this step.`] : []),
      ...has('cache').map((c) => `How long does an answer in “${c.name}” stay valid?`),
      ...(idle.length ? [`${plainList(idle.map((c) => c.name))} ${idle.length === 1 ? 'isn’t' : 'aren’t'} on a way from an input to an output, so ${idle.length === 1 ? 'it was' : 'they were'} left out. Is that right?`] : []),
    ],
    notes: [w.note, ...w.components.filter((c) => c.type === 'note').map((c) => c.name)].filter(Boolean),
    source: { workflow: w },
  }
}

// ---------------------------------------------------------------- From a frozen route

type Route = { first: string; then: string | null }
export function policySchematic(evaluation: Evaluation, run: Run, policy: Policy, { catalog = [] }: Directory = {}, at = new Date()): Schematic {
  const { spec } = evaluation, name = (id: string) => spec.providers.find((p) => p.id === id)?.name ?? id, doc = policy.document, required = spec.fields.filter((f) => f.required).map((f) => f.id), v = policy.validation
  const label = (id: string) => spec.segments.find((s) => s.id === id)?.label ?? id, same = (a: Route, b: Route) => a.first === b.first && a.then === b.then, routes: { route: Route; groups: string[] }[] = []
  const put = (route: Route, group: string) => { const known = routes.find((r) => same(r.route, route)); if (known) known.groups.push(group); else routes.push({ route, groups: [group] }) }
  const several = policy.segments.length > 1, by = spec.segmentBy ?? 'group'
  policy.segments.forEach((s) => put(s.route, several ? `${by} is “${label(s.segmentId)}”` : 'every input'))
  if (several) put({ first: doc.default_route.primary, then: doc.default_route.fallback }, 'anything else')
  const steps: Step[] = [], add = (step: Omit<Step, 'order'>) => { steps.push({ order: steps.length + 1, ...step }) }, columns = Object.keys(spec.preview[0]?.input ?? {}), many = routes.length > 1
  const first = (i: number) => `ask-${i + 1}`, checked = `The answer can be read, and ${required.length === 1 ? `${required[0]} has a value` : `${and(required)} all have values`}.`
  add({ id: 'input', name: 'An input arrives', type: 'input', does: `Take ${columns.length ? and(columns) : 'one input'}${several ? `, and ${by} to choose the route by` : ''}. Expect about ${num(spec.monthlyInputs)} a month.`, from: [], next: [{ when: 'Always', port: 'items', sends: 'items', to: [many ? 'choose' : first(0)] }] })
  if (many) add({ id: 'choose', name: `Choose by ${by}`, type: 'choose', does: `Pick the order of services by the value of ${by}. A value that isn’t listed takes the last way.`, settings: { field: spec.segmentBy }, from: ['input'], next: routes.map((r, i) => ({ when: r.groups.join(', or '), port: `route-${i + 1}`, sends: 'items', to: [first(i)] })) })
  routes.forEach(({ route }, i) => {
    const n = i + 1, call = (id: string, provider: string, from: string, to: string, how: string) => add({ id, name: `Ask ${name(provider)}`, type: 'source', service: provider, does: how, from: [from], next: [{ when: 'Always', port: 'data', sends: 'answers', to: [to] }] })
    const check = (id: string, provider: string, from: string, fail: string[]) => add({ id, name: `Check what ${name(provider)} said`, type: 'check', does: checked, settings: { required }, from: [from], next: [{ when: 'It passes', port: 'pass', sends: 'answers', to: ['result'] }, { when: 'It fails', port: 'fail', sends: 'items', to: fail }] })
    call(first(i), route.first, many ? 'choose' : 'input', `check-${n}`, `Ask ${name(route.first)} first, with one call.`)
    check(`check-${n}`, route.first, first(i), [route.then ? `backup-${n}` : 'none'])
    if (route.then) { call(`backup-${n}`, route.then, `check-${n}`, `backup-check-${n}`, `Ask ${name(route.then)} for the same input, with one call. Do it only when the first answer failed its check.`); check(`backup-check-${n}`, route.then, `backup-${n}`, ['none']) }
  })
  const into = (id: string) => steps.filter((s) => s.next.some((x) => x.to.includes(id))).map((s) => s.id)
  add({ id: 'result', name: 'Return the answer', type: 'output', does: `Return ${and(spec.fields.map((f) => f.id))}, and which service gave them.`, from: into('result'), next: [] })
  add({ id: 'none', name: 'No answer', type: 'output', does: 'Return a clear “not found”, without any values. Never return a guess or the answer that failed.', from: into('none'), next: [] })
  const used = [...new Set(routes.flatMap(({ route }) => [route.first, route.then]).filter((x): x is string => !!x))], monthly = doc.constraints.monthly_call_limits ?? {}
  const services = used.map((id) => serviceOf(id, name(id), steps.filter((s) => s.service === id).map((s) => s.id), spec.providers.find((p) => p.id === id), catalog.find((c) => c.id === id), { most: monthly[id] }))
  const sample = run.benchmark?.provenance === 'sample', { measured } = policy, { goal } = spec
  return {
    format: 'evolvio.pipeline', format_version: '1.0', name: spec.name,
    purpose: `Look up ${and(spec.fields.map((f) => f.label.toLowerCase()))}${columns.length ? ` from ${and(columns)}` : ''}, asking ${plural(services.length, 'service')} in the order that was tested.${spec.useCase ? ` It is for: ${spec.useCase.replace(/[.\s]+$/, '')}.` : ''}`,
    made_from: { kind: 'evaluation', id: evaluation.id, version: policy.version, at: at.toISOString() }, how_to_use: HOW,
    inputs: { count: spec.monthlyInputs, per: 'month', fields: [...columns, ...(several && spec.segmentBy && !columns.includes(spec.segmentBy) ? [spec.segmentBy] : [])], note: 'The names of the columns that were tested. No rows of your data are in this file.' },
    results: spec.fields.map((f) => ({ name: f.id, type: f.kind, required: f.required })),
    steps, services, equity_data: null,
    rules: [`${checked} Decide only by this, because the right answer isn’t known in real use.`, ...RULES],
    limits: { most_calls_per_input: doc.constraints.max_calls, answer_within_ms: goal.deadlineMs, most_usd_per_1000_inputs: goal.maxCostPer1k, ...Object.fromEntries(Object.entries(monthly).filter(([id]) => used.includes(id)).map(([id, n]) => [`most_calls_a_month_${id}`, n])) },
    expected: {
      basis: `${sample ? 'Made-up sample answers. They say nothing about real services.' : 'Measured on your sample.'} ${num(measured.usable.of)} inputs chose the route${v ? `, and ${num(v.measured.usable.of)} others tested it` : '. It has not been tested on others yet'}.`,
      numbers: {
        'Usable when chosen': `${pct(share(measured.usable))} of ${num(measured.usable.of)}`, ...(v && { 'Usable on unseen inputs': `${pct(share(v.measured.usable))} of ${num(v.measured.usable.of)}`, 'Result of that test': { holds: 'It holds up', missed: 'It missed its goal', inconclusive: 'Too small to be sure' }[v.verdict] }),
        'Cost per 1,000 inputs': usd((v?.measured ?? measured).costPer1k), 'Cost a month, estimated': usd((v?.measured ?? measured).monthlyCost), '95% answered within': ms((v?.measured ?? measured).p95Ms),
      },
      in_production: 'Nothing here has run in production.',
    },
    tests: [
      ...routes.flatMap(({ route, groups }) => { const when = many ? ` when ${groups[0]}` : ''; return [`${name(route.first)} is asked first${when}.`, ...(route.then ? [`When ${name(route.first)} passes the check, ${name(route.then)} is not called${when}.`, `When ${name(route.first)} times out, returns a 500, can’t be read or lacks ${required[0] ?? 'a required field'}, ${name(route.then)} is called once${when}.`] : [`When ${name(route.first)} fails, no other service is called${when}.`])] }),
      ...(many ? [`An input with an unknown ${by} takes the default way, and doesn’t cause an error.`] : []),
      'When every service fails, the result is “not found”, with no values.', `No input ever makes more than ${plural(doc.constraints.max_calls, 'call')}.`,
      ...(goal.deadlineMs ? [`95% of inputs are answered within ${ms(goal.deadlineMs)}, counting both calls.`] : []), ...(services.some((s) => s.auth.length) ? [KEY_TEST] : []),
    ],
    open_questions: [
      ...(v ? (v.verdict === 'holds' ? [] : [`${v.verdict === 'missed' ? 'This route missed its goal on unseen inputs.' : 'The test was too small to be sure of this route.'} Should it be built at all?`]) : ['This route has not been tested on unseen inputs. Should that happen first?']),
      ...(sample ? ['The services and answers behind this route are made up. Which real services should take their place?'] : []), ...services.filter((s) => !s.request).map(askFor),
    ],
    notes: run.benchmark?.warnings ?? [], source: { policy: doc },
  }
}
