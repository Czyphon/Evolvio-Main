'use client'
import { Check, FileUp, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { FieldRule, NewEvaluation as Request, Provider } from '../backend/contract.ts'
import { STANDARD_FIELDS } from '../fields.ts'
import { num, pct, plural, price, usd } from '../format.ts'
import { FileError, guessColumns, lookupsIn, MAX_BYTES, readTable, toCases, type Columns, type Table } from '../inputs.ts'
import { Bullet, Failure, Loading } from '../ui/bits.tsx'
import { useAction, useLoad, useProject, useWorkspace } from './hooks.ts'
import { ProviderForm } from './ProviderForm.tsx'

type Rule = FieldRule & { used: boolean }

export function NewEvaluation() {
  const { backend, changes, changed, info } = useWorkspace(), project = useProject(), router = useRouter(), { busy, error, act } = useAction()
  const { data: providers, error: loadError, retry } = useLoad(`providers/${changes}`, (b, signal) => b.listProviders(signal))
  const [name, setName] = useState(''), [useCase, setUseCase] = useState(''), [monthly, setMonthly] = useState('10000')
  const [chosen, setChosen] = useState<string[]>([])
  const [file, setFile] = useState<{ name: string; table: Table }>(), [columns, setColumns] = useState<Columns>()
  const [aside, setAside] = useState(0.3), [splitBy, setSplitBy] = useState<Request['splitBy']>('entity'), [allowed, setAllowed] = useState(false)
  const [rules, setRules] = useState<Rule[]>(() => STANDARD_FIELDS.map((f) => ({ ...f, used: true }))), [verify, setVerify] = useState(true)
  const [target, setTarget] = useState(0.9), [objective, setObjective] = useState<'cost' | 'quality'>('cost'), [cost, setCost] = useState(''), [deadline, setDeadline] = useState('')
  const [asked, setAsked] = useState(false)
  const form = useRef<HTMLFormElement>(null)

  // Listed in the same order everywhere, so a provider keeps its letter and color.
  const picked = providers?.filter((p) => chosen.includes(p.id)) ?? [], lookups = [...new Set(picked.flatMap((p) => lookupsIn(p.endpoint)))]
  const lookupKey = lookups.join()
  useEffect(() => {
    if (!file) return
    const guess = guessColumns(file.table.columns, lookups, STANDARD_FIELDS)
    setColumns((old) => ({ ...guess, ...old, lookup: Object.fromEntries(lookups.map((l) => [l, old?.lookup[l] || guess.lookup[l]])) }))
  }, [file, lookupKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const known = useMemo(() => (columns ? STANDARD_FIELDS.filter((f) => columns.truth[f.id]) : []), [columns])
  const fields = rules.filter((r) => r.used).map(({ used: _used, ...f }) => f), required = fields.filter((f) => f.required)
  const checks = verify && known.length > 0
  const parsed = useMemo(() => (file && columns ? toCases(file.table, columns, STANDARD_FIELDS) : undefined), [file, columns])
  const segments = useMemo(() => { const m = new Map<string, number>(); for (const c of parsed?.cases ?? []) m.set(c.segment, (m.get(c.segment) ?? 0) + 1); return [...m].sort() }, [parsed])
  const total = parsed?.cases.length ?? 0, most = picked.reduce((sum, p) => sum + p.pricePerCall, 0) * total
  const smallest = Math.min(...segments.map(([, n]) => Math.round(n * (1 - aside))))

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
  /** The line fills from the top, so the first gap is easy to see. */
  const reached = (n: number) => problems.slice(0, n + 1).every((p) => !p.length)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setAsked(true)
    if (!ready || !parsed) {
      const first = form.current?.querySelectorAll<HTMLElement>('.stop-section')[problems.findIndex((p) => p.length)]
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
  const stop = (n: number, title: string, body: ReactNode) => (
    <section className={reached(n) ? 'stop-section done' : 'stop-section'} aria-labelledby={`stop-${n}`}>
      <span className="stop-mark" aria-hidden="true">{reached(n) && <Check />}</span>
      <h2 id={`stop-${n}`}>{title}</h2>
      {body}
      {asked && problems[n].length > 0 && <ul className="problem">{problems[n].map((p) => <li key={p}>{p}</li>)}</ul>}
    </section>
  )

  return (
    <div className="page narrow">
      <h1>New evaluation</h1>
      <p className="lead">Saving this makes no calls. You see the exact cost next, and nothing runs until you approve it.</p>
      <form className="stops" ref={form} onSubmit={submit} noValidate>
        {stop(0, 'The job', (
          <div className="form-grid">
            <div className="form-field"><label htmlFor="name">Name</label><input id="name" value={name} maxLength={80} placeholder="CRM enrichment" onChange={(e) => setName(e.target.value)} /></div>
            <div className="form-field"><label htmlFor="monthly">Inputs in a normal month</label><input id="monthly" inputMode="numeric" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
            <div className="form-field wide"><label htmlFor="use">What it’s for</label><input id="use" value={useCase} maxLength={300} placeholder="Fill in company details when a sales rep adds an account." onChange={(e) => setUseCase(e.target.value)} /></div>
          </div>
        ))}
        {stop(1, 'Providers', <ProviderPicker providers={providers} error={loadError} retry={retry} picked={picked} max={info.limits.providers} onChange={setChosen} onAdded={(p) => { setChosen([...chosen, p.id]); changed() }} />)}
        {stop(2, 'Inputs', (
          <>
            <FileChoice name={file?.name} rows={total} onTable={(n, table) => { setColumns(undefined); setFile({ name: n, table }) }} />
            {file && columns && (
              <>
                <ColumnChoice table={file.table} columns={columns} lookups={lookups} onChange={setColumns} />
                <p>{plural(total, 'input')}{columns.segment ? `, in ${plural(segments.length, 'segment')}: ${segments.slice(0, 6).map(([s, n]) => `${s} (${num(n)})`).join(', ')}${segments.length > 6 ? ' and more' : ''}.` : ', all treated alike.'}{parsed!.unreadable > 0 && ` ${plural(parsed!.unreadable, 'known number')} couldn’t be read, so ${parsed!.unreadable === 1 ? 'it counts' : 'they count'} as unknown.`}</p>
                <div className="form-grid">
                  <label className="slider"><span>Set aside to test the route <output>{pct(aside, 0)}</output></span><input type="range" min="0" max="50" step="5" value={aside * 100} onChange={(e) => setAside(Number(e.target.value) / 100)} aria-valuetext={pct(aside, 0)} /></label>
                  <div className="form-field"><label htmlFor="split">Which ones</label><select id="split" value={splitBy} disabled={!aside} onChange={(e) => setSplitBy(e.target.value as Request['splitBy'])}><option value="entity">Picked at random</option><option value="time">The newest ones</option></select></div>
                </div>
                {aside === 0 && <p className="tip">With nothing set aside, the route can’t be tested on unseen inputs.</p>}
                {aside > 0 && segments.length <= info.limits.segments && smallest < 100 && <p className="tip">The smallest segment has {plural(smallest, 'input')} to choose from. That is probably too few to be sure of anything.</p>}
                <label className="pick"><input type="checkbox" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} />I’m allowed to send these inputs to every provider chosen above</label>
              </>
            )}
          </>
        ))}
        {stop(3, 'What counts as usable', (
          <>
            {known.length > 0 ? (
              <fieldset className="row"><legend className="sr-only">How answers are judged</legend>
                <label className="pick"><input type="radio" name="verify" checked={verify} onChange={() => setVerify(true)} />Filled in, and matching the known answer</label>
                <label className="pick"><input type="radio" name="verify" checked={!verify} onChange={() => setVerify(false)} />Filled in is enough</label>
              </fieldset>
            ) : <p className="soft">Without known answers, a result counts when every required field is filled in. Nothing here can then tell you whether the values are right.</p>}
            <RuleTable rules={rules} checks={checks} onChange={setRules} />
          </>
        ))}
        {stop(4, 'Goal', (
          <>
            <fieldset className="row"><legend className="sr-only">What matters most</legend>
              <label className="pick"><input type="radio" name="objective" checked={objective === 'cost'} onChange={() => setObjective('cost')} />Spend the least</label>
              <label className="pick"><input type="radio" name="objective" checked={objective === 'quality'} onChange={() => setObjective('quality')} />Get the most usable</label>
            </fieldset>
            <div className="form-grid">
              <label className="slider wide"><span>At least this many usable <output>{pct(target)}</output></span><input type="range" min="50" max="100" step="0.5" value={target * 100} onChange={(e) => setTarget(Number((Number(e.target.value) / 100).toFixed(4)))} aria-valuetext={pct(target)} /></label>
              <div className="form-field"><label htmlFor="cost">Most to spend per 1,000 inputs</label><span className="money"><input id="cost" inputMode="decimal" placeholder="No limit" value={cost} onChange={(e) => setCost(e.target.value)} /></span></div>
              <div className="form-field"><label htmlFor="deadline">Answer 95% within</label><span className="unit"><input id="deadline" inputMode="numeric" placeholder="No limit" value={deadline} onChange={(e) => setDeadline(e.target.value)} /><span>ms</span></span></div>
            </div>
            <p className="soft">You can try other goals after the run, without paying again.</p>
          </>
        ))}
        <div className="sign terminus">
          <div className="sign-head">
            <h2>{total && picked.length ? `Running this will cost at most ${usd(most)}` : 'Nothing to pay yet'}</h2>
            <button className="button ink" disabled={busy}>{busy ? 'Saving' : 'Save evaluation'}</button>
          </div>
          <p>{total && picked.length ? `${num(total)} inputs, ${plural(picked.length, 'provider')}, one call each. Saving is free, and freezes the rules so results can’t bend them.` : 'Choose providers and inputs to see what a run would cost.'}</p>
          {asked && !ready && <p role="alert"><strong>{plural(problems.flat().length, 'thing')} above still {problems.flat().length === 1 ? 'needs' : 'need'} an answer.</strong></p>}
        </div>
        {error && <Failure message={error} />}
      </form>
    </div>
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
              <label className={slot >= 0 ? 'on' : undefined}>
                <input type="checkbox" checked={slot >= 0} disabled={slot < 0 && (ids.length >= max || p.credential === 'missing')} onChange={() => onChange(slot >= 0 ? ids.filter((x) => x !== p.id) : [...ids, p.id])} />
                {slot >= 0 ? <Bullet slot={slot} /> : <b className="bullet none" aria-hidden="true" />}
                <strong>{p.name}</strong><span>{price(p.pricePerCall)} per call{p.credential === 'missing' && ', no key yet'}</span>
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

function FileChoice({ name, rows, onTable }: { name?: string; rows: number; onTable: (name: string, table: Table) => void }) {
  const input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), [error, setError] = useState<string>(), [busy, setBusy] = useState(false)
  const read = async (label: string, from: () => Promise<string>) => {
    setBusy(true)
    setError(undefined)
    try { onTable(label, readTable(label, await from())) } catch (e) { setError(e instanceof FileError ? e.message : 'This file couldn’t be read.') }
    setBusy(false)
  }
  const take = (f?: File) => {
    if (!f) return
    if (f.size > MAX_BYTES) setError('This file is over 5 MB. Bring a sample of up to 1,000 inputs.')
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
          <button type="button" className="button small" disabled={busy} onClick={sample}>Use the sample file</button>
        </div>
        <input ref={input} type="file" hidden accept=".csv,.json,text/csv,application/json" aria-label="File of inputs" onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {error && <Failure message={error} />}
    </>
  )
}

function ColumnChoice({ table, columns, lookups, onChange }: { table: Table; columns: Columns; lookups: string[]; onChange: (c: Columns) => void }) {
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
      {!lookups.length && <p className="tip">Choose providers above, and this asks for the columns they need.</p>}
      <details className="more" open={!STANDARD_FIELDS.some((f) => columns.truth[f.id])}>
        <summary>Known answers, for {plural(STANDARD_FIELDS.filter((f) => columns.truth[f.id]).length, 'field')}</summary>
        <p className="soft">Columns with values you already trust. Without them, accuracy can’t be measured.</p>
        <div className="form-grid three">{STANDARD_FIELDS.map((f) => pick(`truth-${f.id}`, f.label, columns.truth[f.id], 'Not known', (v) => onChange({ ...columns, truth: { ...columns.truth, [f.id]: v } })))}</div>
      </details>
      <div className="scroll" tabIndex={0} role="group" aria-label="First rows of the file">
        <table className="table small"><thead><tr>{table.columns.map((c) => <th scope="col" key={c}>{c}</th>)}</tr></thead><tbody>{table.rows.slice(0, 3).map((r, i) => <tr key={i}>{table.columns.map((c) => <td key={c}>{r[c]}</td>)}</tr>)}</tbody></table>
      </div>
    </>
  )
}

function RuleTable({ rules, checks, onChange }: { rules: Rule[]; checks: boolean; onChange: (r: Rule[]) => void }) {
  const set = (id: string, more: Partial<Rule>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...more } : r)))
  return (
    <div className="scroll" tabIndex={0} role="group" aria-label="Rules by field">
      <table className="table">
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
