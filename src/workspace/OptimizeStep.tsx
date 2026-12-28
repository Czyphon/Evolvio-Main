'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { Candidate, Goal, Limit, Optimization, Spec } from '../backend/contract.ts'
import { ms, num, pct, share, usd } from '../format.ts'
import { Bullet, Failure, Loading, Warnings } from '../ui/bits.tsx'
import { FrontierChart } from '../ui/charts.tsx'
import { RouteChip, RouteLine, routeText, slotsOf, type Slots } from '../ui/RouteLine.tsx'
import { useAction, useLoad, useWorkspace, type Followed } from './hooks.ts'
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
    return running ? <NotYet title="The run is still going" text="Routes are compared once every input has been tested." href={`/app/evaluations/${evaluation.id}/benchmark`} action="Watch the run" />
      : <NotYet title="No finished run yet" text="Routes are worked out from recorded answers, so every input has to be tested first." href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" />
  }
  return <Optimizer evaluation={evaluation} run={run} reload={reload} />
}

function Optimizer({ evaluation: { id, spec }, run, reload }: Followed) {
  const { backend, changed } = useWorkspace(), router = useRouter(), { busy: freezing, error: freezeError, act } = useAction()
  const [goal, setGoal] = useState<Goal>(spec.goal)
  const settled = useSettled(goal, 120)
  const runId = run!.id
  const { data, error, busy, retry } = useLoad(JSON.stringify(settled), (b, signal) => b.optimize(runId, { goal: settled, save: false }, signal))
  const [last, setLast] = useState<Optimization>()
  useEffect(() => { if (data) setLast(data) }, [data])
  const shown = data ?? last
  const stale = busy || goal !== settled
  const freeze = () => act(async () => {
    await backend.optimize(runId, { goal, save: true })
    changed()
    reload()
    router.push(`/app/evaluations/${id}/evidence`)
  })
  return (
    <div className="optimizer">
      <Controls spec={spec} goal={goal} onChange={setGoal} />
      <div className={stale && shown ? 'results stale' : 'results'} aria-busy={stale}>
        {error && <Failure message={error} onRetry={retry} />}
        {!shown && !error && <Loading what="routes" />}
        {shown && (
          <>
            <Recommendation result={shown} spec={spec} onAdjust={(more) => setGoal({ ...goal, ...more })}>
              {shown.status === 'route_found' && <button type="button" className="button ink" disabled={freezing || stale} onClick={freeze}>{freezing ? 'Freezing' : 'Freeze this route'}</button>}
            </Recommendation>
            {freezeError && <Failure message={freezeError} />}
            <Warnings list={shown.warnings} />
            <section className="part">
              <h2>What more quality costs</h2>
              <p>{num(shown.compared)} choices were compared on the same {num(shown.best.measured.usable.of)} inputs. Moving along the line, every step up in quality costs more.</p>
              <FrontierChart result={shown} spec={spec} />
              <Choices result={shown} spec={spec} />
            </section>
          </>
        )}
      </div>
    </div>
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
      <fieldset>
        <legend>What matters most</legend>
        <label className="pick"><input type="radio" name="objective" checked={goal.objective === 'cost'} onChange={() => set({ objective: 'cost' })} />Spend the least</label>
        <label className="pick"><input type="radio" name="objective" checked={goal.objective === 'quality'} onChange={() => set({ objective: 'quality' })} />Get the most usable</label>
      </fieldset>
      <label className="slider">
        <span>At least this many usable <output>{pct(goal.minUsable)}</output></span>
        <input type="range" min="50" max="100" step="0.5" value={goal.minUsable * 100} onChange={(e) => set({ minUsable: Number((Number(e.target.value) / 100).toFixed(4)) })} aria-valuetext={pct(goal.minUsable)} />
      </label>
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

function Recommendation({ result, spec, onAdjust, children }: { result: Optimization; spec: Spec; onAdjust: (more: Partial<Goal>) => void; children: React.ReactNode }) {
  const { best, status } = result, slots = slotsOf(spec.providers), found = status === 'route_found'
  const single = strongest(result.uniform.filter((c) => !uniformRoute(c).then)), pairs = result.uniform.filter((c) => uniformRoute(c).then)
  const pair = pairs.length ? strongest(pairs) : undefined
  return (
    <section className={found ? 'sign' : 'sign blank'} aria-live="polite">
      <div className="sign-head">
        <h2>{found ? `${pct(share(best.measured.usable))} usable for ${usd(best.measured.costPer1k)} per 1,000` : status === 'no_route' ? 'No route meets this goal' : 'Too few inputs to recommend a route'}</h2>
        {children}
      </div>
      {!found && <p>The closest gives {pct(share(best.measured.usable))} usable for {usd(best.measured.costPer1k)} per 1,000. {best.misses.map((m) => MISS[m](best, result.goal)).join(' ')}</p>}
      {status === 'no_route' && result.nearest.length > 0 && (
        <div className="nearest"><p>The smallest change that would work:</p>
          <div className="button-row">{result.nearest.map((n) => <button key={n.change} type="button" className="button" onClick={() => onAdjust(APPLY[n.change](n.value))}>{NEAREST[n.change](n.value)}</button>)}</div>
        </div>
      )}
      <ul className="plans">
        {result.segments.map((s) => (
          <li key={s.segmentId}>
            <h3>{spec.segments.find((x) => x.id === s.segmentId)!.label}<span>{num(s.inputs)} inputs, {pct(share(s.measured.usable))} usable, {usd(s.measured.costPer1k)} per 1,000</span></h3>
            <RouteLine route={s.route} slots={slots} second={s.fallback ? share(s.fallback) : null} />
            <p>{s.reason}</p>
          </li>
        ))}
      </ul>
      {found && (
        <div className="against">
          <p>{compareSentence(best, single, `${slots[uniformRoute(single).first].name} alone`)}</p>
          {pair && pair.id !== best.id && <p>{compareSentence(best, pair, `${routeText(uniformRoute(pair), slots)}, for everything,`)}</p>}
          <p>Observed on the inputs that chose the route. {spec.holdout ? 'Freeze it to test it on inputs it hasn’t seen.' : ''} At {num(spec.monthlyInputs)} inputs a month this would cost about {usd(best.measured.monthlyCost)}, which is an estimate.</p>
        </div>
      )}
    </section>
  )
}
const MISS: Record<Limit, (c: Candidate, g: Goal) => string> = {
  usable: (_, g) => `The target is ${pct(g.minUsable)}.`,
  cost: (_, g) => `The spending limit is ${usd(g.maxCostPer1k!)}.`,
  deadline: (c, g) => `Only ${pct(share(c.measured.onTime!))} are answered within ${ms(g.deadlineMs)}.`,
}
const NEAREST: Record<Limit, (n: number) => string> = {
  usable: (n) => `Lower the target to ${pct(Math.floor(n * 200) / 200)}`, cost: (n) => `Raise the spending limit to ${usd(n)}`, deadline: (n) => `Allow ${ms(n)}`,
}
const APPLY: Record<Limit, (n: number) => Partial<Goal>> = {
  usable: (n) => ({ minUsable: Math.floor(n * 200) / 200 }), cost: (n) => ({ maxCostPer1k: n }), deadline: (n) => ({ deadlineMs: n }),
}

/** The chart's numbers as a table. */
function Choices({ result, spec }: { result: Optimization; spec: Spec }) {
  const slots: Slots = slotsOf(spec.providers)
  const met = (c: Candidate) => !c.misses.length
  return (
    <details className="more">
      <summary>All {result.frontier.length} choices on the line, as a table</summary>
      <div className="scroll" tabIndex={0} role="group" aria-label="Choices on the line">
        <table className="table">
          <thead><tr>{spec.segments.map((s) => <th scope="col" key={s.id}>{s.label}</th>)}<th scope="col" className="n">Usable</th><th scope="col" className="n">Per 1,000</th><th scope="col" className="n">Slow calls</th><th scope="col">Meets the goal</th></tr></thead>
          <tbody>{result.frontier.map((c) => <tr key={c.id} className={c.id === result.best.id ? 'current' : undefined}>{spec.segments.map((s) => <td key={s.id}><RouteChip route={c.routes[s.id]} slots={slots} /></td>)}<td className="n">{pct(share(c.measured.usable))}</td><td className="n">{usd(c.measured.costPer1k)}</td><td className="n">{ms(c.measured.p95Ms)}</td><td>{met(c) ? 'Yes' : 'No'}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  )
}
