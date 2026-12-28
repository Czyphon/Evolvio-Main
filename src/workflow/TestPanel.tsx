'use client'
import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { answerKey, runWorkflow } from '../../dummy/engine/run.ts'
import { Progress } from '../ui/Progress.tsx'
import { price, trusted } from '../../dummy/engine/workflow.ts'
import type { CaseRecord, Provider } from '../backend/contract.ts'
import { ms, num, pct, plural, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { useAction, useWorkspace } from '../workspace/hooks.ts'
import { useStudio } from '../workspace/Studio.tsx'
import { tests, type Answer, type Receipt, type Source, type TestItem, type Trace, type Traced, type Workflow, type WorkflowTest } from './contract.ts'
import { EquityApproval, EquityResults } from './EquityPanel.tsx'
import { about, money } from './view.tsx'

/** Something a workflow was tried on, and what happened. */
export interface Tried { workflow: Workflow; trace: Trace; /** What stood in for a real answer. */ made: string; test?: WorkflowTest }

const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : value)
/** The same components and connections, whatever they are called or wherever they sit. */
export const alike = (a: Workflow, b: Workflow) => { const plain = (w: Workflow) => JSON.stringify(sorted([w.components.filter((c) => c.type !== 'note').map(({ name: _, ...c }) => c), w.connections, w.equity])); return a === b || plain(a) === plain(b) }

/** Sends items through without calling anyone. Sources the benchmark measured give the answers it recorded. */
export function rehearse(workflow: Workflow, count: number, cases: CaseRecord[] = []): Tried {
  const sources = workflow.components.filter((c): c is Source => c.type === 'source'), replayed = sources.filter((s) => trusted(s) && cases.some((c) => c.observations.some((o) => o.providerId === s.provider)))
  const items: TestItem[] = replayed.length ? cases.slice(0, count).map((c) => ({ id: c.id, input: c.input })) : Array.from({ length: count }, (_, n) => ({ id: `Item ${n + 1}`, input: {} })), answers: Record<string, Answer> = {}
  for (const s of replayed) for (const c of cases.slice(0, count)) {
    const o = c.observations.find((x) => x.providerId === s.provider)
    if (o) answers[answerKey(s.id, c.id)] = { ok: o.passedChecks, values: Object.fromEntries(Object.entries(o.values).map(([k, v]) => [k, typeof v === 'boolean' ? String(v) : v])), ms: o.latencyMs, micros: Math.round(o.cost * 1e6), outcome: o.outcome, made: true }
  }
  const rest = sources.filter((s) => !replayed.includes(s)), trace = runWorkflow(workflow, items, answers, Object.fromEntries(sources.map((s) => [s.id, s.passRate])))
  const names = (list: Source[]) => list.map((s) => s.name).join(', ').replace(/, ([^,]+)$/, ' and $1')
  return { workflow, trace, made: [replayed.length && `${names(replayed)} gave the answers the benchmark recorded.`, rest.length && `${names(rest)} answered as often as ${rest.length === 1 ? 'its' : 'their'} pass rate says.`].filter(Boolean).join(' ') }
}

const KEY = 'evolvio.tests'
const kept = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string> } catch { return {} } }
const going = (t?: WorkflowTest) => t?.status === 'queued' || t?.status === 'running'
/** The last test of a workflow. It is followed until it ends, and found again after a reload. */
export function useTests(id: string, workflow: Workflow) {
  const { connection } = useWorkspace(), real = connection.kind === 'studio', [tried, setTried] = useState<Tried>(), { busy, error, act } = useAction('Updating the live workflow test'), alive = useRef(true)
  const [rehearsing, setRehearsing] = useState(false), [reconnecting, setReconnecting] = useState(false)
  const show = (test: WorkflowTest) => { const names = test.pretended.map((s) => test.workflow.components.find((c) => c.id === s)?.name ?? s); setTried({ workflow: test.workflow, trace: test.trace, test, made: names.length ? `${names.join(' and ')} can’t be called from here, so ${names.length === 1 ? 'it' : 'they'} answered as often as the pass rate says.` : '' }) }
  useEffect(() => {
    alive.current = true
    const last = real ? kept()[id] : undefined
    if (last) tests.get(last).then((t) => alive.current && show(t), () => { /* It made room for newer ones. */ })
    return () => { alive.current = false }
  }, [id, real])
  const following = going(tried?.test) ? tried!.test!.id : undefined
  useEffect(() => {
    setReconnecting(false)
    if (!following) return
    let stop = false, timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try { const next = await tests.get(following); if (stop) return; setReconnecting(false); show(next); if (!going(next)) return } catch { if (!stop) setReconnecting(true) }
      if (!stop) timer = setTimeout(poll, 700)
    }
    timer = setTimeout(poll, 400)
    return () => { stop = true; clearTimeout(timer) }
  }, [following])
  return {
    tried, busy, error, rehearsing, reconnecting, running: !!following, stale: !!tried && !alike(tried.workflow, workflow), clear: () => setTried(undefined),
    rehearse: (count: number, cases?: CaseRecord[]) => {
      if (count <= 250) { setTried(rehearse(workflow, count, cases)); return }
      setRehearsing(true)
      // Let the browser paint before running the local simulation.
      requestAnimationFrame(() => setTimeout(() => {
        if (!alive.current) return
        try { setTried(rehearse(workflow, count, cases)) }
        finally { setRehearsing(false) }
      }, 0))
    },
    start: (count: number, calls: number, spend: number, inputs?: string[][], receipt?: Receipt) => act(async () => {
      const test = await tests.start({ workflow, count, callCap: calls, spendCap: spend, ...(receipt && { receipt }), ...(inputs && { inputs }) })
      try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([[id, test.id], ...Object.entries(kept()).filter(([k]) => k !== id)].slice(0, 50)))) } catch { /* It just won't be found again after a reload. */ }
      show(test)
    }),
    stop: () => act(async () => show(await tests.stop(following!))),
  }
}
export type Tests = ReturnType<typeof useTests>

const STATE: Record<Traced['state'], string> = { usable: 'Usable', failed: 'No usable answer', person: 'A person answers it', skipped: 'Left out', waiting: 'Waiting' }
const ORDER: Traced['state'][] = ['failed', 'person', 'waiting', 'usable', 'skipped']

export function TestPanel({ workflow, tests: t, live = [], cases, item, setItem, onClose }: { workflow: Workflow; tests: Tests; live?: Provider[]; /** What the benchmark recorded, when there was one. */ cases?: CaseRecord[]; item?: string; setItem: (id?: string) => void; onClose: () => void }) {
  const { connection, info: { subscription } } = useWorkspace(), sources = workflow.components.filter((c): c is Source => c.type === 'source'), real = connection.kind === 'studio', ready = sources.filter((s) => live.some((p) => p.id === s.provider && p.credential !== 'missing'))
  const [mode, setMode] = useState<'pretend' | 'real'>(workflow.equity ? 'real' : 'pretend'), quote = useMemo(() => price(workflow), [workflow]), stuck = quote.issues.find((i) => i.level === 'stop')
  const replay = !!cases?.length && sources.some((s) => trusted(s)), limit = subscription ? subscription.plans[subscription.tier].rehearsal : 1000
  const most = replay ? Math.min(cases.length, limit) : limit, [requested, setCount] = useState(replay ? most : 100), count = Math.min(requested, most)
  const { tried } = t
  return (
    <>
      <section>
        <div className="inspector-head"><h2>Test this workflow</h2><button type="button" className="icon-button" aria-label="Close the test" onClick={onClose}><X aria-hidden /></button></div>
        {real && <div className="segments" role="group" aria-label="How to test"><button type="button" aria-pressed={mode === 'pretend'} onClick={() => setMode('pretend')}>Rehearse</button><button type="button" aria-pressed={mode === 'real'} onClick={() => setMode('real')}>Real calls</button></div>}
        {stuck ? <p className="callout">{stuck.text}</p> : mode === 'pretend' || !real ? (
          <>
            <p className="hint">{replay ? 'Sends recorded inputs through this wiring. Nobody is called.' : 'Sends made-up items through, using the rates on each card. Nobody is called.'}</p>
            <Count key={most} label="Items" value={count} most={most} onChange={setCount} />
            <button type="button" className="button primary" disabled={t.running || t.rehearsing || t.busy} onClick={() => { setItem(undefined); t.rehearse(count, cases) }}>Rehearse</button>
          </>
        ) : workflow.equity ? <EquityApproval workflow={workflow} live={live} tests={t} /> : <RealCalls workflow={workflow} ready={ready} live={live} tests={t} onStart={() => setItem(undefined)} />}
        {t.rehearsing && <Progress label={`Routing ${num(count)} simulated items`} />}
        {t.reconnecting && <p role="status">Waiting to reconnect. Showing the last known progress.</p>}
        {t.error && <Failure message={t.error} />}
      </section>
      {tried && <Outcome tried={tried} stale={t.stale} item={item} setItem={setItem} running={t.running} busy={t.busy} onStop={t.stop} />}
    </>
  )
}

function Count({ label, value, most, onChange }: { label: string; value: number; most: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value))
  return <label className="form-field">{label}<input type="number" min={1} max={most} step={1} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value && e.currentTarget.validity.valid) onChange(e.currentTarget.valueAsNumber) }} onBlur={() => setText(String(value))} /><small className="hint">Up to {num(most)} items</small></label>
}

function RealCalls({ workflow, ready, live, tests: t, onStart }: { workflow: Workflow; ready: Source[]; live: Provider[]; tests: Tests; onStart: () => void }) {
  const { info: { subscription } } = useWorkspace(), MOST = subscription ? subscription.plans[subscription.tier].testItems : 25
  const { data } = useStudio(), [requested, setCount] = useState(5), count = Math.min(requested, MOST), [own, setOwn] = useState(false), [text, setText] = useState('')
  const service = (s: Source) => live.find((p) => p.id === s.provider), group = ready.length ? service(ready[0])?.workload : undefined, lookups = data?.workloads.find((w) => w.id === group)?.lookups ?? []
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean), rows = lines.map((l) => (lookups.length > 1 ? l.split(',').map((x) => x.trim()) : [l])), n = own ? lines.length : count, wrong = own && lookups.length > 1 && rows.some((r) => r.length !== lookups.length)
  const calls = n * ready.length, spend = Math.ceil(n * ready.reduce((sum, s) => sum + (service(s)?.pricePerCall ?? 0), 0) * 1e6) / 1e6, pretend = workflow.components.filter((c) => c.type === 'source' && !ready.includes(c))
  if (!ready.length) return <p className="hint">None of these sources can be called yet. Add a service from “Services you can benchmark”, or connect a key under Providers. Rehearsing works without either.</p>
  return (
    <>
      <p className="hint">Asks {ready.map((s) => s.name).join(' and ')} for real. A fallback is only called when it’s needed.{pretend.length > 0 && ` ${pretend.map((s) => s.name).join(' and ')} can’t be called, so ${pretend.length === 1 ? 'it is' : 'they are'} made up from the pass rate.`}</p>
      <fieldset className="either"><legend>What to send</legend><label><input type="radio" name="items" checked={!own} onChange={() => setOwn(false)} />Sample items</label><label><input type="radio" name="items" checked={own} onChange={() => setOwn(true)} />My own</label></fieldset>
      {own ? <label className="form-field">One to a line{lookups.length > 0 && `: ${lookups.join(', ')}`}<textarea rows={4} value={text} placeholder={data?.workloads.find((w) => w.id === group)?.examples.slice(0, 2).map((x) => lookups.map((k) => x[k]).join(', ')).join('\n')} onChange={(e) => setText(e.target.value)} />{(wrong || lines.length > MOST) && <span className="hint">{wrong ? `Each line needs ${lookups.join(' and ')}, with a comma between.` : `Use at most ${MOST} lines.`}</span>}</label>
        : <Count key={MOST} label="Items" value={count} most={MOST} onChange={setCount} />}
      <button type="button" className="button primary" disabled={t.busy || t.running || t.rehearsing || !n || n > MOST || wrong} onClick={() => { onStart(); void t.start(n, calls, spend, own ? rows : undefined) }}>{t.running ? 'Testing' : `Approve up to ${plural(calls, 'call')}, ${usd(spend)}`}</button>
    </>
  )
}

const LISTED = 60
function Outcome({ tried: { workflow, trace, made, test }, stale, item, setItem, running, busy, onStop }: { tried: Tried; stale: boolean; item?: string; setItem: (id?: string) => void; running: boolean; busy: boolean; onStop: () => void }) {
  const n = trace.items.length, wanted = trace.items.filter((i) => i.state !== 'skipped').length, count = (state: Traced['state']) => trace.items.filter((i) => i.state === state).length
  // The same number of items at the rates on the cards, so a surprise is easy to see.
  const expected = useMemo(() => price({ ...workflow, components: workflow.components.map((c) => (c.type === 'input' ? { ...c, items: Math.max(1, n) } : c)) }), [workflow, n]), asked = Object.entries(trace.parts).reduce((sum, [id, p]) => sum + (workflow.components.some((c) => c.id === id && c.type === 'source') ? p.items : 0), 0)
  const list = [...trace.items].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)), slow = [...trace.items].map((i) => i.ms).filter(Boolean).sort((a, b) => a - b), name = (id: string) => workflow.components.find((c) => c.id === id)?.name ?? id
  return (
    <>
      <section aria-label="What happened" aria-live="polite">
        {running ? (
          <>
            <p className="total"><strong>{num(test!.calls)}</strong><span>of up to {plural(test!.callCap, 'call')}</span></p>
            <Progress label={test!.activity || (test!.status === 'queued' ? 'Waiting for the worker' : 'Following the workflow')}
              done={test!.calls} total={test!.callCap} detail={`Call budget used · ${num(n - count('waiting'))} of ${num(n)} items resolved`} />
            <div><button type="button" className="button small" disabled={busy} onClick={onStop}>Stop</button></div>
          </>
        ) : <p className="total"><strong>{num(count('usable'))}</strong><span>of {num(wanted)} usable</span></p>}
        {test?.error && <p className="callout">{test.error}</p>}
        {stale && <p className="hint">The workflow has changed since this test.</p>}
        {!running && (
          <dl className="figures versus">
            <div><dt /><dd>Saw</dd><dd>Expected</dd></div>
            <div><dt>Usable</dt><dd>{wanted ? pct(count('usable') / wanted) : 'None'}</dd><dd>{expected.usable === null ? 'None' : pct(expected.usable)}</dd></div>
            <div><dt>Calls{test && !test.pretended.length ? '' : ' needed'}</dt><dd>{num(test && workflow.equity ? test.calls : asked)}</dd><dd>{about(expected.calls)}</dd></div>
            <div><dt>Cost</dt><dd>{money(test && workflow.equity ? Math.round(test.spend * 1e6) : trace.items.reduce((sum, i) => sum + i.micros, 0) + workflow.components.reduce((sum, c) => sum + (c.type === 'review' ? trace.parts[c.id]?.micros ?? 0 : 0), 0))}</dd><dd>{money(expected.totalMicros)}</dd></div>
            {test && test.pretended.length > 0 && <div><dt>Really spent</dt><dd>{usd(test.spend)}</dd><dd /></div>}
            {slow.length > 0 && <div><dt>Usual time</dt><dd>{ms(slow[Math.floor((slow.length - 1) / 2)])}</dd><dd /></div>}
            {count('person') > 0 && <div><dt>For a person</dt><dd>{num(count('person'))}</dd><dd /></div>}
            {count('skipped') > 0 && <div><dt>Left out</dt><dd>{num(count('skipped'))}</dd><dd /></div>}
          </dl>
        )}
        {test && workflow.equity && <EquityResults test={test} />}
        {made && <p className="hint">{made}</p>}
      </section>
      <section aria-label="Items">
        <h2>{item ? 'The way it went' : 'Each item'}</h2>
        <ul className="tried">
          {list.slice(0, LISTED).map((i) => (
            <li key={i.id} data-state={i.state}>
              <button type="button" aria-pressed={item === i.id} onClick={() => setItem(item === i.id ? undefined : i.id)}><strong>{i.id}</strong><span>{i.state === 'usable' && i.by.length ? name(i.by.at(-1)!) : STATE[i.state]}</span></button>
              {item === i.id && (
                <div>
                  <ol className="steps">{i.steps.map((s, k) => <li key={k}><strong>{name(s.at)}</strong>{s.text}</li>)}</ol>
                  {Object.keys(i.values).length > 0 && <dl className="figures">{Object.entries(i.values).map(([k, v]) => <div key={k}><dt>{k.replaceAll('_', ' ')}</dt><dd>{v === null ? 'Missing' : String(v)}</dd></div>)}</dl>}
                </div>
              )}
            </li>
          ))}
        </ul>
        {list.length > LISTED && <p className="hint">And {num(list.length - LISTED)} more{list[LISTED].state === 'usable' ? ', all usable' : ''}.</p>}
      </section>
    </>
  )
}
