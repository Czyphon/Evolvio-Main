'use client'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import type { FieldRule, Spec } from '../backend/contract.ts'
import { and, goalText, ms, num, OUTCOME_TEXT, pct, plural, price, usd } from '../format.ts'
import { Block, Failure, ProviderName } from '../ui/bits.tsx'
import { useAction, useWorkspace, type Followed } from './hooks.ts'
import { Observation, type Provider } from '../backend/contract.ts'
import { MissingKeys } from './SourceGraph.tsx'
import { Attribution, studioCall } from './Studio.tsx'

export const compareText = (f: FieldRule) => (f.compare === 'any' ? 'Any value counts' : f.compare === 'exact' ? 'Same text, ignoring case and punctuation' : f.tolerance ? `Within ${pct(f.tolerance, 0)}` : 'Exactly the same number')

export function SetupStep({ evaluation, run, reload }: Followed) {
  const { connection } = useWorkspace()
  const { spec } = evaluation
  const columns = Object.keys(spec.preview[0]?.input ?? {}), known = spec.fields.filter((f) => spec.preview.some((c) => c.truth?.[f.id] !== undefined))
  const canRun = !run || run.status === 'stopped' || run.status === 'failed', ready = spec.providers.filter((p) => p.credential !== 'missing')
  return (
    <>
      {canRun && <Authorize evaluation={evaluation} run={run} reload={reload} />}
      {!run && connection.kind === 'studio' && ready.length > 0 && <Block title="Test an input">
        <p>Optional. Try the first input on one provider before you approve the whole run. It is charged on its own and stays out of the results.</p>
        <p className="hint">{Object.entries(spec.preview[0].input).map(([k, v]) => `${k}: ${v}`).join(', ')}</p>
        {ready.map(p => <Preview key={p.id} id={evaluation.id} provider={p} />)}
        {spec.preview[0].input.word && <Attribution word={spec.preview[0].input.word} />}
      </Block>}
      <Block title="What counts as usable">
        <p>{spec.acceptance === 'checks_and_truth' ? 'Every required field has a value, and each one matches the known answer.' : 'Every required field has a value. Whether the values are right is not checked.'} These rules were frozen with version {spec.version}, before any call was made.</p>
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Rules by field">
          <table className="database">
            <thead><tr><th scope="col">Field</th><th scope="col">Needed</th><th scope="col">Compared with the known answer</th>{spec.providers.map((p, slot) => <th scope="col" key={p.id}><ProviderName slot={slot} name={p.name} /></th>)}</tr></thead>
            <tbody>{spec.fields.map((f) => <tr key={f.id}><th scope="row">{f.label}</th><td>{f.required ? 'Required' : 'Optional'}</td><td>{compareText(f)}</td>{spec.providers.map((p) => <td key={p.id}>{p.mapping[f.id] ? <code>{p.mapping[f.id]}</code> : <span className="quiet">Not mapped</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Block>
      <Block title="Goal">
        <p>{goalText(spec.goal)}.</p>
        <p className="quiet">Monthly costs are estimated for {plural(spec.monthlyInputs, 'input')} a month, split across segments the way the sample is.</p>
      </Block>
      <Block title="Providers">
        <div className="scroll-x" tabIndex={0} role="group" aria-label="Providers">
          <table className="database">
            <thead><tr><th scope="col">Provider</th><th scope="col" className="n">Per call</th><th scope="col">Failed calls</th><th scope="col" className="n">Timeout</th><th scope="col">Key</th><th scope="col">API version</th></tr></thead>
            <tbody>{spec.providers.map((p, slot) => <tr key={p.id}><th scope="row"><ProviderName slot={slot} name={p.name} /><span className="address">{p.endpoint}</span></th><td className="n">{price(p.pricePerCall)}</td><td>{p.billsFailures ? 'Charged' : 'Free'}</td><td className="n">{ms(p.timeoutMs)}</td><td>{{ set: 'Set', missing: 'Missing', not_needed: 'Not needed' }[p.credential]}</td><td>{p.apiVersion || 'Not given'}</td></tr>)}</tbody>
          </table>
        </div>
      </Block>
      <Block title="Inputs">
        <InputCounts spec={spec} />
        <div className="scroll-x" tabIndex={0} role="group" aria-label="First inputs">
          <table className="database">
            <caption>The first {spec.preview.length} inputs</caption>
            <thead><tr>{columns.map((c) => <th scope="col" key={c}>{c}</th>)}<th scope="col">{spec.segmentBy ?? 'Segment'}</th>{known.map((f) => <th scope="col" key={f.id}>Known {f.label.toLowerCase()}</th>)}</tr></thead>
            <tbody>{spec.preview.map((c) => <tr key={c.id}>{columns.map((k) => <td key={k}>{c.input[k]}</td>)}<td>{c.segment}</td>{known.map((f) => <td key={f.id}>{c.truth?.[f.id] ?? <span className="quiet">Unknown</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Block>
    </>
  )
}

function Preview({ id, provider }: { id: string; provider: Provider }) {
  const [result, setResult] = useState<Observation>()
  const { busy, error, act } = useAction('Calling the selected provider')
  return <div className="button-row">
    <button className="button small" type="button" disabled={busy || !!result}
      onClick={() => act(async () => setResult(await studioCall(`evaluations/${id}/preview/${provider.id}`, Observation,
        { spendCap: provider.pricePerCall, callCap: 1 })))}>
      {busy ? 'Calling' : `Call ${provider.name} once for ${price(provider.pricePerCall)}`}
    </button>
    {result && <p>{OUTCOME_TEXT[result.outcome]} in {ms(result.latencyMs)}. {Object.entries(result.values).map(([key, value]) => `${key}: ${value ?? 'missing'}`).join(', ')}</p>}
    {error && <Failure message={error} />}
  </div>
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

/** A full benchmark has its own authorization, separate from the single-call preview. */
function Authorize({ evaluation: { id, spec }, run, reload }: Followed) {
  const { backend, changed, connection } = useWorkspace(), router = useRouter(), { busy, error, act } = useAction('Starting the benchmark')
  const live = connection.kind === 'studio', locked = spec.providers.filter((p) => p.credential === 'missing')
  const [cap, setCap] = useState(String(live ? spec.estimate.usd : Math.ceil(spec.estimate.usd)))
  const [calls, setCalls] = useState(String(spec.estimate.calls))
  const amount = Number(cap), valid = cap.trim() !== '' && Number.isFinite(amount) && (live ? amount >= 0 && Number.isInteger(+calls) && +calls > 0 && +calls <= spec.estimate.calls : amount > 0)
  const start = (e: FormEvent) => {
    e.preventDefault()
    if (valid) act(async () => { await backend.startRun(id, amount, live ? +calls : undefined); changed(); reload(); router.push(`/app/evaluations/${id}/benchmark`) })
  }
  if (locked.length) return (
    <section className="verdict inconclusive">
      <h2 className="head">{run ? 'It needs a key before it can run again' : 'Saved. It needs a key before it can run'}</h2>
      <p>{num(spec.inputs)} inputs, {spec.providers.length} providers, {num(spec.estimate.calls)} calls. At most {usd(spec.estimate.usd)} if every call is charged once. You approve that next.</p>
      <MissingKeys services={locked} onAdded={changed}>Enter the key you got from {and(locked.map((p) => p.name))}. Adding it calls nobody.</MissingKeys>
    </section>
  )
  return (
    <form className="verdict" onSubmit={start} noValidate>
      <div>
        <h2 className="head">{run ? 'Run it again' : 'Ready to run'}</h2>
        <p>{num(spec.inputs)} inputs, {spec.providers.length} providers, {num(spec.estimate.calls)} calls. At most {usd(spec.estimate.usd)} if every call is charged once.</p>
      </div>
      <div className="authorize">
        <div><label htmlFor="cap">Never spend more than</label>
        <span className="money"><input id="cap" inputMode="decimal" value={cap} aria-invalid={!valid} aria-describedby="cap-note" onChange={(e) => setCap(e.target.value)} /></span></div>
        {live && <div><label htmlFor="calls">Maximum calls</label><input id="calls" inputMode="numeric" value={calls} onChange={e => setCalls(e.target.value)} /></div>}
        <button className="button primary" disabled={busy || !valid}>{busy ? 'Starting' : live ? 'Approve and run' : 'Start paid calls'}</button>
        <p id="cap-note" className="hint">{!valid ? 'Check the spending and call limits.' : amount < spec.estimate.usd || +calls < spec.estimate.calls ? 'This will stop early. A route requires all calls.' : 'The run stops before a call would exceed your cap.'}
          {live && ' Prices use your settings. Confirm free allowances and account billing before approval.'}</p>
      </div>
      {error && <Failure message={error} />}
    </form>
  )
}
