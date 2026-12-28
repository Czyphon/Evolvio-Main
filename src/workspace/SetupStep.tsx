'use client'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import type { FieldRule, Goal, Spec } from '../backend/contract.ts'
import { ms, num, pct, plural, price, usd } from '../format.ts'
import { Failure, ProviderName } from '../ui/bits.tsx'
import { useAction, useWorkspace, type Followed } from './hooks.ts'

export const compareText = (f: FieldRule) => (f.compare === 'any' ? 'Any value counts' : f.compare === 'exact' ? 'Same text, ignoring case and punctuation' : f.tolerance ? `Within ${pct(f.tolerance, 0)}` : 'Exactly the same number')
export const goalText = (g: Goal) => [
  g.objective === 'cost' ? `Spend the least with at least ${pct(g.minUsable)} usable` : `Get the most usable, and at least ${pct(g.minUsable)}`,
  g.maxCostPer1k !== null && `up to ${usd(g.maxCostPer1k)} per 1,000 inputs`,
  g.deadlineMs !== null && `95% of inputs answered within ${ms(g.deadlineMs)}`,
  g.maxCalls === 1 && 'one call per input',
].filter(Boolean).join(', ')

export function SetupStep({ evaluation, run, reload }: Followed) {
  const { spec } = evaluation
  const columns = Object.keys(spec.preview[0]?.input ?? {}), known = spec.fields.filter((f) => spec.preview.some((c) => c.truth?.[f.id] !== undefined))
  const canRun = !run || run.status === 'stopped' || run.status === 'failed'
  return (
    <>
      {canRun && <Authorize evaluation={evaluation} run={run} reload={reload} />}
      <section className="part">
        <h2>What counts as usable</h2>
        <p>{spec.acceptance === 'checks_and_truth' ? 'Every required field has a value, and each one matches the known answer.' : 'Every required field has a value. Whether the values are right is not checked.'} These rules were frozen with version {spec.version}, before any call was made.</p>
        <div className="scroll" tabIndex={0} role="group" aria-label="Rules by field">
          <table className="table">
            <thead><tr><th scope="col">Field</th><th scope="col">Needed</th><th scope="col">Compared with the known answer</th>{spec.providers.map((p, slot) => <th scope="col" key={p.id}><ProviderName slot={slot} name={p.name} /></th>)}</tr></thead>
            <tbody>{spec.fields.map((f) => <tr key={f.id}><th scope="row">{f.label}</th><td>{f.required ? 'Required' : 'Optional'}</td><td>{compareText(f)}</td>{spec.providers.map((p) => <td key={p.id}>{p.mapping[f.id] ? <code>{p.mapping[f.id]}</code> : <span className="soft">Not mapped</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="part">
        <h2>Goal</h2>
        <p>{goalText(spec.goal)}.</p>
        <p className="soft">Monthly costs are estimated for {plural(spec.monthlyInputs, 'input')} a month, split across segments the way the sample is.</p>
      </section>
      <section className="part">
        <h2>Providers</h2>
        <div className="scroll" tabIndex={0} role="group" aria-label="Providers">
          <table className="table">
            <thead><tr><th scope="col">Provider</th><th scope="col" className="n">Per call</th><th scope="col">Failed calls</th><th scope="col" className="n">Timeout</th><th scope="col">Key</th><th scope="col">API version</th></tr></thead>
            <tbody>{spec.providers.map((p, slot) => <tr key={p.id}><th scope="row"><ProviderName slot={slot} name={p.name} /><span className="address">{p.endpoint}</span></th><td className="n">{price(p.pricePerCall)}</td><td>{p.billsFailures ? 'Charged' : 'Free'}</td><td className="n">{ms(p.timeoutMs)}</td><td>{{ set: 'Set', missing: 'Missing', not_needed: 'Not needed' }[p.credential]}</td><td>{p.apiVersion || 'Not given'}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="part">
        <h2>Inputs</h2>
        <InputCounts spec={spec} />
        <div className="scroll" tabIndex={0} role="group" aria-label="First inputs">
          <table className="table">
            <caption>The first {spec.preview.length} inputs</caption>
            <thead><tr>{columns.map((c) => <th scope="col" key={c}>{c}</th>)}<th scope="col">{spec.segmentBy ?? 'Segment'}</th>{known.map((f) => <th scope="col" key={f.id}>Known {f.label.toLowerCase()}</th>)}</tr></thead>
            <tbody>{spec.preview.map((c) => <tr key={c.id}>{columns.map((k) => <td key={k}>{c.input[k]}</td>)}<td>{c.segment}</td>{known.map((f) => <td key={f.id}>{c.truth?.[f.id] ?? <span className="soft">Unknown</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function InputCounts({ spec }: { spec: Spec }) {
  return (
    <>
      <p>
        {num(spec.training)} inputs choose the route. {spec.holdout ? `${num(spec.holdout)} are set aside to test it, and stay hidden until then. ${spec.splitBy === 'time' ? 'The newest inputs were set aside.' : 'They were picked at random, the same share from every segment.'}` : 'None were set aside, so a route can’t be tested on unseen inputs.'}
        {spec.duplicatesRemoved > 0 && ` ${plural(spec.duplicatesRemoved, 'repeated input was', 'repeated inputs were')} removed.`}
      </p>
      <ul className="splits">
        {spec.segments.map((s) => (
          <li key={s.id}>
            <strong>{s.label}</strong><span className="split" aria-hidden="true"><i style={{ flexGrow: s.training }} />{s.holdout > 0 && <i className="aside" style={{ flexGrow: s.holdout }} />}<u style={{ flexGrow: Math.max(...spec.segments.map((x) => x.inputs)) - s.inputs }} /></span>
            <span>{num(s.training)} to choose{s.holdout > 0 && `, ${num(s.holdout)} set aside`}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The only place paid calls can start. Nothing runs before a cap has been agreed. */
function Authorize({ evaluation: { id, spec }, run, reload }: Followed) {
  const { backend, changed } = useWorkspace(), router = useRouter(), { busy, error, act } = useAction()
  const [cap, setCap] = useState(String(Math.ceil(spec.estimate.usd)))
  const amount = Number(cap), valid = cap.trim() !== '' && Number.isFinite(amount) && amount > 0
  const start = (e: FormEvent) => {
    e.preventDefault()
    if (valid) act(async () => { await backend.startRun(id, amount); changed(); reload(); router.push(`/app/evaluations/${id}/benchmark`) })
  }
  return (
    <form className="sign-panel" onSubmit={start} noValidate>
      <div>
        <h2>{run ? 'Run it again' : 'Ready to run'}</h2>
        <p>{num(spec.inputs)} inputs, {spec.providers.length} providers, {num(spec.estimate.calls)} calls. At most {usd(spec.estimate.usd)} if every call is charged once.</p>
      </div>
      <div className="authorize">
        <label htmlFor="cap">Never spend more than</label>
        <span className="money"><input id="cap" inputMode="decimal" value={cap} aria-invalid={!valid} aria-describedby="cap-note" onChange={(e) => setCap(e.target.value)} /></span>
        <button className="button ink" disabled={busy || !valid}>{busy ? 'Starting' : 'Start paid calls'}</button>
        <p id="cap-note">{!valid ? 'Enter an amount above zero.' : amount < spec.estimate.usd ? 'This may stop the run before every input is tested, and then there is no route.' : 'The run stops by itself before a call that would go over.'}</p>
      </div>
      {error && <Failure message={error} />}
    </form>
  )
}
