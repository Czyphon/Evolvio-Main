'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { isActive, Outcome, type Benchmark, type ProviderMetrics, type Run, type Spec } from '../backend/contract.ts'
import { ms, num, OUTCOME_TEXT, pct, plural, price, share, usd } from '../format.ts'
import { Failure, Loading, ProviderName, RateView, Warnings } from '../ui/bits.tsx'
import { LatencyChart } from '../ui/charts.tsx'
import { MatchedField } from '../ui/MatchedField.tsx'
import { useAction, useLoad, useWorkspace, type Followed } from './hooks.ts'
import { NextStop, NotYet } from './next.tsx'

export function BenchmarkStep({ evaluation, run, reload }: Followed) {
  const { spec } = evaluation
  if (!run) return <NotYet title="Not run yet" text="Every provider gets the same inputs, and every attempt is recorded, including the ones that fail." href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" />
  if (isActive(run.status)) return <Running run={run} spec={spec} reload={reload} />
  if (run.status === 'failed' || !run.benchmark) return <><Failure message={run.error ?? 'The run ended without any results.'} /><NotYet title="No results" text="Nothing was measured. You can start the run again." href={`/app/evaluations/${evaluation.id}/setup`} action="Run it again" /></>
  return (
    <>
      {run.status === 'stopped' && (
        <div className="notice">
          <h2>{run.stopReason === 'spend_cap' ? `Stopped at the ${usd(run.spendCap)} spend cap` : 'Cancelled before it finished'}</h2>
          <p>{num(run.progress.callsDone)} of {num(run.progress.callsTotal)} calls went out. What they showed is below, but choosing a route needs every input tested.</p>
          <Link className="button" href={`/app/evaluations/${evaluation.id}/setup`}>Run it again</Link>
        </div>
      )}
      <Results benchmark={run.benchmark} run={run} spec={spec} evaluationId={evaluation.id} />
    </>
  )
}
function Running({ run, spec, reload }: { run: Run; spec: Spec; reload: () => void }) {
  const { backend, changed } = useWorkspace(), { busy, error, act } = useAction()
  const { progress } = run
  return (
    <section className="part" aria-label="Progress">
      <h2>{run.status === 'queued' ? 'Waiting to start' : 'Calling every provider with the same inputs'}</h2>
      <p>You can leave this page. The run keeps going.</p>
      <p className="sr-only" role="status">{pct(progress.callsDone / Math.max(1, progress.callsTotal), 0)} finished</p>
      <ul className="trains">
        {progress.providers.map((p, slot) => (
          <li key={p.providerId}>
            <ProviderName slot={slot} name={spec.providers[slot].name} />
            <span className="rail" aria-hidden="true"><i className={`line-${slot}`} style={{ width: pct(p.done / Math.max(1, p.total)) }} /></span>
            <span className="n">{num(p.done)} of {num(p.total)}</span><span className="soft">{num(p.usable)} usable</span>
          </li>
        ))}
        <li className="spend">
          <strong>Spent</strong>
          <span className="rail" aria-hidden="true"><i style={{ width: pct(Math.min(1, progress.spend / run.spendCap)) }} /></span>
          <span className="n">{usd(progress.spend)}</span><span className="soft">of {usd(run.spendCap)} allowed</span>
        </li>
      </ul>
      {error && <Failure message={error} />}
      <button type="button" className="button" disabled={busy} onClick={() => act(async () => { await backend.cancelRun(run.id); changed(); reload() })}>{busy ? 'Cancelling' : 'Cancel the run'}</button>
    </section>
  )
}

type Row = [label: string, note: string, cell: (m: ProviderMetrics, slot: number) => ReactNode]
const ROWS: Row[] = [
  ['Usable results', 'Passes every rule you set', (m, slot) => <RateView rate={m.usable} slot={slot} />],
  ['Complete answers', 'Every required field has a value, right or wrong', (m) => <RateView rate={m.coverage} />],
  ['Correct values', 'Out of values that could be checked', (m) => <RateView rate={m.accuracy} />],
  ['Cost per usable result', 'Total spend, including failures, divided by usable results', (m) => <strong>{m.costPerUsable === null ? 'None usable' : price(m.costPerUsable)}</strong>],
  ['Typical time', 'Half of the calls are faster', (m) => <strong>{ms(m.p50Ms)}</strong>],
  ['Slow calls', '95% of the calls are faster', (m) => <strong>{ms(m.p95Ms)}</strong>],
  ['Calls and retries', 'A rate limit is retried once', (m) => <>{num(m.calls)} calls, {plural(m.retries, 'retry', 'retries')}</>],
  ['Spent', 'On the inputs shown here', (m) => <>{usd(m.spend)}</>],
]

function Results({ benchmark: b, run, spec, evaluationId }: { benchmark: Benchmark; run: Run; spec: Spec; evaluationId: string }) {
  const router = useRouter()
  const { data, error, retry } = useLoad(`cases/${run.id}`, (backend, signal) => backend.getCases(run.id, signal))
  const heads = spec.providers.map((p, slot) => <th scope="col" key={p.id}><ProviderName slot={slot} name={p.name} /></th>)
  const outcomes = Outcome.options.filter((o) => b.providers.some((p) => p.outcomes[o]))
  const most = Math.max(...b.providers.flatMap((p) => outcomes.filter((o) => o !== 'usable').map((o) => p.outcomes[o] ?? 0)), 1)
  const name = (id: string) => spec.providers.find((p) => p.id === id)!.name
  const slot = (id: string) => spec.providers.findIndex((p) => p.id === id)
  const training = data?.cases.filter((c) => c.split === 'training')
  return (
    <>
      <section className="part">
        <h2>Side by side</h2>
        <p>{num(b.inputs)} inputs, the same ones for every provider. {b.setAside > 0 && `Another ${num(b.setAside)} are set aside and left out here, so they stay a fair test later.`}</p>
        <div className="scroll" tabIndex={0} role="group" aria-label="Providers side by side">
          <table className="table compare">
            <thead><tr><td />{heads}</tr></thead>
            <tbody>
              {ROWS.map(([label, note, cell]) => <tr key={label}><th scope="row">{label}<span>{note}</span></th>{b.providers.map((m, i) => <td key={m.providerId}>{cell(m, i)}</td>)}</tr>)}
              {spec.segments.length > 1 && spec.segments.map((s, i) => <tr key={s.id} className={i ? 'sub' : 'sub first'}><th scope="row">Usable in {s.label}</th>{b.providers.map((m) => <td key={m.providerId}><RateView rate={m.segments.find((x) => x.segmentId === s.id)!.usable} digits={0} /></td>)}</tr>)}
            </tbody>
          </table>
        </div>
      </section>

      <section className="part">
        <h2>Where each one falls short</h2>
        <p>Every dot is an input, in the same place for every provider. Where one has a gap and another doesn’t, a second call can help.</p>
        {error && <Failure message={error} onRetry={retry} />}
        {!data && !error && <Loading what="results by input" />}
        {training && <MatchedField cases={training} spec={spec} onOpen={(id) => router.push(`/app/evaluations/${evaluationId}/evidence?input=${encodeURIComponent(id)}`)} />}
      </section>

      {b.recovery.length > 0 && (
        <section className="part">
          <h2>When one fails, who picks it up</h2>
          <p>Counted on the same inputs. Providers often miss the same companies, so this can’t be worked out from their separate scores.</p>
          <div className="scroll" tabIndex={0} role="group" aria-label="Recovery">
            <table className="table">
              <thead><tr><th scope="col">When this one fails the checks</th>{spec.providers.map((p, i) => <th scope="col" key={p.id}><ProviderName slot={i} name={p.name} /></th>)}</tr></thead>
              <tbody>{spec.providers.map((a, i) => <tr key={a.id}><th scope="row"><ProviderName slot={i} name={a.name} /></th>{spec.providers.map((p) => { const r = b.recovery.find((x) => x.first === a.id && x.then === p.id); return <td key={p.id}>{r ? <RateView rate={r.usable} digits={0} /> : <span className="soft">Itself</span>}</td> })}</tr>)}</tbody>
            </table>
          </div>
        </section>
      )}

      <section className="part">
        <h2>How fast they answer</h2>
        <LatencyChart metrics={b.providers} spec={spec} deadline={spec.goal.deadlineMs} />
      </section>

      <section className="part">
        <h2>What went wrong</h2>
        <p>Nothing is dropped. These add up to all {num(b.inputs)} inputs for each provider.</p>
        <div className="scroll" tabIndex={0} role="group" aria-label="Outcomes">
          <table className="table outcomes">
            <thead><tr><th scope="col">What came back</th>{heads}</tr></thead>
            <tbody>{outcomes.map((o) => <tr key={o}><th scope="row">{OUTCOME_TEXT[o]}</th>{b.providers.map((m, i) => { const n = m.outcomes[o] ?? 0; return <td key={m.providerId}><span className="tally"><b>{num(n)}</b>{o !== 'usable' && <i className={`line-${i}`} style={{ width: `${(n / most) * 7}rem` }} />}</span></td> })}</tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="part">
        <h2>Field by field</h2>
        <div className="scroll" tabIndex={0} role="group" aria-label="Quality by field">
          <table className="table fields">
            <thead><tr><th scope="col">Field</th>{heads}</tr></thead>
            <tbody>{spec.fields.map((f) => <tr key={f.id}><th scope="row">{f.label}<span>{f.required ? 'Required' : 'Optional'}</span></th>{b.providers.map((m) => { const x = m.fields.find((y) => y.fieldId === f.id)!; return <td key={m.providerId}><strong>{pct(share(x.filled), 0)} filled</strong><span className="block">{x.correct.of ? `${pct(share(x.correct))} of those correct` : 'Not checked'}</span></td> })}</tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="part">
        <h2>Response checks</h2>
        <p>These cover the responses in this run only. They are not a certification of any provider.</p>
        <div className="scroll" tabIndex={0} role="group" aria-label="Response checks">
          <table className="table">
            <thead><tr><th scope="col">Check</th>{heads}</tr></thead>
            <tbody>{b.checks.map((c) => <tr key={c.id}><th scope="row">{c.label}</th>{c.results.map((r) => <td key={r.providerId}>{!r.passed.of ? <span className="soft">Not checked</span> : r.passed.count === r.passed.of ? <><strong>Passed</strong><span className="block">all {num(r.passed.of)}</span></> : <><strong>{num(r.passed.of - r.passed.count)} failed</strong><span className="block">of {num(r.passed.of)}</span></>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="part"><h2>Keep in mind</h2><Warnings list={b.warnings} /></section>
      {run.status === 'done' && <NextStop text={`${name(best(b))} is the strongest alone, with ${pct(share(b.providers[slot(best(b))].usable))} usable. A combination may do better for less.`} href={`/app/evaluations/${evaluationId}/route`} action="Find the best route" />}
    </>
  )
}
const best = (b: Benchmark) => [...b.providers].sort((x, y) => share(y.usable) - share(x.usable))[0].providerId
