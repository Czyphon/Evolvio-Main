// What goes into each PDF. The numbers come from the same places as the pages they are downloaded from.

import type { Evaluation, Policy, Run } from '../backend/contract.ts'
import { day, goalText, ms, num, OUTCOME_TEXT, pct, plural, price as each, share, signed, usd, VERDICT_TEXT } from '../format.ts'
import type { GraphEdge, GraphNode, Point } from '../graph/arrange.ts'
import type { Schematic, Step } from '../schematic.ts'
import { routeText, slotsOf } from '../ui/slots.ts'
import type { Quote, Workflow } from '../workflow/contract.ts'
import { about, KIND, money, toGraph } from '../workflow/view.tsx'
import { Doc, INK, type Cell } from './doc.ts'

const KINDS: Record<string, string> = { ...Object.fromEntries(Object.entries(KIND).map(([kind, { name }]) => [kind, name])), choose: 'Choose' }
const mono = (text: string): Cell => ({ text, font: 'mono' }), strong = (text: string): Cell => ({ text, font: 'bold' })
const rate = (r: { count: number; of: number; low: number; high: number }) => (r.of ? `${pct(share(r))}, likely ${pct(r.low)} to ${pct(r.high)}` : 'No data')

// ---------------------------------------------------------------- An evaluation

export function reportPdf({ id, createdAt, spec }: Evaluation, run: Run, policy: Policy | null, at = new Date()) {
  const b = run.benchmark, slots = slotsOf(spec.providers), name = (pid: string) => slots[pid]?.name ?? pid, v = policy?.validation ?? null, label = (sid: string) => spec.segments.find((s) => s.id === sid)?.label ?? sid
  const doc = new Doc(spec.name, 'Evaluation report', spec.useCase)
  doc.facts([
    ['Evaluated', `${day(run.startedAt)}, version ${spec.version} of the setup`], ['Goal', `${goalText(spec.goal)}.`],
    ['Services', spec.providers.map((p) => p.name).join(', ')], ['Inputs', `${plural(spec.inputs, 'input')}: ${num(spec.training)} to choose the route, ${num(spec.holdout)} set aside to test it`],
    ['Answers', b?.provenance === 'sample' ? strong('Made up. This run used sample services, so it says nothing about real ones.') : 'From live calls to the services'],
    ['Spent', `${usd(run.progress.spend)} on ${plural(run.progress.callsDone, 'call')}, with a limit of ${usd(run.spendCap)}`],
  ])
  if (run.status !== 'done') doc.text(run.status === 'failed' ? `This run failed. ${run.error ?? ''}` : 'This run stopped early, so what follows covers only the inputs that finished.', { color: INK.warm })

  doc.heading(v ? VERDICT_TEXT[v.verdict] : policy ? `Version ${policy.version} of the route is frozen, and not tested yet` : 'No route has been frozen')
  if (v) v.reasons.forEach((r) => doc.text(r, { gap: 4 }))
  doc.text(v ? (v.verdict === 'holds' ? 'This shows it worked on your sample. Nothing has been switched on, and it is up to you to deploy it.' : 'Don’t deploy this version. Test more inputs, or choose a safer route.')
    : policy ? 'It was chosen from inputs it has already seen. Treat it as an example until it has been tested on the ones that were set aside.' : 'What was measured is below. Choose and freeze a route in Evolvio to add it to this report.')
  if (policy) {
    const seen = (sid: string) => v?.segments.find((x) => x.segmentId === sid)?.measured.usable
    doc.heading('The route')
    doc.table([{ head: spec.segmentBy ?? 'Inputs', share: 20 }, { head: 'Ask', share: 38 }, { head: 'Usable when chosen', share: 21 }, { head: 'On unseen inputs', share: 21 }],
      policy.segments.map((s) => { const u = seen(s.segmentId); return [strong(label(s.segmentId)), routeText(s.route, slots), `${pct(share(s.measured.usable))} of ${num(s.measured.usable.of)}`, u?.of ? `${pct(share(u))} of ${num(u.of)}` : 'Not tested'] }))
    doc.text('The second service is asked only when the first answer can’t be read or lacks a required field.', { color: INK.soft })
  }
  if (policy && v) {
    const points = (n: number) => `${(n * 100).toFixed(1)} points`, range = (d: { value: number; low: number; high: number }, show: (n: number) => string) => { const end = (n: number) => signed(n, show).replace('The same', 'no difference'); return `${signed(d.value, show)} (likely ${end(d.low)} to ${end(d.high)})` }
    doc.heading('Against simpler choices')
    doc.text(`All on the same ${num(v.measured.usable.of)} unseen inputs.`, { color: INK.soft })
    doc.table([{ head: '', share: 26 }, { head: 'Usable', share: 17 }, { head: 'Per 1,000', share: 11, right: true }, { head: 'Slow calls', share: 11, right: true }, { head: 'This route’s cost', share: 18 }, { head: 'This route’s usable results', share: 20 }], [
      [strong('This route'), rate(v.measured.usable), usd(v.measured.costPer1k), ms(v.measured.p95Ms), '', ''],
      ...v.comparisons.map((c): Cell[] => [`${routeText(c.route, slots)}. ${c.kind === 'single' ? 'Best single service' : 'Best fallback used everywhere'}${c.metGoal ? '' : ', though it missed the goal'}.`, rate(c.measured.usable), usd(c.measured.costPer1k), ms(c.measured.p95Ms), range(c.costPer1k, usd), range(c.usable, points)]),
    ])
  }
  if (b) {
    doc.heading('What each service did')
    doc.text(`Every service was asked the same ${num(b.inputs)} inputs.${b.setAside && !v ? ` ${plural(b.setAside, 'input is', 'inputs are')} set aside and not counted here.` : ''} The ranges show where the true share is likely to be, given how many inputs were tested.`, { color: INK.soft })
    doc.table([{ head: 'Service', share: 19 }, { head: 'Usable', share: 20 }, { head: 'Right, of what could be checked', share: 20 }, { head: 'Typical', share: 10, right: true }, { head: 'Slow (95%)', share: 11, right: true }, { head: 'Spent', share: 9, right: true }, { head: 'Per usable', share: 11, right: true }],
      b.providers.map((m) => [strong(name(m.providerId)), rate(m.usable), rate(m.accuracy), ms(m.p50Ms), ms(m.p95Ms), usd(m.spend), m.costPerUsable === null ? 'No data' : each(m.costPerUsable)]))
    const seen = OUTCOMES.filter((o) => b.providers.some((m) => m.outcomes[o]))
    doc.subheading('How the answers came back')
    doc.table([{ head: '', share: 30 }, ...b.providers.map((m) => ({ head: name(m.providerId), share: 70 / b.providers.length, right: true }))], seen.map((o) => [OUTCOME_TEXT[o], ...b.providers.map((m) => num(m.outcomes[o] ?? 0))]), b.providers.length > 5 ? 7.6 : 8.8)
    if (spec.segments.length > 1) {
      doc.subheading(`Usable by ${spec.segmentBy ?? 'group'}`)
      doc.table([{ head: '', share: 30 }, ...b.providers.map((m) => ({ head: name(m.providerId), share: 70 / b.providers.length, right: true }))], spec.segments.map((s) => [label(s.id), ...b.providers.map((m) => { const r = m.segments.find((x) => x.segmentId === s.id)?.usable; return r?.of ? `${pct(share(r))} of ${num(r.of)}` : 'No data' })]), b.providers.length > 5 ? 7.6 : 8.8)
    }
    if (b.recovery.length) {
      doc.subheading('When one fails, does another help?')
      doc.table([{ head: 'When this fails', share: 34 }, { head: 'This is asked', share: 34 }, { head: 'Usable', share: 32 }], b.recovery.filter((r) => r.usable.of).map((r) => [name(r.first), name(r.then), `${num(r.usable.count)} of ${num(r.usable.of)}`]))
    }
  }
  doc.heading('What counted as a usable answer')
  doc.table([{ head: 'Field', share: 26 }, { head: 'Needed', share: 16 }, { head: 'Compared with the known answer', share: 58 }], spec.fields.map((f) => [strong(f.label), f.required ? 'Yes' : 'No', f.compare === 'any' ? 'Only has to be there' : f.compare === 'within' ? (f.tolerance ? `Within ${pct(f.tolerance, 0)}` : 'The same number') : 'The same, apart from capitals and punctuation']))
  doc.text(spec.acceptance === 'checks' ? 'Known answers were not needed. An answer is usable when every needed field has a value, so this doesn’t say how often the values are right.' : 'An answer is usable when every needed field has a value and matches the known answer.', { color: INK.soft })
  doc.heading('What this rests on')
  const measured = (v ?? policy)?.measured
  doc.facts([
    ['Observed', `${plural(b?.inputs ?? 0, 'input')} asked of every service${v ? `, and ${num(v.measured.usable.of)} others that tested the route on ${day(v.at)}` : ''}.`],
    ['Estimated', measured ? `About ${usd(measured.monthlyCost)} a month for ${num(spec.monthlyInputs)} inputs, if they look like the sample and prices stay the same.` : 'Nothing yet, because no route has been chosen.'],
    ['In production', 'Nothing. Evolvio has not sent any live traffic through this route.'],
  ])
  if (b?.warnings.length) { doc.subheading('Keep in mind'); doc.list(b.warnings) }
  doc.text(`Evaluation ${id}, made ${day(createdAt)}. Run ${run.id}.`, { size: 8.5, color: INK.faint })
  return doc.bytes(at)
}
const OUTCOMES = Object.keys(OUTCOME_TEXT) as (keyof typeof OUTCOME_TEXT)[]

// ---------------------------------------------------------------- A workflow

const evidence = (w: Workflow) => !w.evidence ? 'Assumptions entered on the canvas. Nothing was measured.' : w.evidence.provenance === 'sample' ? `Made-up sample answers to ${plural(w.evidence.sample, 'input')}. They say nothing about real services.` : `Measured on ${plural(w.evidence.sample, 'input')}, then projected.`

export function workflowPdf(w: Workflow, quote: Quote, positions?: Record<string, Point>, at = new Date()) {
  const { nodes, edges } = toGraph(w, quote), parts = w.components.filter((c) => c.type !== 'note'), name = (id: string) => w.components.find((c) => c.id === id)?.name ?? id, note = new Map(nodes.map((n) => [n.id, n])), notes = w.components.filter((c) => c.type === 'note')
  const doc = new Doc(w.name, 'Workflow', w.note)
  doc.facts([
    ['Cost, estimated', strong(`${money(quote.totalMicros)} a ${w.per}`)], ['Calls, expected', `${about(quote.calls)}, and ${num(quote.callLimit)} at worst`],
    ...(quote.usable === null ? [] : [['Usable, estimated', pct(quote.usable)] as [string, Cell]]), ['Numbers from', evidence(w)],
    ...(w.equity ? [['Stock data', `${w.equity.interval} bars for ${w.equity.symbols.join(', ')}, ${w.equity.start === 'latest' ? 'latest session' : w.equity.start}${w.equity.end ? ` through ${w.equity.end}` : ''}${w.equity.derive.length ? `, rolled up to ${w.equity.derive.join(', ')}` : ''}`] as [string, Cell]] : []),
    ['Date', day(at.toISOString())],
  ])
  doc.graph(nodes, edges, KINDS, positions)
  if (quote.issues.length) { doc.heading('Needs attention'); doc.list(quote.issues.map((i) => i.text)) }
  doc.heading('Parts')
  doc.table([{ head: 'Name', share: 27 }, { head: 'Kind', share: 12 }, { head: 'Details', share: 37 }, { head: `Items a ${w.per}`, share: 12, right: true }, { head: 'Calls', share: 12, right: true }, { head: 'Cost', share: 12, right: true }], parts.map((c): Cell[] => {
    const p = quote.parts[c.id]
    const details = c.type === 'source' ? `${pct(c.passRate)} pass the checks, ${money(c.unitMicros)} a call${note.get(c.id)?.tag ? ', assumed' : ''}` : c.type === 'check' ? c.rule || 'No rule written down' : c.type === 'transform' ? `${c.takes.join(', ') || 'Anything'} to ${c.gives.join(', ') || 'anything'}` : c.type === 'output' ? c.takes.join(', ') || 'Any accepted answer' : c.type === 'filter' && c.test?.field ? `${note.get(c.id)?.note}, by ${c.test.field}` : note.get(c.id)?.note ?? ''
    return [strong(c.name), KIND[c.type].name, p?.on ? details : 'Not in use', p?.on ? about(p.items) : '', p?.calls ? about(p.calls) : '', p?.micros ? money(p.micros) : '']
  }))
  if (w.connections.length) {
    doc.heading('Connections')
    doc.table([{ head: 'From', share: 34 }, { head: 'When', share: 18 }, { head: 'To', share: 34 }, { head: `Items a ${w.per}`, share: 14, right: true }], w.connections.map((x) => [name(x.from), note.get(x.from)?.outputs?.find((o) => o.id === x.port)?.label ?? 'Always', name(x.to), about(quote.wires[`${x.from}.${x.port}>${x.to}`] ?? 0)]))
  }
  if (notes.length) { doc.heading('Notes on the canvas'); doc.list(notes.map((n) => n.name)) }
  doc.text('Costs, calls and usable results are estimates. Nothing here has run in production.', { color: INK.soft })
  return doc.bytes(at)
}

// ---------------------------------------------------------------- A schematic to build from

function drawing({ steps, services }: Schematic): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const named = (s: Step) => s.next.length > 1
  return {
    nodes: steps.map((s) => ({ id: s.id, kind: s.type, title: s.name, note: `Step ${s.order}`, icon: null, ...(s.service && { label: services.find((x) => x.id === s.service)?.name }), inputs: s.from.length ? [{ id: 'in' }] : [], outputs: s.next.map((n) => ({ id: n.port, ...(named(s) && { label: SHORT[n.port] ?? n.when }) })) })),
    edges: steps.flatMap((s) => s.next.flatMap((n) => n.to.map((to): GraphEdge => ({ id: `${s.id}.${n.port}>${to}`, from: s.id, out: n.port, to, in: 'in', ...(n.port === 'fail' && { tone: 'retry' as const }) })))),
  }
}
const SHORT: Record<string, string> = { pass: 'Passes', fail: 'Fails', hit: 'Known', miss: 'New', a: 'First share', b: 'The rest', items: 'Within', over: 'Over' }
const pretty = (key: string) => { const text = key.replaceAll('_', ' ').replace(/\busd\b/, 'USD').replace(/ ms$/, ''); return text[0].toUpperCase() + text.slice(1) }
const shown = (value: unknown): string => value === null || value === undefined || value === '' ? 'Not set' : Array.isArray(value) ? value.join(', ') || 'None' : typeof value === 'object' ? Object.entries(value).map(([k, x]) => `${k}: ${shown(x)}`).join(', ') : typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 6 }) : typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)
/** Shares and times read better with their unit. */
const said = (key: string, value: unknown) => typeof value !== 'number' ? shown(value) : key.includes('share') ? pct(value) : key.endsWith('_ms') ? ms(value) : key.includes('usd') ? each(value) : shown(value)

export function schematicPdf(s: Schematic, at = new Date()) {
  const doc = new Doc(s.name, 'Pipeline schematic', s.purpose), step = new Map(s.steps.map((x) => [x.id, x])), called = (id: string) => { const x = step.get(id); return x ? `step ${x.order}, ${x.name}` : id }
  doc.facts([['Made from', `${s.made_from.kind === 'evaluation' ? `An evaluation, route version ${s.made_from.version}` : 'A workflow'}, ${day(s.made_from.at)}`], ['Numbers from', s.expected.basis], ['In production', s.expected.in_production], ['Still open', s.open_questions.length ? strong(`${plural(s.open_questions.length, 'question')} to settle first, listed below`) : 'Nothing']])
  doc.heading('How to use this')
  doc.text('Give this file to a coding agent, such as Codex, Cursor or Claude Code, together with the codebase it should work in. The JSON download says the same thing in a form that is easier for a program to read.')
  doc.list(s.how_to_use, { numbered: true })
  if (s.open_questions.length) { doc.heading('Settle these first'); doc.list(s.open_questions, { numbered: true }) }
  const { nodes, edges } = drawing(s)
  doc.graph(nodes, edges, KINDS)
  doc.heading('Steps', 90)
  for (const x of s.steps) {
    doc.subheading(`${x.order}. ${x.name}`, `${KINDS[x.type] ?? x.type}, id ${x.id}`)
    doc.text(x.does, { gap: 3 })
    const settings = Object.entries(x.settings ?? {}).filter(([, value]) => value !== null && value !== '' && !(Array.isArray(value) && !value.length))
    doc.table([{ head: '', share: 24 }, { head: '', share: 76 }], [
      ...(x.service ? [[{ text: 'Service', color: INK.soft }, s.services.find((v) => v.id === x.service)?.name ?? x.service] as Cell[]] : []),
      ...x.next.map((n): Cell[] => [{ text: n.when, color: n.port === 'fail' ? INK.warm : INK.soft }, n.to.length ? `Send ${n.sends === 'items' ? 'the item' : 'the answer'} to ${n.to.map(called).join(' and ')}` : n.otherwise ?? 'It ends here']),
      ...settings.map(([key, value]): Cell[] => [{ text: pretty(key), color: INK.soft }, said(key, value)]),
      ...(x.expected?.calls ? [[{ text: 'Expected', color: INK.soft }, `${about(x.expected.calls)} calls, ${money(x.expected.cost_usd * 1e6)}`] as Cell[]] : []),
    ])
  }
  doc.heading('Services', 120)
  for (const v of s.services) {
    doc.subheading(v.name, `id ${v.id}`, 90)
    doc.facts([
      ...(!v.request ? [['Request', strong('Not known. See the open questions.')] as [string, Cell]] : 'url' in v.request ? [['Request', mono(`${v.request.method} ${v.request.url}`)] as [string, Cell]] : [['Request', `With ${v.request.library}`] as [string, Cell]]),
      ...(v.request?.prepare ? [['Before sending', v.request.prepare] as [string, Cell]] : []),
      ['Key', v.auth.length ? v.auth.map((k) => `Read ${k.environment_variable} from the environment. Send it ${k.sent}.`).join('\n') : v.request ? 'None needed' : 'Not known'],
      ...(v.timeout_ms ? [['Give up after', ms(v.timeout_ms)] as [string, Cell]] : []),
      ...(v.response ? [['Answer', `${v.response.format}. ${v.response.find_the_record}`], ['Fields', mono(Object.entries(v.response.fields).map(([f, path]) => `${f} = ${path}`).join('\n'))]] as [string, Cell][] : []),
      ['Price', `${v.price.usd_per_call ? `${each(v.price.usd_per_call)} a call${v.price.failed_calls === 'unknown' ? '' : `, and failed calls are ${v.price.failed_calls}`}. ` : ''}${v.price.note}`],
      ...(v.most_calls ? [['Most calls', num(v.most_calls)] as [string, Cell]] : []),
      ...(v.documentation ? [['Documentation', v.documentation] as [string, Cell]] : []), ...(v.usage_terms ? [['Terms of use', v.usage_terms] as [string, Cell]] : []),
      ...(v.notes.length ? [['Notes', v.notes.join('\n')] as [string, Cell]] : []),
    ])
  }
  const paths = s.services.find((v) => v.response)?.response?.how_to_read_a_path
  if (paths) doc.text(`How to read a field’s path: ${paths}`, { color: INK.soft })
  if (s.equity_data) {
    const { requests, rules, ...facts } = s.equity_data as { requests: Record<string, unknown>; rules: string[] }
    doc.heading('Stock data')
    doc.facts([...Object.entries(facts).map(([k, value]): [string, Cell] => [pretty(k), shown(value)]), ...Object.entries(requests).map(([k, value]): [string, Cell] => [`Request to ${s.services.find((x) => x.id === k)?.name ?? k}`, mono(JSON.stringify(value, null, 1).replace(/[{}"]/g, '').split('\n').map((l) => l.trim().replace(/,$/, '')).filter(Boolean).join('\n'))])])
    doc.list(rules)
  }
  doc.heading('What comes out')
  doc.table([{ head: 'Name', share: 40 }, { head: 'Type', share: 30 }, { head: 'Needed', share: 30 }], s.results.map((r) => [mono(r.name), pretty(r.type), r.required === null ? 'Not said' : r.required ? 'Yes' : 'No']))
  doc.heading('Rules')
  doc.list(s.rules)
  doc.heading('Limits')
  doc.facts(Object.entries(s.limits).filter(([, value]) => value !== null).map(([k, value]) => [pretty(k), said(k, value)]), 190)
  doc.heading('What to expect')
  doc.facts(Object.entries(s.expected.numbers), 190)
  doc.text('These are not promises. Compare them with your own logs once it runs.', { color: INK.soft })
  const keys = s.services.flatMap((v) => v.auth.map((k): Cell[] => [mono(k.environment_variable), v.name]))
  if (keys.length) { doc.heading('Environment variables'); doc.text('Set these where the program runs. This file has no keys in it.', { color: INK.soft }); doc.table([{ head: 'Name', share: 50 }, { head: 'For', share: 50 }], keys) }
  doc.heading('Tests to write')
  doc.list(s.tests, { numbered: true })
  if (s.notes.length) { doc.heading('Notes'); doc.list(s.notes) }
  return doc.bytes(at)
}
