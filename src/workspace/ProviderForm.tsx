'use client'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { Progress } from '../ui/Progress.tsx'
import type { FieldRule, Provider, ProviderDraft, TestCall } from '../backend/contract.ts'
import { HINTS, STANDARD_FIELDS } from '../fields.ts'
import { ATTEMPT_TEXT, ms, price } from '../format.ts'
import { lookupsIn } from '../inputs.ts'
import { Failure } from '../ui/bits.tsx'
import { useAction, useWorkspace } from './hooks.ts'

const EMPTY = { name: '', endpoint: '', auth: 'bearer' as ProviderDraft['auth'], authName: '', key: '', price: '', billsFailures: false, timeout: '2000', mapping: {} as Record<string, string> }
type Form = typeof EMPTY

/** The kind of data an API gives, on a backend that tests more than one. */
export interface DataKind { id: string; lookups: string[]; fields: FieldRule[]; example: Record<string, string> }
const hintFor = (id: string) => HINTS[id] ?? new RegExp(`(^|[_.])${id}$`, 'i')

const toDraft = (f: Form, kind?: DataKind): ProviderDraft => ({
  ...(kind && { workload: kind.id }),
  name: f.name.trim(), endpoint: f.endpoint.trim(), auth: f.auth, authName: f.auth === 'header' || f.auth === 'query' ? f.authName.trim() : '',
  pricePerCall: Number(f.price), billsFailures: f.billsFailures, timeoutMs: Number(f.timeout),
  mapping: Object.fromEntries(Object.entries(f.mapping).filter(([, path]) => path.trim())), ...(f.auth !== 'none' && f.key ? { key: f.key } : {}),
})
function problems(f: Form, kind?: DataKind) {
  const p: Partial<Record<keyof Form, string>> = {}
  if (!f.name.trim()) p.name = 'Give it a name.'
  if (!URL.canParse(f.endpoint.trim().replace(/[{}]/g, ''))) p.endpoint = 'Enter a full address, starting with https://.'
  else if (!lookupsIn(f.endpoint).length) p.endpoint = `Mark where the input goes with braces, such as {${kind?.lookups[0] ?? 'domain'}}.`
  else if (kind && lookupsIn(f.endpoint).some((l) => !kind.lookups.includes(l))) p.endpoint = `This kind of data has ${kind.lookups.map((l) => `{${l}}`).join(' and ')}.`
  if ((f.auth === 'header' || f.auth === 'query') && !f.authName.trim()) p.authName = 'Enter its name.'
  if (f.auth !== 'none' && !f.key) p.key = 'Enter the key.'
  if (f.price.trim() === '' || !(Number(f.price) >= 0)) p.price = 'Enter the price of one call in dollars. Use 0 if it’s free.'
  if (!(Number.isInteger(Number(f.timeout)) && Number(f.timeout) >= 100 && Number(f.timeout) <= 30_000)) p.timeout = 'Enter 100 to 30,000 milliseconds.'
  return p
}
const own = (value: unknown, key: string) => (value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined)

/** Adds a provider. The key goes to the backend once and is never shown again. */
export function ProviderForm({ example, kind, onAdded, onCancel }: { example?: Provider; kind?: DataKind; onAdded: (p: Provider) => void; onCancel?: () => void }) {
  const { backend, info } = useWorkspace(), testing = useAction('Testing the provider connection'), saving = useAction('Saving provider settings'), uid = useId()
  const FIELDS = kind?.fields ?? STANDARD_FIELDS
  const [form, setForm] = useState<Form>(EMPTY), [asked, setAsked] = useState(false)
  const [input, setInput] = useState<Record<string, string>>(kind?.example ?? {}), [reply, setReply] = useState<TestCall>(), [suggested, setSuggested] = useState(false)
  const set = (more: Partial<Form>) => setForm((f) => ({ ...f, ...more }))
  const wrong = problems(form, kind), show = (k: keyof Form) => (asked ? wrong[k] : undefined)
  const lookups = lookupsIn(form.endpoint)
  const json = useMemo(() => { try { return JSON.parse(reply?.body ?? '') as unknown } catch { return undefined } }, [reply])
  const mapped = FIELDS.filter((f) => form.mapping[f.id]?.trim())

  const callReady = !wrong.endpoint && !wrong.authName && !wrong.key && lookups.every((l) => input[l]?.trim())
  const test = () => testing.act(async () => {
    const draft = { ...toDraft(form, kind), name: form.name.trim() || 'New provider', pricePerCall: Number(form.price) || 0, timeoutMs: wrong.timeout ? 2000 : Number(form.timeout) }
    const next = await backend.testCall({ provider: draft, input: Object.fromEntries(lookups.map((l) => [l, input[l].trim()])), fields: FIELDS.map(({ id, kind }) => ({ id, kind })) })
    setReply(next)
    const guesses = Object.fromEntries(FIELDS.filter((f) => !form.mapping[f.id]).flatMap((f) => { const path = next.paths.find((p) => hintFor(f.id).test(p)); return path ? [[f.id, path]] : [] }))
    if (Object.keys(guesses).length) { set({ mapping: { ...form.mapping, ...guesses } }); setSuggested(true) }
  })
  const save = (e: FormEvent) => {
    e.preventDefault()
    setAsked(true)
    if (!Object.keys(wrong).length && mapped.length) saving.act(async () => onAdded(await backend.addProvider(toDraft(form, kind))))
  }
  const field = (key: keyof Form, label: string, control: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby': string }) => React.ReactNode, note?: string) => (
    <div className="form-field">
      <label htmlFor={`${uid}-${key}`}>{label}</label>
      {control({ id: `${uid}-${key}`, 'aria-invalid': !!show(key), 'aria-describedby': `${uid}-${key}-note` })}
      <p id={`${uid}-${key}-note`} className={show(key) ? 'problem' : 'hint'}>{show(key) ?? note}</p>
    </div>
  )
  const spare = info.fake && example ? `${new URL(example.endpoint.replace(/[{}]/g, '')).origin}/quillgate/lookup?domain={domain}` : undefined

  return (
    <form className="provider-form" onSubmit={save} noValidate>
      {spare && !form.endpoint && (
        <p className="callout">This backend only calls its own fake APIs. One of them isn’t set up yet. <button type="button" className="button small" onClick={() => { set({ name: 'Quillgate', endpoint: spare, auth: 'bearer', key: 'fake-key', price: '0.012' }); setInput({ domain: 'glenmoor-tutors.example' }) }}>Fill in Quillgate</button></p>
      )}
      <div className="form-grid">
        {field('name', 'Name', (p) => <input {...p} value={form.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />)}
        {field('price', 'Price per call', (p) => <span className="money"><input {...p} inputMode="decimal" value={form.price} onChange={(e) => set({ price: e.target.value })} /></span>, 'What you pay under your own contract.')}
        <div className="wide">{field('endpoint', 'Address', (p) => <input {...p} value={form.endpoint} spellCheck={false} placeholder={`https://api.example.com/lookup?${(kind?.lookups ?? ['domain']).map((l) => `${l}={${l}}`).join('&')}`} onChange={(e) => set({ endpoint: e.target.value })} />, 'A read-only GET address. Put braces around the part that changes with each input.')}</div>
        {field('auth', 'How it takes the key', (p) => <select {...p} value={form.auth} onChange={(e) => set({ auth: e.target.value as Form['auth'] })}><option value="bearer">Bearer token</option><option value="header">In a header</option><option value="query">In the address</option><option value="none">No key needed</option></select>)}
        {(form.auth === 'header' || form.auth === 'query') && field('authName', form.auth === 'header' ? 'Header name' : 'Parameter name', (p) => <input {...p} value={form.authName} spellCheck={false} placeholder={form.auth === 'header' ? 'X-Api-Key' : 'api_key'} onChange={(e) => set({ authName: e.target.value })} />)}
        {form.auth !== 'none' && field('key', 'Key', (p) => <input {...p} type="password" autoComplete="off" value={form.key} onChange={(e) => set({ key: e.target.value })} />, info.fake ? 'These APIs are fake. Any text works, so don’t enter a real key.' : 'Sent to your backend once. This site never shows or stores it.')}
        {field('timeout', 'Give up after', (p) => <span className="unit"><input {...p} inputMode="numeric" value={form.timeout} onChange={(e) => set({ timeout: e.target.value })} /><span>ms</span></span>)}
        <label className="pick wide"><input type="checkbox" checked={form.billsFailures} onChange={(e) => set({ billsFailures: e.target.checked })} />It also charges for calls that find nothing or fail</label>
      </div>

      <h3>Try it</h3>
      {!lookups.length ? <p className="quiet">Enter an address with a part in braces first.</p> : (
        <div className="try">
          {lookups.map((l) => <div className="form-field" key={l}><label htmlFor={`${uid}-in-${l}`}>{l}</label><input id={`${uid}-in-${l}`} value={input[l] ?? ''} spellCheck={false} onChange={(e) => setInput({ ...input, [l]: e.target.value })} /></div>)}
          <button type="button" className="button" disabled={testing.busy || !callReady} onClick={test}>{testing.busy ? 'Calling' : 'Send one test call'}</button>
        </div>
      )}
      {lookups.length > 0 && <p className="quiet">{info.fake ? 'This calls a fake API, so no real money is spent.' : `This is a real call, and may cost ${Number(form.price) > 0 ? price(Number(form.price)) : 'the price of one'}.`}</p>}
      {testing.error && <Failure message={testing.error} />}
      {reply && <div className="reply" role="status"><p><strong>{ATTEMPT_TEXT[reply.result]}</strong> {reply.httpStatus === null ? 'No status' : `HTTP ${reply.httpStatus}`}, {ms(reply.latencyMs)}, {reply.cost ? price(reply.cost) : 'free'}</p><pre tabIndex={0}>{json === undefined ? reply.body || 'Empty response' : JSON.stringify(json, null, 2)}</pre></div>}

      <h3>Where each field is</h3>
      <p className="quiet">{suggested ? 'Filled in from the response. Check that each one reads the right thing.' : 'Use dots for nested values, such as company.name. A test call lists what is there.'}</p>
      <datalist id={`${uid}-paths`}>{reply?.paths.map((p) => <option key={p} value={p} />)}</datalist>
      <table className="database mapping">
        <thead><tr><th scope="col">Field</th><th scope="col">Place in the response</th><th scope="col">Reads</th></tr></thead>
        <tbody>
          {FIELDS.map((f) => {
            const path = form.mapping[f.id] ?? '', value = path ? path.trim().split('.').reduce(own, json) : undefined
            return <tr key={f.id}><th scope="row"><label htmlFor={`${uid}-map-${f.id}`}>{f.label}</label></th><td><input id={`${uid}-map-${f.id}`} list={`${uid}-paths`} spellCheck={false} value={path} onChange={(e) => set({ mapping: { ...form.mapping, [f.id]: e.target.value } })} /></td><td>{typeof value === 'string' || typeof value === 'number' ? value : <span className="quiet">{json === undefined || !path ? 'Not known yet' : 'Nothing there'}</span>}</td></tr>
          })}
        </tbody>
      </table>
      {asked && !mapped.length && <p className="problem">Say where at least one field is.</p>}
      {testing.busy && <Progress label="Waiting for the provider to answer" />}
      {saving.busy && <Progress label="Saving the provider" />}
      {saving.error && <Failure message={saving.error} />}
      <div className="button-row">
        <button className="button primary" disabled={saving.busy}>{saving.busy ? 'Adding' : 'Add provider'}</button>
        {onCancel && <button type="button" className="button" onClick={onCancel}>Cancel</button>}
        {asked && Object.keys(wrong).length > 0 && <p className="problem" role="alert">Some answers above need another look.</p>}
      </div>
    </form>
  )
}
