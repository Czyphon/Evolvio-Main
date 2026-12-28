'use client'
import { Download, Workflow as Pipeline, X } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Outcome, type CaseRecord, type Evaluation, type Policy, type Run, type Spec } from '../backend/contract.ts'
import { downloadReport, downloadRoutePipeline, type As } from '../downloads.ts'
import { download, evidenceCsv, fileName, reportJson } from '../exports.ts'
import { ATTEMPT_TEXT, day, goalText, ms, num, OUTCOME_TEXT, pct, plural, price, share, signed, usd, VERDICT_TEXT } from '../format.ts'
import { Block, Failure, Loading, ProviderName, RateView } from '../ui/bits.tsx'
import { RouteLine } from '../ui/RouteLine.tsx'
import { routeText, slotsOf } from '../ui/slots.ts'
import { handoff } from '../handoff.ts'
import { CopyButton } from './AgentsScreen.tsx'
import { useAction, useLoad, useWorkspace, type Followed } from './hooks.ts'
import { NextStep, NotYet } from './next.tsx'
import { Attribution } from './Studio.tsx'

export function EvidenceStep({ evaluation, run, reload }: Followed) {
  const [version, setVersion] = useState<string>()
  const ready = run && (run.status === 'done' || run.status === 'stopped' || run.status === 'failed')
  if (!ready) return <NotYet title="No evidence yet" text="Every attempt is kept here once a run has finished." href={`/app/evaluations/${evaluation.id}/setup`} action="Review and run" />
  const chosen = evaluation.policies.find((p) => p.id === version) ?? evaluation.policies[0]
  return (
    <>
      {evaluation.policies.length > 1 && (
        <div className="chips" role="group" aria-label="Route version">
          {evaluation.policies.map((p) => <button key={p.id} type="button" aria-pressed={p.id === chosen.id} onClick={() => setVersion(p.id)}>Version {p.version} <span>{day(p.createdAt)}</span></button>)}
        </div>
      )}
      {chosen ? <Frozen key={chosen.id} id={chosen.id} status={chosen.status} evaluation={evaluation} run={run} reload={reload} />
        : <><NextStep text={run.status === 'done' ? 'No route has been frozen, so there is nothing to test or download yet.' : 'This run stopped early, so no route can be chosen from it.'} href={`/app/evaluations/${evaluation.id}/${run.status === 'done' ? 'route' : 'setup'}`} action={run.status === 'done' ? 'Choose a route' : 'Run it again'} /><Downloads evaluation={evaluation} run={run} policy={null} /></>}
      <TestCases evaluation={evaluation} run={run} tested={evaluation.policies.some((p) => p.status !== 'untested')} />
    </>
  )
}

function Frozen({ id, status, evaluation, run, reload }: { id: string; status: string; evaluation: Evaluation; run: Run; reload: () => void }) {
  const { backend, changed } = useWorkspace(), { busy, error, act } = useAction('Validating the frozen route')
  const { data: policy, error: loadError, retry } = useLoad(`policy/${id}/${status}`, (b, signal) => b.getPolicy(id, signal))
  if (!policy) return loadError ? <Failure message={loadError} onRetry={retry} /> : <Loading what="the route" />
  const { spec } = evaluation, slots = slotsOf(spec.providers), v = policy.validation
  const test = () => act(async () => { await backend.validatePolicy(id); changed(); reload(); retry() })
  return (
    <>
      <dl className="props">
        <div><dt>Version</dt><dd>{policy.version}, frozen {day(policy.createdAt)}</dd></div>
        <div><dt>Goal</dt><dd>{goalText(policy.goal)}</dd></div>
        <div><dt>Chosen from</dt><dd>{plural(policy.measured.usable.of, 'input')}</dd></div>
        <div><dt>Tested on</dt><dd>{v ? `${num(v.measured.usable.of)} others, ${day(v.at)}` : 'Nothing yet'}</dd></div>
      </dl>
      <section className={v ? `verdict ${v.verdict}` : 'verdict'} aria-live="polite">
        <div className="page-head">
          <h2 className="head">{v ? VERDICT_TEXT[v.verdict] : `Version ${policy.version} is frozen`}</h2>
          {!v && spec.holdout > 0 && <button type="button" className="button primary" disabled={busy} onClick={test}>{busy ? 'Testing' : `Test it on ${num(spec.holdout)} unseen inputs`}</button>}
        </div>
        {v ? v.reasons.map((r) => <p key={r}>{r}</p>)
          : <p>{spec.holdout ? 'It was chosen from inputs it has already seen. The test uses inputs that had no part in choosing it, and makes no new calls.' : 'No inputs were set aside in this evaluation, so the route can’t be tested on unseen ones. Treat it as an example, not a recommendation.'}</p>}
        {v && <p>{v.verdict === 'holds' ? 'This shows it worked on your sample. Nothing has been switched on, and it is up to you to deploy it.' : 'Don’t deploy this version. Test more inputs, or choose a safer route.'}</p>}
      </section>
      {error && <Failure message={error} />}
      <Block title="The route">
        <ul className="plans">
          {policy.segments.map((s) => {
            const unseen = v?.segments.find((x) => x.segmentId === s.segmentId)?.measured
            return (
              <li key={s.segmentId}>
                <h3>{spec.segments.find((x) => x.id === s.segmentId)!.label}<span>{pct(share(s.measured.usable))} usable when chosen{unseen && unseen.usable.of > 0 && `, ${pct(share(unseen.usable))} on unseen inputs`}</span></h3>
                <RouteLine route={s.route} slots={slots} second={s.fallback ? share(s.fallback) : null} />
              </li>
            )
          })}
        </ul>
      </Block>
      {v && <Unseen policy={policy} spec={spec} />}
      <Block title="What this rests on">
        <dl className="notes">
          <div><dt>Observed</dt><dd>{num(policy.measured.usable.of)} inputs chose the route{v ? `, and ${num(v.measured.usable.of)} others tested it on ${day(v.at)}` : ', and none have tested it yet'}.</dd></div>
          <div><dt>Estimated</dt><dd>About {usd((v ?? policy).measured.monthlyCost)} a month for {num(spec.monthlyInputs)} inputs, if they look like the sample and prices stay the same.</dd></div>
          <div><dt>In production</dt><dd>Nothing. Evolvio has not sent any live traffic through this route.</dd></div>
        </dl>
      </Block>
      <Block title="The policy">
        <p>The route as a file, for whoever builds it into your system. The brief adds the requests, the checks and what to do when one fails, in words a coding agent can follow.</p>
        <CopyButton text={handoff(evaluation, policy)} label="Copy a brief for your coding agent" />
        <p>The pipeline schematic goes further. It has every step, request, check and test, and what is still open. Upload it to Codex, Cursor or Claude Code.</p>
        <PipelineButtons evaluation={evaluation} run={run} policy={policy} />
        <details className="fold"><summary>Policy file</summary><pre tabIndex={0}>{JSON.stringify(policy.document, null, 2)}</pre></details>
        <Downloads evaluation={evaluation} run={run} policy={policy} />
      </Block>
    </>
  )
}

function Unseen({ policy, spec }: { policy: Policy; spec: Spec }) {
  const v = policy.validation!, slots = slotsOf(spec.providers)
  const range = (d: { low: number; high: number }, show: (n: number) => string) => `likely ${signed(d.low, show)} to ${signed(d.high, show)}`
  const points = (n: number) => `${(n * 100).toFixed(1)} points`, short = (n: number) => (n * 100).toFixed(1)
  return (
    <Block title="Against simpler choices">
      <p>All on the same {num(v.measured.usable.of)} unseen inputs. The differences show how this route compares, with the range they are likely to fall in.</p>
      <div className="scroll-x" tabIndex={0} role="group" aria-label="Comparison on unseen inputs">
        <table className="database">
          <thead><tr><td /><th scope="col">Usable</th><th scope="col">Per 1,000</th><th scope="col">Slow calls</th><th scope="col">This route’s cost</th><th scope="col">This route’s usable results</th></tr></thead>
          <tbody>
            <tr className={v.verdict === 'holds' ? 'current' : 'current off'}><th scope="row">This route<span>Version {policy.version}</span></th><td><RateView rate={v.measured.usable} /></td><td><strong>{usd(v.measured.costPer1k)}</strong></td><td>{ms(v.measured.p95Ms)}</td><td /><td /></tr>
            {v.comparisons.map((c) => (
              <tr key={c.kind}>
                <th scope="row">{routeText(c.route, slots)}<span>{c.kind === 'single' ? 'Best single provider' : 'Best fallback used everywhere'}{!c.metGoal && ', though it missed the goal'}</span></th>
                <td><RateView rate={c.measured.usable} /></td><td><strong>{usd(c.measured.costPer1k)}</strong></td><td>{ms(c.measured.p95Ms)}</td>
                <td><strong>{signed(c.costPer1k.value, usd)}</strong><span className="under nowrap">{range(c.costPer1k, usd)}</span></td>
                <td><strong>{signed(c.usable.value, points)}</strong><span className="under nowrap">{range(c.usable, short)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Block>
  )
}

/** The route as something to build from. `plain` leaves out the name of the format. */
export function PipelineButtons({ evaluation, run, policy, plain }: { evaluation: Evaluation; run: Run; policy: Policy; plain?: boolean }) {
  const { busy, error, act } = useAction('Preparing the schematic'), get = (as: As) => () => act(() => downloadRoutePipeline(as, evaluation, run, policy))
  return (
    <>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={get('pdf')}><Pipeline aria-hidden />Pipeline schematic (PDF)</button>
        <button type="button" className="button" disabled={busy} onClick={get('json')}><Pipeline aria-hidden />Pipeline schematic ({plain ? 'for coding agents' : 'JSON'})</button>
      </div>
      {error && <Failure message={error} />}
    </>
  )
}
/** The whole report as one document, with the newest route in it. */
export function ReportButton({ evaluation, run }: { evaluation: Evaluation; run: Run }) {
  const { backend } = useWorkspace(), { busy, error, act } = useAction('Preparing the report'), newest = evaluation.policies[0]
  return <button type="button" className="button plain" disabled={busy} title={error} onClick={() => act(async () => downloadReport(evaluation, run, newest ? await backend.getPolicy(newest.id) : null))}><Download aria-hidden />{error ? 'Try the report again' : 'Report (PDF)'}</button>
}

function Downloads({ evaluation, run, policy }: { evaluation: Evaluation; run: Run; policy: Policy | null }) {
  const { backend } = useWorkspace(), { busy, error, act } = useAction('Preparing the download')
  const { name } = evaluation.spec
  const json = (what: string, content: unknown) => download(fileName(name, what), `${JSON.stringify(content, null, 2)}\n`, 'application/json')
  return (
    <>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={() => act(() => downloadReport(evaluation, run, policy))}><Download aria-hidden />Report (PDF)</button>
        {policy && <button type="button" className="button" onClick={() => json(`policy-v${policy.version}.json`, policy.document)}><Download aria-hidden />Policy (JSON)</button>}
        <button type="button" className="button" onClick={() => json('report.json', reportJson(evaluation, run, policy))}><Download aria-hidden />Report (JSON)</button>
        {run.benchmark && <button type="button" className="button" onClick={() => json('checks.json', { scope: 'Matched training inputs', run: run.id, specVersion: evaluation.spec.version, providers: evaluation.spec.providers.map(p => ({ id: p.id, version: p.mappingVersion })), checks: run.benchmark!.checks })}><Download aria-hidden />Checks (JSON)</button>}
        <button type="button" className="button" disabled={busy} onClick={() => act(async () => json('evidence.json', { ...reportJson(evaluation, run, policy), ...await backend.getCases(run.id) }))}><Download aria-hidden />Evidence (JSON)</button>
        <button type="button" className="button" disabled={busy} onClick={() => act(async () => download(fileName(name, 'evidence.csv'), evidenceCsv(evaluation, (await backend.getCases(run.id)).cases), 'text/csv'))}><Download aria-hidden />Every attempt (CSV)</button>
      </div>
      {error && <Failure message={error} />}
    </>
  )
}

const PAGE = 25
function TestCases({ evaluation: { spec, id }, run, tested }: { evaluation: Evaluation; run: Run; tested: boolean }) {
  const asked = useSearchParams().get('input')
  const { data, error, retry } = useLoad(`cases/${run.id}/${tested}`, (b, signal) => b.getCases(run.id, signal))
  const [search, setSearch] = useState(asked ?? ''), [segment, setSegment] = useState(''), [outcome, setOutcome] = useState(''), [split, setSplit] = useState('')
  const [open, setOpen] = useState(asked ?? undefined), [page, setPage] = useState(0)
  const section = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (asked && data) section.current?.scrollIntoView({ block: 'start' }) }, [asked, data])
  useEffect(() => setPage(0), [search, segment, outcome, split])
  const matches = useMemo(() => data?.cases.filter((c) =>
    (!segment || c.segmentId === segment) && (!split || c.split === split) && (!outcome || c.observations.some((o) => o.outcome === outcome))
    && `${c.id} ${Object.values(c.input).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase())), [data, segment, split, outcome, search])
  const present = Outcome.options.filter((o) => data?.cases.some((c) => c.observations.some((x) => x.outcome === o)))
  const pages = Math.max(1, Math.ceil((matches?.length ?? 0) / PAGE))
  return (
    <Block title="Every input and what came back" ref={section}>
      {data && data.withheld > 0 && <p>{plural(data.withheld, 'set-aside input is', 'set-aside inputs are')} hidden until a frozen route has been tested on them, so they can’t influence the choice.</p>}
      {error && <Failure message={error} onRetry={retry} />}
      {!data && !error && <Loading what="inputs" />}
      {data && matches && (
        <>
          <div className="filters">
            <label>Find<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or domain" /></label>
            {spec.segments.length > 1 && <label>Segment<select value={segment} onChange={(e) => setSegment(e.target.value)}><option value="">All</option>{spec.segments.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
            <label>Any provider with<select value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">Any result</option>{present.map((o) => <option key={o} value={o}>{OUTCOME_TEXT[o]}</option>)}</select></label>
            {data.withheld === 0 && spec.holdout > 0 && <label>Used to<select value={split} onChange={(e) => setSplit(e.target.value)}><option value="">Either</option><option value="training">Choose the route</option><option value="holdout">Test the route</option></select></label>}
          </div>
          <p className="quiet" role="status">{plural(matches.length, 'input')}</p>
          {matches.length > 0 && (
            <div className="scroll-x" tabIndex={0} role="group" aria-label="Inputs">
              <table className="database cases">
                <thead><tr><th scope="col">Input</th><th scope="col">{spec.segmentBy ?? 'Segment'}</th>{spec.providers.map((p, slot) => <th scope="col" key={p.id}><ProviderName slot={slot} name={p.name} /></th>)}</tr></thead>
                <tbody>
                  {matches.slice(page * PAGE, (page + 1) * PAGE).map((c) => <CaseRow key={`${id}/${c.id}`} c={c} spec={spec} open={open === c.id} onToggle={() => setOpen(open === c.id ? undefined : c.id)} />)}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && <div className="pager"><button type="button" className="button small" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {num(pages)}</span><button type="button" className="button small" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button></div>}
        </>
      )}
    </Block>
  )
}

function CaseRow({ c, spec, open, onToggle }: { c: CaseRecord; spec: Spec; open: boolean; onToggle: () => void }) {
  const seen = (id: string) => c.observations.find((o) => o.providerId === id)
  return (
    <>
      <tr className={open ? 'open' : undefined}>
        <th scope="row"><button type="button" aria-expanded={open} onClick={onToggle}>{c.id}</button></th>
        <td>{spec.segments.find((s) => s.id === c.segmentId)!.label}</td>
        {spec.providers.map((p) => { const o = seen(p.id); return <td key={p.id} className={o?.outcome === 'usable' ? 'good' : undefined}>{o ? OUTCOME_TEXT[o.outcome] : 'Not called'}</td> })}
      </tr>
      {open && (
        <tr className="detail">
          <td colSpan={2 + spec.providers.length}>
            <div>
            <p>Sent {Object.entries(c.input).map(([k, v]) => `${k} “${v}”`).join(', ')}. Used to {c.split === 'training' ? 'choose' : 'test'} the route.</p>
            {c.input.word && <Attribution word={c.input.word} />}
            <table className="database">
              <thead><tr><th scope="col">Field</th><th scope="col">Known answer</th>{spec.providers.map((p, slot) => <th scope="col" key={p.id}><ProviderName slot={slot} name={p.name} /></th>)}</tr></thead>
              <tbody>
                {spec.fields.map((f) => (
                  <tr key={f.id}><th scope="row">{f.label}</th><td>{c.truth?.[f.id] ?? <span className="quiet">Unknown</span>}</td>
                    {spec.providers.map((p) => { const o = seen(p.id), value = o?.values[f.id]; return <td key={p.id}>{value === null || value === undefined ? <span className="quiet">Nothing</span> : <>{value}{o!.wrong.includes(f.id) && <strong className="wrong"><X aria-hidden />Wrong</strong>}</>}</td> })}
                  </tr>
                ))}
                <tr><th scope="row">Attempts</th><td />
                  {spec.providers.map((p) => <td key={p.id}>{seen(p.id)?.attempts.map((a) => <span className="under" key={a.at + a.result}>{ATTEMPT_TEXT[a.result]}{a.httpStatus !== null && ` (HTTP ${a.httpStatus})`}, {ms(a.latencyMs)}, {a.cost ? price(a.cost) : 'free'}</span>)}<span className="under">Mapping version {p.mappingVersion}{p.apiVersion && `, API ${p.apiVersion}`}</span></td>)}
                </tr>
              </tbody>
            </table>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
