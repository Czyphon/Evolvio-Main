'use client'
import Link from 'next/link'
import { useRef, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { BackendError, FieldRule, Observation, Provider } from '../backend/contract.ts'
import { Failure, Loading } from '../ui/bits.tsx'
import { listCatalog } from '../workflow/contract.ts'
import { useAction, useLoad, useWorkspace } from './hooks.ts'

const Studio = z.object({
  devWorkspace: z.string().nullable().optional(),
  vault: z.boolean(), providers: z.array(Provider),
  workloads: z.array(z.object({ id: z.string(), name: z.string(), warning: z.string(), lookups: z.array(z.string()),
    fields: z.array(FieldRule), examples: z.array(z.record(z.string(), z.string())) })),
})
export type LiveStudy = z.infer<typeof Studio>
export type Workload = LiveStudy['workloads'][number]

export function requestPreview(p: Provider, inputs?: Record<string, string>) {
  const [ticker, exchange = 'NASDAQ'] = inputs?.symbol?.split(':') ?? ['{symbol}']
  if (p.id === 'yahoo-finance') return `yfinance · ${ticker} · ${inputs?.date ?? '{date}'} · daily OHLCV`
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

export function Catalog() {
  const { data, error, retry } = useStudio()
  const catalog = useLoad('catalog', (_, signal) => listCatalog(signal))
  const [filter, setFilter] = useState(''), [access, setAccess] = useState('all')
  const [active, setActive] = useState(''), [saved, setSaved] = useState('')
  if (error || catalog.error) return <Failure message={error || catalog.error!} onRetry={() => { retry(); catalog.retry() }} />
  if (!data || !catalog.data) return <Loading what="the provider catalog" />
  const live = new Map(data.providers.map(p => [p.id, p]))
  const all = catalog.data.providers
  const matches = all.filter(p => (access === 'all' || (access === 'live' ? live.has(p.id) : p.access === access)) &&
    [p.name, p.workload.replaceAll('_', ' '), p.notes].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a,b) => Number(live.has(b.id)) - Number(live.has(a.id)))
  return <div className="page wide-page">
    <div className="page-head"><h1>Providers</h1><Link className="button primary" href="/app/new">New evaluation</Link></div>
    <p>{all.length} APIs · {live.size} live adapters. Check plan limits, rights and prices before testing. Discovery entries link to the provider’s documentation.</p>
    {data.devWorkspace && <details className="fold spaced">
      <summary>Import development keys from .env</summary>
      <p>Run this command at the project root, then refresh. It copies non-empty provider keys into this workspace’s encrypted vault. Replacing a key invalidates drafts using its old version.</p>
      <code>python -m backend.dev_env --import-keys {data.devWorkspace}</code>
    </details>}
    <div className="form-grid spaced">
      <label className="form-field">Search the catalog<input type="search" placeholder="News, definitions, FX, weather…" value={filter} onChange={e => setFilter(e.target.value)} /></label>
      <label className="form-field">Access<select value={access} onChange={e => setAccess(e.target.value)}>
        <option value="all">All APIs</option><option value="live">Live benchmarking</option><option value="public">No key required</option><option value="free_key">Free tier with account</option>
      </select></label>
    </div>
    {saved && <p className="success" role="status">{saved} settings saved. Existing evaluations keep their original version.</p>}
    <ul className="workflow-options">
      {matches.map(entry => {
        const p = live.get(entry.id)
        const alternatives = all.filter(v => v.workload === entry.workload && v.id !== entry.id)
        return <li key={entry.id}><div style={{width:'100%'}}>
          <div className="page-head"><h3><a href={entry.documentation_url} target="_blank" rel="noreferrer">{entry.name}</a></h3>
          {p ? <button type="button" className="button small" onClick={() => { setSaved(''); setActive(active === p.id ? '' : p.id) }}>{active === p.id ? 'Close' : 'Configure'}</button>
            : <span className="tag plain">{entry.access === 'fixture_only' ? 'Fixture only' : 'Discovery'}</span>}</div>
          <p className="hint">{entry.workload.replaceAll('_', ' ')} · {entry.access === 'public' ? 'Public' : entry.access === 'free_key' ? 'Free account' : 'Restricted'}
            {p && <> · Live · {p.credential === 'missing' ? 'Key required' : p.credential === 'set' ? 'Key stored' : 'No key'} · ${p.pricePerCall} / call</>}</p>
          <p>{entry.notes} <a href={entry.usage_url} target="_blank" rel="noreferrer">Usage</a></p>
          {alternatives.length > 0 && <p className="hint">Related sources · {alternatives.map(a => a.name).join(', ')}</p>}
          {p && <Link href={'/app/new?workload=' + entry.workload}>Compare {data.workloads.find(w => w.id === entry.workload)?.name.toLowerCase()}</Link>}
          {p && active === p.id && <Settings provider={p} vault={data.vault} onSaved={() => { setSaved(p.name); setActive('') }} />}
          {p && active === p.id && p.credential !== 'missing' && <Trial provider={p} workload={data.workloads.find(w => w.id === p.workload)!} />}
        </div></li>
      })}
    </ul>
    {!matches.length && <p>No matching APIs. Try another workload or access filter.</p>}
  </div>
}

export function Attribution({ word }: { word: string }) {
  return <p className="hint">Definitions from <a href={'https://en.wiktionary.org/wiki/' + encodeURIComponent(word)} target="_blank" rel="noreferrer">Wiktionary</a> via <a href="https://freedictionaryapi.com/" target="_blank" rel="noreferrer">FreeDictionaryAPI.com</a> (CC BY-SA 4.0) and <a href="https://dictionaryapi.dev/" target="_blank" rel="noreferrer">DictionaryAPI.dev</a> (CC BY-SA 3.0).</p>
}

function Trial({ provider: p, workload }: { provider: Provider; workload: Workload }) {
  const [inputs, setInputs] = useState(workload.examples[0])
  const [result, setResult] = useState<Observation>()
  const { act, busy, error } = useAction()
  return <form className="boxed stack" onSubmit={event => {
    event.preventDefault()
    setResult(undefined)
    act(async () => setResult(await studioCall('providers/' + p.id + '/trial', Observation, {
      inputs, mappingVersion: p.mappingVersion, spendCap: p.pricePerCall, callCap: 1,
    })))
  }}>
    <h3>Test this API</h3>
    <p className="hint">Uses saved settings and counts toward your allowance. {workload.warning}</p>
    <div className="form-grid">{workload.lookups.map(k => <label className="form-field" key={k}>{k}
      <input type={k === 'date' ? 'date' : 'text'} required value={inputs[k]} disabled={busy}
        onChange={e => { setInputs({ ...inputs, [k]: e.target.value }); setResult(undefined) }} />
    </label>)}</div>
    <button className="button small primary" disabled={busy}>{busy ? 'Testing' : 'Approve one lookup'} · ${p.pricePerCall}</button>
    {result && <div role="status"><strong>{result.outcome.replaceAll('_',' ')} · {Math.round(result.latencyMs)} ms</strong>
      {Object.entries(result.values).map(([k,v]) => <p key={k}>{k} · {v ?? 'Missing'}</p>)}
      {inputs.word && <Attribution word={inputs.word} />}</div>}
    {error && <Failure message={error} />}
  </form>
}

function Settings({ provider: p, vault, onSaved }: { provider: Provider; vault: boolean; onSaved: () => void }) {
  const { changed } = useWorkspace(), { act, busy, error } = useAction()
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
  const { act, error, busy } = useAction()
  return <div className="spaced"><p>The cookie lasts 30 days. Clearing browser cookies loses access. Delete stored evaluations and keys here before leaving a shared device.</p>
    <button className="button small" disabled={busy} onClick={() => {
      if (confirm('Permanently delete your stored runs, evaluations, settings and provider keys?')) act(async () => {
        await studioCall('workspace/clear', z.object({ cleared: z.boolean() }), {})
        window.location.reload()
      })
    }}>Delete workspace data</button>{error && <Failure message={error} />}</div>
}
