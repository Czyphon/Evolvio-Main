'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { isActive, Outcome, type Benchmark, type ProviderMetrics, type Run, type Spec } from '../backend/contract.ts'
import { ms, num, OUTCOME_TEXT, pct, plural, price, share, usd } from '../format.ts'
import { Block, Cells, Failure, Loading, ProviderName, RateView, Warnings } from '../ui/bits.tsx'
import { LatencyChart } from '../ui/charts.tsx'
import { MatchedField } from '../ui/MatchedField.tsx'
import { Progress } from '../ui/Progress.tsx'
import { useAction, useLoad, useWorkspace, type Followed } from './hooks.ts'
import { NextStep, NotYet } from './next.tsx'

export function BenchmarkStep({ evaluation, run, reload }: Followed) {
  const { spec } = evaluation
  if (!run) return <NotYet title="Not run yet" text="Every provider gets the same inputs, and every attempt is recorded, including the ones that fail." href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" />
  if (isActive(run.status)) return <Running run={run} spec={spec} reload={reload} />
  if (run.status === 'failed' || !run.benchmark) return <><Failure message={run.error ?? (run.stopReason === 'cancelled' ? 'Cancelled' : 'Stopped at the approved call or spending limit.')} /><NotYet title="Incomplete benchmark" text={`${run.progress.callsDone} calls recorded. See Evidence for attempts. A route requires a complete benchmark.`} href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" /></>
  return (
    <>
      {run.status === 'stopped' && (
        <div className="verdict missed">
          <h2 className="head">{run.stopReason === 'spend_cap' ? `Stopped at the ${usd(run.spendCap)} spend cap` : 'Cancelled before it finished'}</h2>
          <p>{num(run.progress.callsDone)} of {num(run.progress.callsTotal)} calls went out. What they showed is below, but choosing a route needs every input tested.</p>
          <Link className="button" href={`/app/evaluations/${evaluation.id}/setup`}>Run it again</Link>
        </div>
      )}
      <Results benchmark={run.benchmark} run={run} spec={spec} evaluationId={evaluation.id} />
    </>
  )
}
function Running({ run, spec, reload }: { run: Run; spec: Spec; reload: () => void }) {
  const { backend, changed } = useWorkspace(), { busy, error, act } = useAction('Cancelling the benchmark')
  const { progress } = run
  return (
    <div className="stack" role="group" aria-label="Progress">
      <h2>{run.status === 'queued' ? 'Waiting to start' : 'Calling every provider with the same inputs'}</h2>
      <p className="quiet">You can leave this page. The run keeps going.</p>
      <Progress label={`${num(progress.callsDone)} of ${num(progress.callsTotal)} calls complete`} done={progress.callsDone} total={progress.callsTotal} detail={progress.activity} />
      <dl className="plate">
        {progress.providers.map((p, slot) => (
          <div className="plate-row" key={p.providerId}>
            <dt><ProviderName slot={slot} name={spec.providers[slot].name} /></dt>
            <dd><Cells parts={[{ slot, share: p.done / Math.max(1, p.total) }]} /><span className="count"><strong>{num(p.done)}</strong> of {num(p.total)}, {num(p.usable)} usable</span></dd>
          </div>
        ))}
        <div className="plate-row">
          <dt>Spent</dt>
          <dd><Cells parts={[{ share: run.spendCap ? Math.min(1, progress.spend / run.spendCap) : 0 }]} /><span className="count"><strong>{usd(progress.spend)}</strong> of {usd(run.spendCap)} allowed</span></dd>
        </div>
      </dl>
      {error && <Failure message={error} />}
      <button type="button" className="button" disabled={busy} onClick={() => act(async () => { await backend.cancelRun(run.id); changed(); reload() })}>{busy ? 'Cancelling' : 'Cancel the run'}</button>
    </div>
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
      {run.status === 'done' && <NextStep text={`${name(best(b))} is the strongest alone, with ${pct(share(b.providers[slot(best(b))].usable))} usable. A combination may do better for less.`} href={`/app/evaluations/${evaluationId}/route`} action="Find the best route" />}
      <Block title="Side by side">
        <p>{num(b.inputs)} inputs, the same ones for every provider. {b.setAside > 0 && `Another ${num(b.setAside)} are set aside and left out here, so they stay a fair test later.`}</p>
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Providers side by side">
          <table className="database compare">
            <thead><tr><td />{heads}</tr></thead>
            <tbody>
              {ROWS.map(([label, note, cell]) => <tr key={label}><th scope="row">{label}<span>{note}</span></th>{b.providers.map((m, i) => <td key={m.providerId}>{cell(m, i)}</td>)}</tr>)}
              {spec.segments.length > 1 && spec.segments.map((s, i) => <tr key={s.id} className={i ? 'sub' : 'sub first'}><th scope="row">Usable in {s.label}</th>{b.providers.map((m) => <td key={m.providerId}><RateView rate={m.segments.find((x) => x.segmentId === s.id)!.usable} digits={0} /></td>)}</tr>)}
            </tbody>
          </table>
        </div>
      </Block>

      <Block title="Where each one falls short">
        <p>Every square is an input, in the same place for every provider. Where one has a gap and another doesn’t, a second call can help.</p>
        {error && <Failure message={error} onRetry={retry} />}
        {!data && !error && <Loading what="results by input" />}
        {training && <MatchedField cases={training} spec={spec} onOpen={(id) => router.push(`/app/evaluations/${evaluationId}/evidence?input=${encodeURIComponent(id)}`)} />}
      </Block>

      {b.recovery.length > 0 && (
        <Block title="When one fails, who picks it up">
          <p>Counted on the same inputs. Providers often miss the same companies, so this can’t be worked out from their separate scores.</p>
          <div className="scroll-x" tabIndex={0} role="group" aria-label="Recovery">
            <table className="database">
              <thead><tr><th scope="col">When this one fails the checks</th>{spec.providers.map((p, i) => <th scope="col" key={p.id}><ProviderName slot={i} name={p.name} /></th>)}</tr></thead>
              <tbody>{spec.providers.map((a, i) => <tr key={a.id}><th scope="row"><ProviderName slot={i} name={a.name} /></th>{spec.providers.map((p) => { const r = b.recovery.find((x) => x.first === a.id && x.then === p.id); return <td key={p.id}>{r ? <RateView rate={r.usable} digits={0} /> : <span className="quiet">Itself</span>}</td> })}</tr>)}</tbody>
            </table>
          </div>
        </Block>
      )}

      <Block title="How fast they answer">
        <LatencyChart metrics={b.providers} spec={spec} deadline={spec.goal.deadlineMs} />
      </Block>

      <Block title="What went wrong">
        <p>Nothing is dropped. These add up to all {num(b.inputs)} inputs for each provider.</p>
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Outcomes">
          <table className="database">
            <thead><tr><th scope="col">What came back</th>{heads}</tr></thead>
            <tbody>{outcomes.map((o) => <tr key={o}><th scope="row">{OUTCOME_TEXT[o]}</th>{b.providers.map((m, i) => { const n = m.outcomes[o] ?? 0; return <td key={m.providerId}><span className="tally"><b>{num(n)}</b>{o !== 'usable' && <i className={`line-${i}`} style={{ width: `${(n / most) * 7}rem` }} />}</span></td> })}</tr>)}</tbody>
          </table>
        </div>
      </Block>

      <Block title="Field by field">
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Quality by field">
          <table className="database">
            <thead><tr><th scope="col">Field</th>{heads}</tr></thead>
            <tbody>{spec.fields.map((f) => <tr key={f.id}><th scope="row">{f.label}<span>{f.required ? 'Required' : 'Optional'}</span></th>{b.providers.map((m) => { const x = m.fields.find((y) => y.fieldId === f.id)!; return <td key={m.providerId}><strong>{pct(share(x.filled), 0)} filled</strong><span className="under">{x.correct.of ? `${pct(share(x.correct))} of those correct` : 'Not checked'}</span></td> })}</tr>)}</tbody>
          </table>
        </div>
      </Block>

      <Block title="Response checks">
        <p>These cover the responses in this run only. They are not a certification of any provider.</p>
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Response checks">
          <table className="database">
            <thead><tr><th scope="col">Check</th>{heads}</tr></thead>
            <tbody>{b.checks.map((c) => <tr key={c.id}><th scope="row">{c.label}</th>{c.results.map((r) => <td key={r.providerId}>{!r.passed.of ? <span className="quiet">Not checked</span> : r.passed.count === r.passed.of ? <><strong>Passed</strong><span className="under">all {num(r.passed.of)}</span></> : <><strong>{num(r.passed.of - r.passed.count)} failed</strong><span className="under">of {num(r.passed.of)}</span></>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Block>
      <Block title="Keep in mind"><Warnings list={b.warnings} /></Block>
    </>
  )
}
const best = (b: Benchmark) => [...b.providers].sort((x, y) => share(y.usable) - share(x.usable))[0].providerId
