'use client'
import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { Session, TrialResult } from './Intraday.tsx'
import { BackendError, FieldRule, Provider } from '../backend/contract.ts'
import { Link2, Plus, Trash2 } from 'lucide-react'
import { NewApi } from './AddApi.tsx'
import { ms, OUTCOME_TEXT, price } from '../format.ts'
import { Failure, Loading } from '../ui/bits.tsx'
import { listCatalog } from '../workflow/contract.ts'
import { Bar } from './Bar.tsx'
import { useAction, useLoad, useWorkspace } from './hooks.ts'

const Studio = z.object({
  /** Only sent by a service on this computer: what a local agent needs to open this workspace. */
  devWorkspace: z.string().nullable().optional(), devRoot: z.string().nullable().optional(),
  vault: z.boolean(), providers: z.array(Provider),
  workloads: z.array(z.object({ id: z.string(), name: z.string(), warning: z.string(), lookups: z.array(z.string()),
    fields: z.array(FieldRule), examples: z.array(z.record(z.string(), z.string())) })),
})
export type LiveStudy = z.infer<typeof Studio>
export type Workload = LiveStudy['workloads'][number]

export function requestPreview(p: Provider, inputs?: Record<string, string>) {
  const [ticker, exchange = 'NASDAQ'] = inputs?.symbol?.split(':') ?? ['{symbol}']
  if (p.id === 'yahoo-finance') return `yfinance daily bar for ${ticker} on ${inputs?.date ?? '{date}'}`
  const values = { ...inputs, ...(inputs?.symbol && { symbol: p.id === 'google-finance' ? ticker + ':' + exchange : ticker }) } as Record<string, string>
  return 'GET ' + p.endpoint.replace(/\{(\w+)\}/g, (match, key) => values[key] ? encodeURIComponent(values[key]) : match)
}

export async function studioCall<T>(path: string, schema: z.ZodType<T>, body?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/demo/' + path, {
    signal, cache: 'no-store', ...(body !== undefined && { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  })
  const result = await response.json()
  if (!response.ok) throw new BackendError(result.error?.message ?? 'The service could not complete the request.', 'refused')
  return schema.parse(result)
}

export function useStudio() {
  const { changes } = useWorkspace()
  return useLoad('studio/' + changes, (_, signal) => studioCall('studio', Studio, undefined, signal))
}

const ACCESS = { public: 'No key needed', free_key: 'Free account', fixture_only: 'Not available live' }
const VIEWS = [['live', 'Ready to test'], ['public', 'No key needed'], ['free_key', 'Free account'], ['all', 'All']] as const

export function Catalog() {
  const { data, error, retry } = useStudio()
  const catalog = useLoad('catalog', (_, signal) => listCatalog(signal))
  const [filter, setFilter] = useState(''), [access, setAccess] = useState<(typeof VIEWS)[number][0]>('live')
  const [active, setActive] = useState(''), [saved, setSaved] = useState(''), [connecting, setConnecting] = useState(false), removing = useAction('Removing the provider'), { info, changed } = useWorkspace()
  if (error || catalog.error) return <><Bar title="Providers" /><div className="page"><Failure message={error || catalog.error!} onRetry={() => { retry(); catalog.retry() }} /></div></>
  if (!data || !catalog.data) return <><Bar title="Providers" /><Loading what="the provider catalog" /></>
  const live = new Map(data.providers.map(p => [p.id, p])), all = catalog.data.providers
  const within = (p: (typeof all)[number], view: string) => view === 'all' || (view === 'live' ? live.has(p.id) : p.access === view)
  const kind = (id: string) => data.workloads.find(w => w.id === id)?.name ?? id.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())
  const mine = data.providers.filter(p => p.own && [p.name, kind(p.workload ?? '')].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  const matches = all.filter(p => within(p, access) && [p.name, kind(p.workload), p.notes].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  const groups = [...new Set(matches.map(p => p.workload))].sort((a, b) => Number(live.has(all.find(p => p.workload === b && live.has(p.id))?.id ?? '')) - Number(live.has(all.find(p => p.workload === a && live.has(p.id))?.id ?? '')) || kind(a).localeCompare(kind(b)))
  return (
    <>
      <Bar title="Providers">{info.ownApis && <button type="button" className="button" onClick={() => setConnecting(true)}><Link2 aria-hidden />Connect an API</button>}<Link className="button primary" href="/app/new"><Plus aria-hidden />New evaluation</Link></Bar>
      {connecting && <NewApi onAdded={p => setSaved(p.name)} onClose={() => setConnecting(false)} />}
      <div className="page">
        <div className="view-bar">
          <div className="chips" role="group" aria-label="Filter">{VIEWS.map(([id, name]) => <button key={id} type="button" aria-pressed={access === id} onClick={() => setAccess(id)}>{name} <span>{all.filter(p => within(p, id)).length}</span></button>)}</div>
          <label className="search"><span className="sr-only">Search the catalog</span><input type="search" placeholder="Name, kind of data" value={filter} onChange={e => setFilter(e.target.value)} /></label>
        </div>
        {saved && <p className="success" role="status">{saved} settings saved. Existing evaluations keep their original version.</p>}
        {removing.error && <Failure message={removing.error} />}
        {mine.length > 0 && (
          <section>
            <h2>Added by you</h2>
            <ul className="rows">{mine.map(p => (
              <li key={p.id}>
                <div><h3>{p.name}<span className={p.credential === 'missing' ? 'tag' : 'tag good'}>{p.credential === 'missing' ? 'Needs a key' : p.credential === 'set' ? 'Key saved' : 'Ready'}</span></h3><p>{kind(p.workload ?? '')}. <code>{p.endpoint}</code></p></div>
                <div className="button-row"><span className="hint">{price(p.pricePerCall)} a call</span><button type="button" className="button small" aria-expanded={active === p.id} onClick={() => { setSaved(''); setActive(active === p.id ? '' : p.id) }}>{active === p.id ? 'Close' : 'Configure'}</button></div>
                {active === p.id && <div className="wide stack"><Settings provider={p} vault={data.vault} onSaved={() => { setSaved(p.name); setActive('') }} />
                  {p.credential !== 'missing' && <Trial provider={p} workload={data.workloads.find(w => w.id === p.workload)!} />}
                  <div><button type="button" className="button small" disabled={removing.busy} onClick={() => removing.act(async () => { await studioCall('providers/' + p.id + '/remove', z.object({ removed: z.boolean() }), {}); setActive(''); changed() })}><Trash2 aria-hidden />Remove {p.name}</button><p className="hint">Its saved key goes too. Evaluations that used it keep their results.</p></div></div>}
              </li>
            ))}</ul>
          </section>
        )}
        {groups.map(group => (
          <section key={group}>
            <div className="page-head"><h2>{kind(group)}</h2>{all.filter(p => p.workload === group && live.has(p.id)).length > 1 && <Link className="button small plain" href={'/app/new?workload=' + group}>Compare these</Link>}</div>
            <ul className="rows">
              {matches.filter(p => p.workload === group).map(entry => {
                const p = live.get(entry.id)
                return (
                  <li key={entry.id}>
                    <div>
                      <h3><a href={entry.documentation_url} target="_blank" rel="noreferrer">{entry.name}</a>
                        {p ? <span className={p.credential === 'missing' ? 'tag' : 'tag good'}>{p.credential === 'missing' ? 'Needs a key' : p.credential === 'set' ? 'Key saved' : 'Ready'}</span> : <span className="tag">{ACCESS[entry.access]}</span>}</h3>
                      <p>{entry.notes} <a href={entry.usage_url} target="_blank" rel="noreferrer">Usage terms</a></p>
                    </div>
                    {p && <div className="button-row"><span className="hint">{price(p.pricePerCall)} a call</span><button type="button" className="button small" aria-expanded={active === p.id} onClick={() => { setSaved(''); setActive(active === p.id ? '' : p.id) }}>{active === p.id ? 'Close' : 'Configure'}</button></div>}
                    {p && active === p.id && (
                      <div className="wide stack">
                        <Settings provider={p} vault={data.vault} onSaved={() => { setSaved(p.name); setActive('') }} />
                        {p.credential !== 'missing' && <Trial provider={p} workload={data.workloads.find(w => w.id === p.workload)!} />}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {!matches.length && <p className="quiet">Nothing matches. Try another word or filter.</p>}
        {data.devWorkspace && (
          <details className="fold">
            <summary>Import development keys from .env</summary>
            <p className="quiet">Run this in the project folder, then refresh. It copies the provider keys in .env into this workspace’s encrypted vault. Replacing a key ends drafts that use the old one.</p>
            <pre className="code" tabIndex={0}>python -m backend.dev_env --import-keys {data.devWorkspace}</pre>
          </details>
        )}
      </div>
    </>
  )
}

export function Attribution({ word }: { word: string }) {
  return <p className="hint">Definitions from <a href={'https://en.wiktionary.org/wiki/' + encodeURIComponent(word)} target="_blank" rel="noreferrer">Wiktionary</a> via <a href="https://freedictionaryapi.com/" target="_blank" rel="noreferrer">FreeDictionaryAPI.com</a> (CC BY-SA 4.0) and <a href="https://dictionaryapi.dev/" target="_blank" rel="noreferrer">DictionaryAPI.dev</a> (CC BY-SA 3.0).</p>
}

function Trial({ provider: p, workload }: { provider: Provider; workload: Workload }) {
  const [inputs, setInputs] = useState(workload.examples[0])
  const [result, setResult] = useState<z.infer<typeof TrialResult>>()
  const [interval, setIntervalChoice] = useState('1d'), [latest, setLatest] = useState(false)
  const intervals = p.intervals
  const { act, busy, error } = useAction('Fetching a sample from the provider')
  return <form className="boxed stack" onSubmit={event => {
    event.preventDefault()
    setResult(undefined)
    act(async () => setResult(await studioCall('providers/' + p.id + '/trial', TrialResult, {
      inputs: { ...inputs, ...(intervals && latest && { date: 'latest' }), ...(intervals && (interval !== '1d' || p.id === 'alpaca') && { interval }) }, mappingVersion: p.mappingVersion, spendCap: p.pricePerCall, callCap: 1,
    })))
  }}>
    <h3>Try one lookup</h3>
    <p className="hint">It uses the saved settings and counts toward your allowance. {intervals ? 'Use the start date of the bar, or choose the latest available period.' : workload.warning} {p.id === 'alpaca' && 'Trials use IEX.'}</p>
    {intervals && <div className="form-grid">
      <label className="form-field">Bar interval<select disabled={busy} value={interval} onChange={e => { setIntervalChoice(e.target.value); setResult(undefined) }}>
        <option value="1d">Daily</option>{intervals.filter(i => i !== '1d').map(i => <option key={i} value={i}>{i}</option>)}
      </select></label>
      <label className="pick"><input type="checkbox" disabled={busy} checked={latest} onChange={e => { setLatest(e.target.checked); setResult(undefined) }} />Latest session</label>
    </div>}
    <div className="form-grid">{workload.lookups.filter(k => !(intervals && latest && k === 'date')).map(k => <label className="form-field" key={k}>{k}
      <input type={k === 'date' ? 'date' : 'text'} required value={inputs[k]} disabled={busy}
        onChange={e => { setInputs({ ...inputs, [k]: e.target.value }); setResult(undefined) }} />
    </label>)}</div>
    <button className="button small primary" disabled={busy}>{busy ? 'Calling' : `Approve one lookup for ${price(p.pricePerCall)}`}</button>
    {result && <div role="status"><strong>{OUTCOME_TEXT[result.outcome]} in {ms(result.latencyMs)}</strong>
      {result.warning && <p role="alert">{result.warning}</p>}
      {result.sessionDate && <p>Trading date · {result.sessionDate}</p>}
      {!!result.bars?.length && result.interval && <Session bars={result.bars} interval={result.interval} symbol={inputs.symbol} />}
      <dl className="props">{Object.entries(result.values).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? 'Missing'}</dd></div>)}</dl>
      {inputs.word && <Attribution word={inputs.word} />}</div>}
    {error && <Failure message={error} />}
  </form>
}

function Settings({ provider: p, vault, onSaved }: { provider: Provider; vault: boolean; onSaved: () => void }) {
  const { changed } = useWorkspace(), { act, busy, error } = useAction('Saving provider settings')
  const form = useRef<HTMLFormElement>(null)
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const revoke = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('name') === 'revoke'
    const key = values.get('credential')
    const input = form.current?.querySelector<HTMLInputElement>('input[type=password]')
    if (input) input.value = ''
    act(async () => {
      await studioCall('providers/' + p.id + '/settings', z.object({ saved: z.boolean() }), {
        pricePerCall: Number(values.get('price')), timeoutMs: Number(values.get('timeout')), billsFailures: values.has('failed'),
        capacity: Number(values.get('capacity')) || null, key: key || null, revoke,
        mapping: Object.fromEntries(Object.keys(p.mapping).map(k => [k,values.get('path-' + k)])),
      })
      onSaved()
      changed()
    })
  }
  return <form className="boxed stack" ref={form} onSubmit={save}>
    <code className="address">{requestPreview(p)}</code>
    <div className="form-grid">
      <label className="form-field">USD per call<input name="price" type="number" required min="0" step="0.000001" max="1000" defaultValue={p.pricePerCall} /></label>
      <label className="form-field">Timeout in ms<input name="timeout" required type="number" min="100" max="30000" defaultValue={p.timeoutMs} /></label>
      <label className="form-field">Monthly call capacity<input type="number" name="capacity" min="1" placeholder="No limit" defaultValue={p.capacity ?? ''} /></label>
      <label className="pick"><input type="checkbox" name="failed" defaultChecked={p.billsFailures} />Charge failed calls</label>
      {Object.entries(p.mapping).map(([key, path]) => <label key={key} className="form-field">Response path for {key}<input required name={'path-' + key} defaultValue={path} /></label>)}
      {p.auth !== 'none' && <label className="form-field wide">{p.id === 'alpaca' ? 'Alpaca ID and secret separated by a colon' : p.id === 'google-finance' ? 'SerpApi key' : 'API key'}<input type="password" autoComplete="new-password" disabled={!vault} name="credential" placeholder={vault ? 'Leave blank to keep the current key' : 'Set EVOLVIO_VAULT_KEY on the Python service to enable storage'} /></label>}
    </div>
    <p className="hint">Paths start at the selected record. Key changes invalidate earlier drafts. Use a restricted read-only account. Access depends on this browser’s private cookie.</p>
    <div className="button-row"><button className="button primary small" disabled={busy}>Save settings</button>
      {p.credential === 'set' && <button name="revoke" className="button small" disabled={busy}>Revoke stored key</button>}</div>
    {error && <Failure message={error} />}
  </form>
}

export function ClearWorkspace() {
  const { act, error, busy } = useAction('Clearing the workspace')
  return <div className="stack"><h2>Your data</h2><p className="quiet">The cookie lasts 30 days, and clearing it loses access for good. On a shared computer, delete your evaluations and keys here before you leave.</p>
    <div><button type="button" className="button" disabled={busy} onClick={() => {
      if (confirm('Permanently delete your stored runs, evaluations, settings and provider keys?')) act(async () => {
        await studioCall('workspace/clear', z.object({ cleared: z.boolean() }), {})
        window.location.reload()
      })
    }}>Delete workspace data</button></div>{error && <Failure message={error} />}</div>
}
