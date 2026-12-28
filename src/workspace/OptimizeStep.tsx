'use client'
import { Check, Layers, X } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { tryRoute, type Tried } from '../../dummy/engine/manual.ts'
import type { Candidate, Goal, Limit, Optimization, Provider, ProviderMetrics, Route, Spec } from '../backend/contract.ts'
import { ms, num, pct, plural, price, share, usd } from '../format.ts'
import { Block, Bullet, Failure, Loading, Warnings } from '../ui/bits.tsx'
import { Progress } from '../ui/Progress.tsx'
import { FrontierChart } from '../ui/charts.tsx'
import { firstStop, RouteGraph, secondStop, segmentStop } from '../ui/RouteGraph.tsx'
import { RouteChip, RouteLine } from '../ui/RouteLine.tsx'
import { routeText, slotsOf } from '../ui/slots.ts'
import { AddApi } from './AddApi.tsx'
import { ApiEvidence } from './Evidence.tsx'
import { useAction, useAdditions, useLoad, useWorkspace, type Followed } from './hooks.ts'
import { NotYet } from './next.tsx'

/** Waits for a short pause, so dragging a slider doesn't send a request per pixel. */
function useSettled<T>(value: T, wait: number) {
  const [settled, set] = useState(value)
  useEffect(() => { const t = setTimeout(() => set(value), wait); return () => clearTimeout(t) }, [value, wait])
  return settled
}

export function OptimizeStep({ evaluation, run, reload }: Followed) {
  if (run?.status !== 'done') {
    const running = run?.status === 'running' || run?.status === 'queued'
    return (
      <div className="document">
        {running ? <NotYet title="The run is still going" text="Routes are compared once every input has been tested." href={`/app/evaluations/${evaluation.id}/benchmark`} action="Watch the run" />
          : <NotYet title="No finished run yet" text="Routes are worked out from recorded answers, so every input has to be tested first." href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" />}
      </div>
    )
  }
  return <Optimizer evaluation={evaluation} run={run} reload={reload} />
}

/** The highest target this choice still meets. */
const targetOf = (c: Candidate) => Math.floor(share(c.measured.usable) * 1e4) / 1e4

/** "s1:first>then;s2:first", so a hand-wired route can travel in a link. */
const pack = (routes: Routes) => Object.entries(routes).map(([s, r]) => `${s}:${r.first}${r.then ? `>${r.then}` : ''}`).join(';')
function unpack(text: string | null, spec: Spec): Routes | undefined {
  const known = (id?: string) => !!id && spec.providers.some((p) => p.id === id)
  const routes = Object.fromEntries((text ?? '').split(';').map((part): [string, Route] => { const [s, r = ''] = part.split(':'), [first, then] = r.split('>'); return [s, { first, then: then || null }] }))
  return spec.segments.every((s) => known(routes[s.id]?.first) && (!routes[s.id].then || known(routes[s.id].then!))) ? routes : undefined
}
/** What an API counts for until someone says otherwise. */
const GUESS = 0.9

function Optimizer({ evaluation: { id, spec }, run, reload }: Followed) {
  const { backend, changed, info } = useWorkspace(), router = useRouter(), { busy: freezing, error: freezeError, act } = useAction('Saving the selected route'), query = useSearchParams()
  const [goal, setGoal] = useState<Goal>(spec.goal), [selected, select] = useState<string>(), [other, setOther] = useState<string>()
  const settled = useSettled(goal, 120)
  const runId = run!.id
  const { data, error, busy, retry } = useLoad(JSON.stringify(settled), (b, signal) => b.optimize(runId, { goal: settled, save: false }, signal))
  const [last, setLast] = useState<Optimization>()
  useEffect(() => { if (data) setLast(data) }, [data])

  // ---- Wired by hand, with services that may not have been part of the run
  const more = useAdditions(runId), [mine, setMine] = useState<Routes | undefined>(() => unpack(query.get('mine'), spec)), [extras, setExtras] = useState<Provider[]>([]), [guessed, setGuessed] = useState<Record<string, { passes: number; /** Chosen over a benchmark that exists. */ instead: boolean }>>({})
  const measured = useMemo(() => [...spec.providers, ...(more.data?.providers ?? [])], [spec, more.data]), has = (p: string) => measured.some((x) => x.id === p)
  // A finished benchmark replaces the estimate that stood in for it, unless someone chose the estimate over it.
  const guesses = useMemo(() => Object.fromEntries(Object.entries(guessed).filter(([p, g]) => g.instead || !measured.some((x) => x.id === p)).map(([p, g]) => [p, g.passes])), [guessed, measured])
  const providers = useMemo(() => [...measured, ...extras.filter((p) => !measured.some((x) => x.id === p.id))].map((p) => ({ ...p, tag: p.id in guesses ? 'est.' : measured.some((x) => x.id === p.id) ? undefined : 'new' })), [measured, extras, guesses])
  const tried = useMemo(() => (mine && more.data ? tryRoute(spec, providers, more.data.cases, mine, goal, guesses) : undefined), [mine, more.data, spec, providers, goal, guesses])

  const shown = data ?? last
  const stale = busy || goal !== settled
  const change = (next: Goal) => { setOther(undefined); setGoal(next) }
  const freeze = () => act(async () => {
    await backend.optimize(runId, { goal, save: true })
    changed()
    reload()
    router.push(`/app/evaluations/${id}/evidence`)
  })
  // Another choice from the strip can be looked at without changing the goal.
  const viewed = other && shown && other !== shown.best.id ? shown.frontier.find((c) => c.id === other) : undefined, route = viewed ?? shown?.best
  const stretches = useMemo(() => (!shown || !route ? [] : spec.segments.flatMap((s) => {
    const found = shown.segments.find((x) => x.segmentId === s.id), chosen = mine?.[s.id] ?? route.routes[s.id]
    return chosen ? [{ id: s.id, label: s.label, inputs: found?.inputs ?? s.training, route: chosen, second: mine ? tried?.second[s.id] ?? null : viewed ? null : found?.fallback?.count ?? null }] : []
  })), [shown, route, viewed, spec, mine, tried])
  if (!shown || !route) return <div className="document">{error ? <Failure message={error} onRetry={retry} /> : <Loading what="routes" />}</div>

  const wire = (next: Routes) => {
    const all = { ...(mine ?? route.routes), ...next }
    // A service without a benchmark can be tried straight away, on an estimate.
    setGuessed((old) => ({ ...old, ...Object.fromEntries(Object.values(all).flatMap((r) => [r.first, r.then]).filter((p): p is string => !!p && !has(p) && !(p in old)).map((p) => [p, { passes: GUESS, instead: false }])) }))
    setMine(all)
    setOther(undefined)
  }
  const leave = () => { setMine(undefined); select(undefined) }
  const inUse = mine ? [...new Set(Object.values(mine).flatMap((r) => [r.first, r.then]).filter((p): p is string => !!p))] : []
  const freezeMine = () => act(async () => {
    await backend.optimize(runId, { goal: { ...goal, allowed: spec.providers.map((p) => p.id), maxCalls: 2 }, save: true, routes: mine })
    changed()
    reload()
    router.push(`/app/evaluations/${id}/evidence`)
  })
  /** Services from outside the run need an evaluation of their own. Everything was recorded already, so this calls nobody. */
  const keep = () => act(async () => {
    const ids = [...inUse, ...spec.providers.map((p) => p.id).filter((p) => !inUse.includes(p))].slice(0, Math.max(2, inUse.length)), next = await backend.branch(runId, ids)
    changed()
    router.push(`/app/evaluations/${next.id}/route?mine=${encodeURIComponent(pack(mine!))}`)
  })
  // The practice result has made-up services, so real ones can't join it. The sample companies have made-up ones to spare.
  const simulated = run!.benchmark?.provenance === 'sample' && !!spec.providers[0].workload
  const start = providers.find((p) => p.id === (selected?.split('/')[1] ?? '')), stat = more.data?.benchmark?.providers.find((m) => m.providerId === start?.id)
  const estimate = (p: string) => (value?: number) => setGuessed((old) => { const { [p]: _gone, ...rest } = old; return value === undefined ? rest : { ...rest, [p]: { passes: value, instead: has(p) } } })
  const result = mine ? tried && { title: `${tried.guessed.length ? 'About ' : ''}${pct(share(tried.measured.usable), tried.guessed.length ? 0 : 1)} usable`, note: `${usd(tried.measured.costPer1k)} per 1,000` } : { title: `${pct(share(route.measured.usable))} usable`, note: `${usd(route.measured.costPer1k)} per 1,000` }
  return (
    <>
      <div className="graph-view">
        <div className="graph-bar">
          {mine && tried ? (
            <Mine tried={tried} best={shown} goal={goal} tooMany={inUse.length > info.limits.providers ? inUse.length : 0} name={(p) => providers.find((x) => x.id === p)?.name ?? p}>
              {!tried.guessed.length && !tried.misses.length && shown.status !== 'not_enough_data' && (inUse.every((p) => spec.providers.some((x) => x.id === p))
                ? <button type="button" className="button primary" disabled={freezing} onClick={freezeMine}>{freezing ? 'Freezing' : 'Freeze my route'}</button>
                : inUse.length <= info.limits.providers && <button type="button" className="button primary" disabled={freezing} onClick={keep}>{freezing ? 'Saving' : 'Keep as its own evaluation'}</button>)}
              {!tried.guessed.length && tried.misses.length === 1 && tried.misses[0] === 'usable' && <button type="button" className="button" onClick={() => setGoal({ ...goal, minUsable: Math.floor(share(tried.measured.usable) * 1e4) / 1e4 })}>Aim for {pct(Math.floor(share(tried.measured.usable) * 1e4) / 1e4)} instead</button>}
              <button type="button" className="button" onClick={leave}>{shown.status === 'route_found' ? 'Back to the recommended route' : 'Back to the closest route'}</button>
            </Mine>
          ) : viewed ? <Other choice={viewed} result={shown} onUse={() => change({ ...goal, objective: 'cost', minUsable: targetOf(viewed) })} onBack={() => setOther(undefined)} />
            : <Recommendation result={shown} spec={spec} onAdjust={(more) => change({ ...goal, ...more })}>
                {shown.status === 'route_found' && <button type="button" className="button primary" disabled={freezing || stale} onClick={freeze}>{freezing ? 'Freezing' : 'Freeze this route'}</button>}
              </Recommendation>}
          {stale && <Progress label="Replaying candidate routes" />}
          {error && <Failure message={error} onRetry={retry} />}
          {freezeError && <Failure message={freezeError} />}
        </div>
        <div className={stale && !mine ? 'graph-main stale' : 'graph-main'} aria-busy={stale}>
          <RouteGraph stretches={stretches} providers={providers} result={result?.title ?? 'Working it out'} note={result?.note} selected={selected} onSelect={select} onWire={more.data ? wire : undefined} />
          {more.data && !more.data.fixed && !simulated && <div className="flow-corner"><AddApi present={providers.map((p) => p.id)} kind={spec.providers[0].workload} needs={spec.fields.filter((f) => f.required).map((f) => f.id)} onAdd={(p) => { setExtras((old) => [...old, p]); select(firstStop(p.id)) }} /></div>}
        </div>
        <aside className="inspector" aria-label="Goal and details">
          {selected && <Picked id={selected} route={mine && tried ? { ...route, routes: mine, measured: tried.measured } : route} result={viewed || mine ? undefined : shown} metrics={more.data?.benchmark?.providers ?? run!.benchmark?.providers ?? []} providers={providers} spec={spec} onClose={() => select(undefined)}
            onWire={more.data ? wire : undefined}>
            {start && more.data && !more.data.fixed && <ApiEvidence key={start.id} provider={start} inputs={spec.inputs} usable={stat?.usable} running={more.running} ended={more.ended} runId={runId} estimate={guesses[start.id]} onEstimate={estimate(start.id)} onStarted={more.follow} simulated={simulated} />}
          </Picked>}
          {!selected && more.data && !mine && <p className="hint tip">Drag from a dot to another to try your own route. Nothing is called, and the recommendation stays as it is.</p>}
          {more.error && <Failure message={more.error} onRetry={more.reload} />}
          <Controls spec={spec} goal={goal} onChange={change} />
        </aside>
        <Strip result={shown} viewed={mine ? '' : route.id} onView={(choice) => { setMine(undefined); setOther(choice) }} />
      </div>
      <div className="document">
        <Block title={shown.status === 'route_found' ? 'The recommended route' : 'The closest route'}><Reasons result={shown} spec={spec} /></Block>
        <Block title="What more quality costs">
          <p>{num(shown.compared)} choices were compared on the same {num(shown.best.measured.usable.of)} inputs. Moving along the line, every step up in quality costs more.</p>
          <FrontierChart result={shown} spec={spec} />
          <Choices result={shown} spec={spec} />
        </Block>
        {shown.warnings.length > 0 && <Block title="Keep in mind"><Warnings list={shown.warnings} /></Block>}
      </div>
    </>
  )
}

/** A route wired by hand, set against the one that was recommended. */
function Mine({ tried, best, goal, tooMany, name, children }: { tried: Tried; best: Optimization; goal: Goal; tooMany: number; name: (id: string) => string; children: ReactNode }) {
  const { measured, misses, guessed } = tried, than = best.best.measured, points = (share(measured.usable) - share(than.usable)) * 100, cost = measured.costPer1k - than.costPer1k, sure = !guessed.length
  const against = `${Math.abs(points) < 0.05 ? 'As many usable' : `${Math.abs(points).toFixed(1)} points ${points > 0 ? 'more' : 'fewer'} usable`}, for ${Math.abs(cost) < 0.005 ? 'the same' : `${usd(Math.abs(cost))} ${cost > 0 ? 'more' : 'less'}`} per 1,000, than the ${best.status === 'route_found' ? 'recommended' : 'closest'} route.`
  return (
    <>
      <div aria-live="polite">
        <h2>Your route: {sure ? '' : 'about '}{pct(share(measured.usable), sure ? 1 : 0)} usable for {usd(measured.costPer1k)} per 1,000</h2>
        <p>{against} {misses.length ? misses.map((m) => MISS[m]({ measured } as Candidate, goal)).join(' ') : 'It meets your goal.'}{!sure && ` This counts on your estimate for ${guessed.map(name).join(' and ')}. Benchmark ${guessed.length === 1 ? 'it' : 'them'} to know, and to freeze this.`}{sure && tooMany > 0 && ` It uses ${tooMany} services. Reduce the number of services or change plans to keep it.`}</p>
      </div>
      {children}
    </>
  )
}

function Recommendation({ result, spec, onAdjust, children }: { result: Optimization; spec: Spec; onAdjust: (more: Partial<Goal>) => void; children: ReactNode }) {
  const { best, status, nearest } = result, found = status === 'route_found', what = `${pct(share(best.measured.usable))} usable for ${usd(best.measured.costPer1k)} per 1,000`
  return (
    <>
      <div aria-live="polite">
        <h2>{found ? what : status === 'no_route' ? 'No route meets this goal' : 'Too few inputs to recommend a route'}</h2>
        <p>{found ? `The best of ${num(result.compared)} choices for this goal, on the inputs it was chosen from.${spec.holdout ? ' Freeze it to test it on inputs it hasn’t seen.' : ''}` : `The closest gives ${what}. ${best.misses.map((m) => MISS[m](best, result.goal)).join(' ')}`}</p>
      </div>
      {children}
      {status === 'no_route' && nearest.map((n) => <button key={n.change} type="button" className="button" onClick={() => onAdjust(APPLY[n.change](n.value))}>{NEAREST[n.change](n.value)}</button>)}
    </>
  )
}
const MISS: Record<Limit, (c: Candidate, g: Goal) => string> = {
  capacity: () => 'Projected calls exceed a provider’s monthly capacity.',
  usable: (_, g) => `The target is ${pct(g.minUsable)}.`,
  cost: (_, g) => `The spending limit is ${usd(g.maxCostPer1k!)}.`,
  deadline: (c, g) => `Only ${pct(share(c.measured.onTime!))} are answered within ${ms(g.deadlineMs)}.`,
}
const NEAREST: Record<Limit, (n: number) => string> = {
  capacity: () => 'Review provider capacity',
  usable: (n) => `Lower the target to ${pct(Math.floor(n * 200) / 200)}`, cost: (n) => `Raise the spending limit to ${usd(n)}`, deadline: (n) => `Allow ${ms(n)}`,
}
const APPLY: Record<Limit, (n: number) => Partial<Goal>> = {
  capacity: () => ({}),
  usable: (n) => ({ minUsable: Math.floor(n * 200) / 200 }), cost: (n) => ({ maxCostPer1k: n }), deadline: (n) => ({ deadlineMs: n }),
}

/** A choice from the strip that isn't the recommended one. */
function Other({ choice, result, onUse, onBack }: { choice: Candidate; result: Optimization; onUse: () => void; onBack: () => void }) {
  // Only the target can be moved to reach it. The spending and time limits stay as they were set.
  const few = result.status === 'not_enough_data', reachable = !few && choice.misses.every((m) => m === 'usable')
  return (
    <>
      <div aria-live="polite">
        <h2>{pct(share(choice.measured.usable))} usable for {usd(choice.measured.costPer1k)} per 1,000</h2>
        <p>{choice.misses.length ? `This misses your goal. ${choice.misses.map((m) => MISS[m](choice, result.goal)).join(' ')}` : few ? 'Too few inputs were tested to recommend this, or any other route.' : 'This also meets your goal, but it isn’t the best route for it.'}</p>
      </div>
      {reachable && <button type="button" className="button" onClick={onUse}>Aim for {pct(targetOf(choice))} instead</button>}
      <button type="button" className="button" onClick={onBack}>{result.status === 'route_found' ? 'Back to the recommended route' : 'Back to the closest route'}</button>
    </>
  )
}

/** Every choice nothing else beats, from cheapest to best. */
function Strip({ result, viewed, onView }: { result: Optimization; viewed: string; onView: (id: string) => void }) {
  const list = useRef<HTMLOListElement>(null), { best } = result, few = result.status === 'not_enough_data'
  const choices = (result.frontier.some((c) => c.id === best.id) ? [...result.frontier] : [...result.frontier, best]).sort((a, b) => a.measured.costPer1k - b.measured.costPer1k)
  useEffect(() => {
    const el = list.current, on = el?.querySelector<HTMLElement>('[aria-pressed="true"]')?.parentElement
    if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.clientWidth) / 2
  }, [viewed])
  return (
    <ol className="event-strip" ref={list} aria-label="The best choices, from cheapest to most usable">
      {choices.map((c) => <li key={c.id}><button type="button" aria-pressed={c.id === viewed} onClick={() => onView(c.id)}><strong>{pct(share(c.measured.usable))}</strong> for {usd(c.measured.costPer1k)}<span>{c.id === best.id ? (result.status === 'route_found' ? 'Recommended' : 'Closest') : c.misses.length ? 'Misses your goal' : few ? 'Too few to be sure' : 'Meets your goal'}</span></button></li>)}
    </ol>
  )
}

type Routes = Record<string, Route>
type Rows = [name: string, value: ReactNode][]
/** What the picture's selected component stands for. `result` is missing while another choice is being looked at. */
function Picked({ id, route, result, metrics, providers, spec, onClose, onWire, children }: {
  id: string; route: Candidate; result?: Optimization; metrics: ProviderMetrics[]; providers: Provider[]; spec: Spec; onClose: () => void; onWire?: (change: Routes) => void; children?: ReactNode
}) {
  const { measured } = route
  const segment = spec.segments.find((s) => segmentStop(s.id) === id), detail = result?.segments.find((s) => s.segmentId === segment?.id)
  const slot = providers.findIndex((p) => firstStop(p.id) === id || secondStop(p.id) === id), provider = providers[slot] as Provider | undefined
  const first = !!provider && firstStop(provider.id) === id, on = spec.segments.filter((s) => provider && route.routes[s.id]?.[first ? 'first' : 'then'] === provider.id)
  const alone = metrics.find((p) => p.providerId === provider?.id)
  const passed = result?.segments.filter((s) => on.some((x) => x.id === s.segmentId)).reduce((n, s) => n + (s.fallback?.count ?? 0), 0)
  const now = segment && route.routes[segment.id]
  const rows: Rows = segment ? [['Inputs', `${num(segment.training)} to choose${segment.holdout ? `, ${num(segment.holdout)} set aside` : ''}`]]
    : provider ? [[first ? 'Called first for' : 'Called second for', on.map((s) => s.label).join(', ') || 'Nothing in this route']]
    : [['Usable', `${num(measured.usable.count)} of ${num(measured.usable.of)}`], ['Per 1,000', usd(measured.costPer1k)], ['Slow calls', ms(measured.p95Ms)], ['A month', `About ${usd(measured.monthlyCost)}, an estimate`]]
  if (detail) rows.push(['Usable', pct(share(detail.measured.usable))], ['Per 1,000', usd(detail.measured.costPer1k)], ['Slow calls', ms(detail.measured.p95Ms)])
  if (provider && !first && passed) rows.push(['Gets', plural(passed, 'input')])
  if (provider) rows.push(['Price', `${price(provider.pricePerCall)} per call`])
  if (alone) rows.push(['Usable alone', pct(share(alone.usable))], ['Slow calls', ms(alone.p95Ms)])
  return (
    <section className="picked" aria-live="polite">
      <div className="inspector-head">
        {segment ? <Layers aria-hidden /> : provider ? <Bullet slot={slot} /> : <Check aria-hidden />}
        <h2>{segment?.label ?? (provider ? `${provider.name}, ${first ? 'first call' : 'second call'}` : 'Result')}</h2>
        <button type="button" className="icon-button" aria-label="Close details" onClick={onClose}><X /></button>
      </div>
      {segment && now && onWire && (
        <div className="stack">
          <label className="form-field">First call<select value={now.first} onChange={(e) => onWire({ [segment.id]: { first: e.target.value, then: now.then === e.target.value ? null : now.then } })}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className="form-field">If that fails<select value={now.then ?? ''} onChange={(e) => onWire({ [segment.id]: { first: now.first, then: e.target.value || null } })}><option value="">Nobody</option>{providers.filter((p) => p.id !== now.first).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        </div>
      )}
      <dl className="props">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {detail && <p>{detail.reason}</p>}
      {children}
    </section>
  )
}

const asNumber = (text: string) => (text.trim() === '' ? null : Number(text))
function Controls({ spec, goal, onChange }: { spec: Spec; goal: Goal; onChange: (g: Goal) => void }) {
  const set = (more: Partial<Goal>) => onChange({ ...goal, ...more })
  const [cost, setCost] = useState(goal.maxCostPer1k?.toString() ?? ''), [time, setTime] = useState(goal.deadlineMs?.toString() ?? '')
  // Limits can also change from outside, when a suggestion is applied.
  useEffect(() => { if (asNumber(cost) !== goal.maxCostPer1k) setCost(goal.maxCostPer1k?.toString() ?? '') }, [goal.maxCostPer1k]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (asNumber(time) !== goal.deadlineMs) setTime(goal.deadlineMs?.toString() ?? '') }, [goal.deadlineMs]) // eslint-disable-line react-hooks/exhaustive-deps
  const limit = (text: string, keep: (n: number | null) => void, whole = false) => {
    const n = asNumber(text)
    if (n === null || (Number.isFinite(n) && n > 0)) keep(n === null ? null : whole ? Math.max(1, Math.round(n)) : n)
  }
  const changed = JSON.stringify(goal) !== JSON.stringify(spec.goal)
  return (
    <form className="controls" onSubmit={(e) => e.preventDefault()} aria-label="Goal">
      <label className="slider">
        <span>At least this many usable <output>{pct(goal.minUsable)}</output></span>
        <input type="range" min="50" max="100" step="0.5" value={goal.minUsable * 100} style={{ '--at': pct(Math.max(0, goal.minUsable - 0.5) * 2) } as CSSProperties} onChange={(e) => set({ minUsable: Number((Number(e.target.value) / 100).toFixed(4)) })} aria-valuetext={pct(goal.minUsable)} />
      </label>
      <fieldset>
        <legend>What matters most</legend>
        <label className="pick"><input type="radio" name="objective" checked={goal.objective === 'cost'} onChange={() => set({ objective: 'cost' })} />Spend the least</label>
        <label className="pick"><input type="radio" name="objective" checked={goal.objective === 'quality'} onChange={() => set({ objective: 'quality' })} />Get the most usable</label>
      </fieldset>
      <label>Most to spend per 1,000 inputs<span className="money"><input inputMode="decimal" placeholder="No limit" value={cost} onChange={(e) => { setCost(e.target.value); limit(e.target.value, (n) => set({ maxCostPer1k: n })) }} /></span></label>
      <label>Answer 95% within<span className="unit"><input inputMode="numeric" placeholder="No limit" value={time} onChange={(e) => { setTime(e.target.value); limit(e.target.value, (n) => set({ deadlineMs: n }), true) }} /><span>ms</span></span></label>
      <fieldset>
        <legend>Providers it may use</legend>
        {spec.providers.map((p, slot) => {
          const on = goal.allowed.includes(p.id)
          return <label key={p.id} className="pick"><input type="checkbox" checked={on} disabled={on && goal.allowed.length === 1} onChange={() => set({ allowed: spec.providers.map((x) => x.id).filter((x) => (x === p.id ? !on : goal.allowed.includes(x))) })} /><Bullet slot={slot} />{p.name}</label>
        })}
      </fieldset>
      <label className="pick"><input type="checkbox" checked={goal.maxCalls === 2} onChange={(e) => set({ maxCalls: e.target.checked ? 2 : 1 })} />Call a second provider when the first fails the checks</label>
      <button type="button" className="button small" disabled={!changed} onClick={() => onChange(spec.goal)}>Back to the original goal</button>
    </form>
  )
}

const uniformRoute = (c: Candidate) => Object.values(c.routes)[0]
const strongest = (list: Candidate[]) => list.filter((c) => !c.misses.length).sort((a, b) => a.measured.costPer1k - b.measured.costPer1k)[0] ?? [...list].sort((a, b) => b.measured.usable.count - a.measured.usable.count)[0]

/** One sentence that sets the route against a simpler option. */
export function compareSentence(best: Candidate, other: Candidate, what: string) {
  const cost = other.measured.costPer1k - best.measured.costPer1k, points = (share(best.measured.usable) - share(other.measured.usable)) * 100
  const money = Math.abs(cost) < 0.005 ? 'costs the same' : `costs ${usd(Math.abs(cost))} ${cost > 0 ? 'more' : 'less'} per 1,000`
  const quality = Math.abs(points) < 0.05 ? 'gives as many usable results' : `gives ${Math.abs(points).toFixed(1)} points ${points > 0 ? 'fewer' : 'more'} usable results`
  return `${what} ${money} and ${quality}${other.misses.length ? '. It misses your goal' : ''}.`
}

function Reasons({ result, spec }: { result: Optimization; spec: Spec }) {
  const { best, uniform } = result, slots = slotsOf(spec.providers)
  const single = strongest(uniform.filter((c) => !uniformRoute(c).then)), pairs = uniform.filter((c) => uniformRoute(c).then), pair = pairs.length ? strongest(pairs) : undefined
  return (
    <>
      <ul className="plans">
        {result.segments.map((s) => (
          <li key={s.segmentId}>
            <h3>{spec.segments.find((x) => x.id === s.segmentId)!.label}<span>{num(s.inputs)} inputs, {pct(share(s.measured.usable))} usable, {usd(s.measured.costPer1k)} per 1,000</span></h3>
            <RouteLine route={s.route} slots={slots} second={s.fallback ? share(s.fallback) : null} />
            <p>{s.reason}</p>
          </li>
        ))}
      </ul>
      {result.status === 'route_found' && (
        <ul className="plain">
          <li>{compareSentence(best, single, `${slots[uniformRoute(single).first].name} alone`)}</li>
          {pair && pair.id !== best.id && <li>{compareSentence(best, pair, `${routeText(uniformRoute(pair), slots)}, for everything,`)}</li>}
          <li>At {num(spec.monthlyInputs)} inputs a month this would cost about {usd(best.measured.monthlyCost)}, which is an estimate.</li>
        </ul>
      )}
    </>
  )
}

/** The chart's numbers as a table. */
function Choices({ result, spec }: { result: Optimization; spec: Spec }) {
  const slots = slotsOf(spec.providers), yes = result.status === 'not_enough_data' ? 'Too few to be sure' : 'Yes'
  return (
    <details className="fold">
      <summary>All {result.frontier.length} choices on the line, as a table</summary>
      <div className="scroll-x" tabIndex={0} role="group" aria-label="Choices on the line">
        <table className="database">
          <thead><tr>{spec.segments.map((s) => <th scope="col" key={s.id}>{s.label}</th>)}<th scope="col" className="n">Usable</th><th scope="col" className="n">Per 1,000</th><th scope="col" className="n">Slow calls</th><th scope="col">Meets the goal</th></tr></thead>
          <tbody>{result.frontier.map((c) => <tr key={c.id} className={c.id === result.best.id ? 'current' : undefined}>{spec.segments.map((s) => <td key={s.id}><RouteChip route={c.routes[s.id]} slots={slots} /></td>)}<td className="n">{pct(share(c.measured.usable))}</td><td className="n">{usd(c.measured.costPer1k)}</td><td className="n">{ms(c.measured.p95Ms)}</td><td>{c.misses.length ? 'No' : yes}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  )
}
