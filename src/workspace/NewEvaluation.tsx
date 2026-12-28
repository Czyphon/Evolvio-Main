'use client'
import Link from 'next/link'
import { useActivity } from '../ui/Progress.tsx'
import { requestPreview, studioCall, useStudio, type Workload, type LiveStudy } from './Studio.tsx'
import { Check, FileUp, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FieldRule, NewEvaluation as Request, Provider } from '../backend/contract.ts'
import { STANDARD_FIELDS } from '../fields.ts'
import { num, pct, plural, price, usd } from '../format.ts'
import { FileError, guessColumns, lookupsIn, MAX_BYTES, readTable, toCases, type Columns, type Table } from '../inputs.ts'
import { Bullet, Failure, Loading, ProviderName } from '../ui/bits.tsx'
import { useSubject } from './AgentDock.tsx'
import { Plan } from './agent.ts'
import { Bar } from './Bar.tsx'
import { useAction, useLoad, useProject, useWorkspace } from './hooks.ts'
import { ProviderForm } from './ProviderForm.tsx'
import { SourceGraph } from './SourceGraph.tsx'

type Rule = FieldRule & { used: boolean }

export function NewEvaluation() {
  return useWorkspace().connection.kind === 'studio' ? <StudioEvaluation /> : <Builder />
}

function StudioEvaluation() {
  const { data, error, retry } = useStudio()
  const [group, setGroup] = useState('')
  if (error) return <Failure message={error} onRetry={retry} />
  if (!data) return <Loading what="workloads" />
  const query = new URLSearchParams(location.search)
  const workload = data.workloads.find(w => w.id === (group || query.get('workload'))) ?? data.workloads[0]
  return <Builder key={workload.id} data={data} workload={workload} onGroup={setGroup} onKeySaved={retry} params={group ? undefined : query} />
}

function Builder({ data, workload, onGroup, onKeySaved, params }: { data?: LiveStudy; workload?: Workload; onGroup?: (value: string) => void; onKeySaved?: () => void; params?: URLSearchParams }) {
  const standard = workload?.fields ?? STANDARD_FIELDS, sampling = useAction('Preparing sample inputs')
  // Ones that still need a key can be part of it. They only have to be ready before the run.
  const compatible = data?.providers.filter(p => p.workload === workload?.id) ?? [], keyed = compatible.filter(p => p.credential !== 'missing')
  const requested = params?.get('providers')?.split(',') ?? []
  const demo = workload && { name: 'Example inputs', table: { columns: workload.lookups, rows: workload.examples } }
  const initial = Number(params?.get('target'))
  const { backend, changes, changed, info } = useWorkspace(), project = useProject(), router = useRouter(), { busy, error, act } = useAction('Saving the evaluation')
  const { data: providers, error: loadError, retry } = useLoad(`providers/${changes}`, (b, signal) => b.listProviders(signal))
  const [name, setName] = useState(workload?.name ?? ''), [useCase, setUseCase] = useState(''), [monthly, setMonthly] = useState(params?.get('monthly') || '10000')
  const [chosen, setChosen] = useState<string[]>((requested.length ? compatible.filter(p => requested.includes(p.id)) : keyed.length > 1 ? keyed.slice(0, 3) : compatible.slice(0, 2)).slice(0, info.limits.providers).map(p => p.id))
  const [file, setFile] = useState<{ name: string; table: Table } | undefined>(demo), [columns, setColumns] = useState<Columns>()
  const [aside, setAside] = useState(workload ? 0 : 0.3), [splitBy, setSplitBy] = useState<Request['splitBy']>('entity'), [allowed, setAllowed] = useState(false)
  const [rules, setRules] = useState<Rule[]>(() => standard.map((f) => ({ ...f, used: true }))), [verify, setVerify] = useState(true)
  const [target, setTarget] = useState(initial >= 50 && initial <= 100 ? initial / 100 : 0.9), [objective, setObjective] = useState<'cost' | 'quality'>(params?.get('objective') === 'quality' ? 'quality' : 'cost'), [cost, setCost] = useState(''), [deadline, setDeadline] = useState('')
  const [asked, setAsked] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  // Listed in the same order everywhere, so a provider keeps its letter and color.
  const picked = (data?.providers ?? providers)?.filter((p) => chosen.includes(p.id)) ?? [], lookups = workload?.lookups ?? [...new Set(picked.flatMap((p) => lookupsIn(p.endpoint)))]
  const lookupKey = lookups.join()
  /** Enough ordinary public inputs to settle the question, chosen by the planner. */
  const fullSample = () => sampling.act(async () => {
    const plan = await studioCall('plans', Plan, { workload: workload!.id, providers: chosen.length >= 2 ? chosen : [], qualityPercent: Math.round(target * 100), monthlyInputs: Math.max(1, Math.round(Number(monthly)) || 1) })
    setColumns(undefined)
    setAllowed(false)
    setAside(Math.round((plan.setAside / plan.inputs) * 20) / 20)
    setFile({ name: `${num(plan.inputs)} public ${plan.unit}`, table: { columns: workload!.lookups, rows: plan.request.cases.map((c) => c.input) } })
  })
  useEffect(() => { if (params?.get('sample') === 'full') fullSample() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!file) return
    const guess = guessColumns(file.table.columns, lookups, standard)
    setColumns((old) => ({ ...guess, ...old, lookup: Object.fromEntries(lookups.map((l) => [l, old?.lookup[l] || guess.lookup[l]])) }))
  }, [file, lookupKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const known = useMemo(() => (columns ? standard.filter((f) => columns.truth[f.id]) : []), [columns])
  const fields = rules.filter((r) => r.used).map(({ used: _used, ...f }) => f), required = fields.filter((f) => f.required)
  const checks = verify && known.length > 0
  const parsed = useMemo(() => (file && columns ? toCases(file.table, columns, standard) : undefined), [file, columns])
  const segments = useMemo(() => { const m = new Map<string, number>(); for (const c of parsed?.cases ?? []) m.set(c.segment, (m.get(c.segment) ?? 0) + 1); return [...m].sort() }, [parsed])
  const total = parsed?.cases.length ?? 0, most = picked.reduce((sum, p) => sum + p.pricePerCall, 0) * total
  const smallest = Math.min(...segments.map(([, n]) => Math.round(n * (1 - aside))))

  useSubject(workload ? {
    key: 'benchmark-' + workload.id, about: workload.name,
    ideas: ['Which providers are ready?', 'Select two ready providers', 'Estimate the cost of this benchmark'],
    sourceGraph: { workload: workload.id, providers: chosen, inputs: total },
    onApply: ({ selection }) => {
      if (!selection || selection.workload !== workload.id || selection.providers.length > info.limits.providers ||
        selection.providers.some(id => !compatible.some(p => p.id === id))) return false
      setChosen(selection.providers)
      setAllowed(false)
      return true
    },
  } : undefined)

  const optional = (text: string) => text.trim() === '' || Number(text) > 0
  const problems: string[][] = [
    [!name.trim() && 'Give the evaluation a name.', !(Number(monthly) >= 1 && Number.isInteger(Number(monthly))) && 'Enter how many inputs you process in a month, as a whole number.'],
    [picked.length < 2 && 'Choose at least two providers.', picked.length > info.limits.providers && `Choose up to ${info.limits.providers} providers.`],
    [
      !file && 'Choose a file of inputs.',
      ...(columns && file ? lookups.filter((l) => !columns.lookup[l]).map((l) => `Say which column holds the ${l}.`) : []),
      total > info.limits.inputs && `This version tests up to ${num(info.limits.inputs)} inputs at a time. This file has ${num(total)}.`,
      segments.length > info.limits.segments && `Use up to ${info.limits.segments} segments. “${columns!.segment}” has ${num(segments.length)} different values.`,
      splitBy === 'time' && !!file && !columns?.date && 'Say which column holds the date, or set inputs aside at random.',
      !!file && !allowed && 'Confirm that you may send these inputs to the providers.',
    ],
    [
      !required.length && 'Mark at least one field as required. Otherwise every answer would count.',
      ...picked.flatMap((p) => required.filter((f) => !p.mapping[f.id]).map((f) => `${p.name} isn’t set up to read ${f.label.toLowerCase()}, which is required.`)),
      ...(checks ? required.filter((f) => !columns?.truth[f.id]).map((f) => `There is no known answer for ${f.label.toLowerCase()}. Choose its column in the inputs, or make it optional.`) : []),
    ],
    [!optional(cost) && 'Enter a cost limit above zero, or leave it empty.', !optional(deadline) && 'Enter a time limit above zero, or leave it empty.'],
  ].map((list) => list.filter((x): x is string => !!x))
  const ready = problems.every((p) => !p.length)
  /** Ticked from the top, so the first gap is easy to see. */
  const reached = (n: number) => problems.slice(0, n + 1).every((p) => !p.length)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setAsked(true)
    if (!ready || !parsed) {
      const first = form.current?.querySelectorAll<HTMLElement>('section')[problems.findIndex((p) => p.length)]
      first?.scrollIntoView({ block: 'start' })
      first?.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true })
      return
    }
    act(async () => {
      const made = await backend.createEvaluation(project, {
        name: name.trim(), useCase: useCase.trim(), monthlyInputs: Number(monthly), providerIds: picked.map((p) => p.id), fields, acceptance: checks ? 'checks_and_truth' : 'checks',
        segmentBy: columns!.segment || null, holdoutShare: aside, splitBy, cases: parsed.cases,
        goal: { objective, minUsable: target, maxCostPer1k: cost.trim() ? Number(cost) : null, deadlineMs: deadline.trim() ? Math.round(Number(deadline)) : null, allowed: picked.map((p) => p.id), maxCalls: 2 },
      })
      changed()
      router.push(`/app/evaluations/${made.id}/setup`)
    })
  }
  const part = (n: number, title: string, body: ReactNode) => (
    <section aria-labelledby={`part-${n}`} id={`section-${n}`}>
      <h2 className="head" id={`part-${n}`}>{title}{reached(n) && <span className="ticked"><Check aria-hidden />Done</span>}</h2>
      {body}
      {asked && problems[n].length > 0 && <ul className="problem">{problems[n].map((p) => <li key={p}>{p}</li>)}</ul>}
    </section>
  )

  return (
    <>
    <Bar title="New evaluation" before={<Link href="/app">Evaluations</Link>} />
    <div className="page">
      {data && workload && <div className="stack">
        <label className="form-field" style={{ maxWidth: '22rem' }}>Kind of data<select value={workload.id} onChange={e => onGroup?.(e.target.value)}>{data.workloads.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <SourceGraph providers={data.providers} workload={workload} picked={picked} onPick={ids => { setChosen(ids); setAllowed(false) }} onKeySaved={onKeySaved!}
          total={total} cost={most} max={info.limits.providers} />
        <p className="hint">{workload.warning} <Link href="/app/providers">Change keys and prices</Link></p>
      </div>}
      <form className="form-layout" ref={form} onSubmit={submit} noValidate>
      <div className="form">
        {part(0, 'The job', (
          <div className="form-grid">
            <div className="form-field"><label htmlFor="name">Name</label><input id="name" value={name} maxLength={80} placeholder="CRM enrichment" onChange={(e) => setName(e.target.value)} /></div>
            <div className="form-field"><label htmlFor="monthly">Inputs in a normal month</label><input id="monthly" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
            <div className="form-field wide"><label htmlFor="use">What it’s for</label><input id="use" value={useCase} maxLength={300} placeholder={workload ? 'Describe where your application needs this data.' : 'Fill in company details when a sales rep adds an account.'} onChange={(e) => setUseCase(e.target.value)} /></div>
          </div>
        ))}
        {part(1, 'Providers', workload ? <><p>Connect them in the picture above. Each one gets the same inputs. This is the first request it would receive.</p><ul className="rows">{picked.map((p, slot) => <li key={p.id}><div><h3><ProviderName slot={slot} name={p.name} /></h3><code className="address">{requestPreview(p, parsed?.cases[0]?.input)}</code><p className="hint">Reads {Object.entries(p.mapping).map(([k, v]) => `${k} from ${v}`).join(', ')}</p></div><span className="hint">{price(p.pricePerCall)} a call</span></li>)}</ul></> : <ProviderPicker providers={providers} error={loadError} retry={retry} picked={picked} max={info.limits.providers} onChange={setChosen} onAdded={(p) => { setChosen([...chosen, p.id]); changed() }} />)}
        {part(2, 'Inputs', (
          <>
            <FileChoice workload={workload} onSample={workload && fullSample} sampling={sampling.busy} name={file?.name} rows={total} onTable={(n, table) => { setColumns(undefined); setAllowed(false); if (workload) setAside(table.rows.length >= 10 ? 0.3 : 0); setFile({ name: n, table }) }} />
            {file && columns && (
              <>
                <ColumnChoice standard={standard} table={file.table} columns={columns} lookups={lookups} onChange={setColumns} />
                <p>{plural(total, 'input')}{columns.segment ? `, in ${plural(segments.length, 'segment')}: ${segments.slice(0, 6).map(([s, n]) => `${s} (${num(n)})`).join(', ')}${segments.length > 6 ? ' and more' : ''}.` : ', all treated alike.'}{parsed!.unreadable > 0 && ` ${plural(parsed!.unreadable, 'known number')} couldn’t be read, so ${parsed!.unreadable === 1 ? 'it counts' : 'they count'} as unknown.`}</p>
                <div className="form-grid">
                  <label className="slider"><span>Set aside to test the route <output>{pct(aside, 0)}</output></span><input type="range" min="0" max="50" step="5" value={aside * 100} style={{ '--at': pct(aside * 2) } as CSSProperties} onChange={(e) => setAside(Number(e.target.value) / 100)} aria-valuetext={pct(aside, 0)} /></label>
                  <div className="form-field"><label htmlFor="split">Which ones</label><select id="split" value={splitBy} disabled={!aside} onChange={(e) => setSplitBy(e.target.value as Request['splitBy'])}><option value="entity">Picked at random</option><option value="time">The newest ones</option></select></div>
                </div>
                {aside === 0 && <p className="callout">With nothing set aside, the route can’t be tested on unseen inputs.</p>}
                {aside > 0 && segments.length <= info.limits.segments && smallest < 100 && <p className="callout">The smallest segment has {plural(smallest, 'input')} to choose from. That is probably too few to be sure of anything.</p>}
                <label className="pick"><input type="checkbox" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} />I’m allowed to send these inputs to every provider chosen above</label>
              </>
            )}
          </>
        ))}
        {part(3, 'What counts as usable', (
          <>
            {known.length > 0 ? (
              <fieldset className="choices"><legend className="sr-only">How answers are judged</legend>
                <label className="pick"><input type="radio" name="verify" checked={verify} onChange={() => setVerify(true)} />Filled in, and matching the known answer</label>
                <label className="pick"><input type="radio" name="verify" checked={!verify} onChange={() => setVerify(false)} />Filled in is enough</label>
              </fieldset>
            ) : <p className="quiet">Without known answers, a result counts when every required field is filled in. Nothing here can then tell you whether the values are right.</p>}
            <RuleTable rules={rules} checks={checks} onChange={setRules} />
          </>
        ))}
        {part(4, 'Goal', (
          <>
            <fieldset className="choices"><legend className="sr-only">What matters most</legend>
              <label className="pick"><input type="radio" name="objective" checked={objective === 'cost'} onChange={() => setObjective('cost')} />Spend the least</label>
              <label className="pick"><input type="radio" name="objective" checked={objective === 'quality'} onChange={() => setObjective('quality')} />Get the most usable</label>
            </fieldset>
            <div className="form-grid">
              <label className="slider wide"><span>At least this many usable <output>{pct(target)}</output></span><input type="range" min="50" max="100" step="0.5" value={target * 100} style={{ '--at': pct((target - 0.5) * 2) } as CSSProperties} onChange={(e) => setTarget(Number((Number(e.target.value) / 100).toFixed(4)))} aria-valuetext={pct(target)} /></label>
              <div className="form-field"><label htmlFor="cost">Most to spend per 1,000 inputs</label><span className="money"><input id="cost" inputMode="decimal" placeholder="No limit" value={cost} onChange={(e) => setCost(e.target.value)} /></span></div>
              <div className="form-field"><label htmlFor="deadline">Answer 95% within</label><span className="unit"><input id="deadline" inputMode="numeric" placeholder="No limit" value={deadline} onChange={(e) => setDeadline(e.target.value)} /><span>ms</span></span></div>
            </div>
            <p className="quiet">You can try other goals after the run, without paying again.</p>
          </>
        ))}
      </div>
        <aside className="form-side" aria-label="Summary">
          <ol>{['The job', 'Providers', 'Inputs', 'What counts as usable', 'Goal'].map((title, n) => <li key={title} className={problems[n].length ? undefined : 'done'}><a href={`#section-${n}`}><i aria-hidden="true" />{title}</a></li>)}</ol>
          <h2>{total && picked.length ? `At most ${usd(most)} to run` : 'Nothing to pay yet'}</h2>
          <p>{total && picked.length ? `${num(total)} inputs, ${plural(picked.length, 'provider')}, one call each. Saving is free and calls nobody. You approve the run next.` : 'Choose providers and inputs to see what a run would cost.'}</p>
          {asked && !ready && <p role="alert"><strong>{plural(problems.flat().length, 'thing')} still {problems.flat().length === 1 ? 'needs' : 'need'} an answer.</strong></p>}
          <button className="button primary" disabled={busy}>{busy ? 'Saving' : 'Save evaluation'}</button>
          {error && <Failure message={error} />}
          {sampling.error && <Failure message={sampling.error} />}
        </aside>
      </form>
    </div>
    </>
  )
}

function ProviderPicker({ providers, error, retry, picked, max, onChange, onAdded }: {
  providers?: Provider[]; error?: string; retry: () => void; picked: Provider[]; max: number; onChange: (ids: string[]) => void; onAdded: (p: Provider) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null), [adding, setAdding] = useState(false)
  useEffect(() => { if (adding) dialog.current?.showModal?.() }, [adding])
  const ids = picked.map((p) => p.id)
  if (error) return <Failure message={error} onRetry={retry} />
  if (!providers) return <Loading what="providers" />
  return (
    <>
      <p>Choose {max > 2 ? `two to ${max === 3 ? 'three' : max}` : 'two'} that could answer the same inputs.</p>
      <ul className="picker">
        {providers.map((p) => {
          const slot = ids.indexOf(p.id)
          return (
            <li key={p.id}>
              <label className="choice row">
                <input type="checkbox" checked={slot >= 0} disabled={slot < 0 && ids.length >= max} onChange={() => onChange(slot >= 0 ? ids.filter((x) => x !== p.id) : [...ids, p.id])} />
                <strong>{p.name}</strong>{slot >= 0 && <Bullet slot={slot} />}<span className="hint">{price(p.pricePerCall)} per call{p.credential === 'missing' && ', no key yet'}</span>
              </label>
            </li>
          )
        })}
      </ul>
      <button type="button" className="button small" onClick={() => setAdding(true)}><Plus aria-hidden />Add a provider</button>
      {/* A form can't sit inside another one, so this goes outside the page's form. */}
      {adding && createPortal((
        <dialog ref={dialog} className="form-dialog" aria-label="Add a provider" onClose={() => setAdding(false)}>
          <h2>Add a provider</h2>
          {/* React still passes events up to the page's form, so they stop here. */}
          <div onSubmit={(e) => e.stopPropagation()}><ProviderForm example={providers[0]} onAdded={(p) => { setAdding(false); onAdded(p) }} onCancel={() => setAdding(false)} /></div>
        </dialog>
      ), document.body)}
    </>
  )
}

function FileChoice({ name, rows, onTable, workload, onSample, sampling }: { workload?: Workload; onSample?: () => void; sampling?: boolean; name?: string; rows: number; onTable: (name: string, table: Table) => void }) {
  const input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), [error, setError] = useState<string>(), [busy, setBusy] = useState(false)
  useActivity(busy ? 'Reading and checking input rows' : undefined)
  const read = async (label: string, from: () => Promise<string>) => {
    setBusy(true)
    setError(undefined)
    try { onTable(label, readTable(label, await from())) } catch (e) { setError(e instanceof FileError ? e.message : 'This file couldn’t be read.') }
    setBusy(false)
  }
  const take = (f?: File) => {
    if (!f) return
    if (f.size > MAX_BYTES) setError('This file is over 5 MB. Upload a smaller sample.')
    else read(f.name, () => f.text())
  }
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]) }
  const sample = () => read('sample-companies.csv', async () => { const res = await fetch('/sample-companies.csv'); if (!res.ok) throw new FileError('The sample file couldn’t be loaded.'); return res.text() })
  return (
    <>
      <div className={over ? 'drop over' : 'drop'} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <FileUp aria-hidden />
        <p>{name ? <><strong>{name}</strong>{plural(rows, 'row')}</> : <><strong>Drop a CSV or JSON file here</strong>One row for each input, taken from real traffic.</>}</p>
        <div className="button-row">
          <button type="button" className="button small" disabled={busy} onClick={() => input.current?.click()}>{name ? 'Choose another' : 'Choose a file'}</button>
          <button type="button" className="button small" disabled={busy} onClick={() => workload ? onTable('Example inputs', { columns: workload.lookups, rows: workload.examples }) : sample()}>{workload ? `Use ${workload.examples.length} examples` : 'Use the sample file'}</button>
          {onSample && <button type="button" className="button small" disabled={busy || sampling} onClick={onSample}>{sampling ? 'Choosing inputs' : 'Use a full public sample'}</button>}
        </div>
        <input ref={input} type="file" hidden accept=".csv,.json,text/csv,application/json" aria-label="File of inputs" onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {error && <Failure message={error} />}
    </>
  )
}

function ColumnChoice({ standard, table, columns, lookups, onChange }: { standard: FieldRule[]; table: Table; columns: Columns; lookups: string[]; onChange: (c: Columns) => void }) {
  const pick = (id: string, label: string, value: string, none: string, set: (v: string) => void) => (
    <div className="form-field" key={id}><label htmlFor={`col-${id}`}>{label}</label><select id={`col-${id}`} value={value} onChange={(e) => set(e.target.value)}><option value="">{none}</option>{table.columns.map((c) => <option key={c}>{c}</option>)}</select></div>
  )
  return (
    <>
      <div className="form-grid three">
        {lookups.map((l) => pick(`in-${l}`, `Column with the ${l}`, columns.lookup[l] ?? '', 'Choose a column', (v) => onChange({ ...columns, lookup: { ...columns.lookup, [l]: v } })))}
        {pick('segment', 'Split into segments by', columns.segment, 'Don’t split', (segment) => onChange({ ...columns, segment }))}
        {pick('id', 'Id', columns.id, 'Row number', (id) => onChange({ ...columns, id }))}
        {pick('date', 'Date', columns.date, 'None', (date) => onChange({ ...columns, date }))}
      </div>
      {!lookups.length && <p className="callout">Choose providers above, and this asks for the columns they need.</p>}
      <details className="fold" open={!standard.some((f) => columns.truth[f.id])}>
        <summary>Known answers, for {plural(standard.filter((f) => columns.truth[f.id]).length, 'field')}</summary>
        <p className="quiet">Columns with values you already trust. Without them, accuracy can’t be measured.</p>
        <div className="form-grid three">{standard.map((f) => pick(`truth-${f.id}`, f.label, columns.truth[f.id], 'Not known', (v) => onChange({ ...columns, truth: { ...columns.truth, [f.id]: v } })))}</div>
      </details>
      <div className="scroll-x" tabIndex={0} role="group" aria-label="First rows of the file">
        <table className="database tight"><thead><tr>{table.columns.map((c) => <th scope="col" key={c}>{c}</th>)}</tr></thead><tbody>{table.rows.slice(0, 3).map((r, i) => <tr key={i}>{table.columns.map((c) => <td key={c}>{r[c]}</td>)}</tr>)}</tbody></table>
      </div>
    </>
  )
}

function RuleTable({ rules, checks, onChange }: { rules: Rule[]; checks: boolean; onChange: (r: Rule[]) => void }) {
  const set = (id: string, more: Partial<Rule>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...more } : r)))
  return (
    <div className="scroll-x" tabIndex={0} role="group" aria-label="Rules by field">
      <table className="database">
        <thead><tr><th scope="col">Field</th><th scope="col">Use it</th>{checks && <th scope="col">Counts as right when</th>}</tr></thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} className={r.used ? undefined : 'unused'}>
              <th scope="row">{r.label}</th>
              <td><select aria-label={`Use ${r.label}`} value={!r.used ? 'no' : r.required ? 'required' : 'optional'} onChange={(e) => set(r.id, { used: e.target.value !== 'no', required: e.target.value === 'required' })}><option value="required">Required</option><option value="optional">Measure, but don’t require</option><option value="no">Leave out</option></select></td>
              {checks && (
                <td>{r.used && (r.kind === 'text'
                  ? <select aria-label={`Compare ${r.label}`} value={r.compare} onChange={(e) => set(r.id, { compare: e.target.value as Rule['compare'] })}><option value="exact">It’s the same text</option><option value="any">Anything is filled in</option></select>
                  : <select aria-label={`Compare ${r.label}`} value={r.compare === 'any' ? 'any' : String(r.tolerance)} onChange={(e) => set(r.id, e.target.value === 'any' ? { compare: 'any' } : { compare: 'within', tolerance: Number(e.target.value) })}><option value="0">It’s the same number</option><option value="0.05">It’s within 5%</option><option value="0.15">It’s within 15%</option><option value="0.3">It’s within 30%</option><option value="any">Anything is filled in</option></select>)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
