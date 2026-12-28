'use client'
import { useState, type ReactNode } from 'react'
import { z } from 'zod'
import { KeyRound, LockKeyhole, Plus, Scale, Table2 } from 'lucide-react'
import type { Provider } from '../backend/contract.ts'
import { and, num, plural, price, usd } from '../format.ts'
import type { GraphNode } from '../graph/arrange.ts'
import { Graph, type Picked } from '../graph/Graph.tsx'
import { Failure, LETTERS, Loading } from '../ui/bits.tsx'
import { useAction, useWorkspace } from './hooks.ts'
import { studioCall, useStudio, type Workload } from './Studio.tsx'

export function AddKey({ provider, vault, onAdded, cancel }: {
  provider: Provider; vault: boolean; onAdded: () => void; cancel: () => void
}) {
  const { busy, error, act } = useAction('Saving the provider key')
  const alpaca = provider.id === 'alpaca'
  return <form className="key-form" autoComplete="off" onSubmit={event => {
    event.preventDefault()
    if (!vault || busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const key = (alpaca ? String(fields.get('id')).trim() + ':' : '') + String(fields.get('key')).trim()
    form.reset()
    act(async () => {
      await studioCall('providers/' + provider.id + '/credential', z.object({ saved: z.literal(true) }), { key })
      onAdded()
    })
  }}>
    <h3>Connect {provider.name}</h3>
    {vault ? <>
      <div className="form-grid">
        {alpaca && <label className="form-field">Alpaca key ID<input name="id" type="password" required maxLength={250} autoFocus autoComplete="new-password" disabled={busy} /></label>}
        <label className={alpaca ? 'form-field' : 'form-field wide'}>
          {alpaca ? 'Alpaca secret' : provider.id === 'google-finance' ? 'SerpApi key' : 'API key'}
          <input name="key" type="password" required maxLength={500} autoFocus={!alpaca} autoComplete="new-password" disabled={busy} />
        </label>
      </div>
      <p className="hint">Kept in this workspace’s encrypted vault and never shown again. Adding it calls nobody.</p>
    </> : <p>Set EVOLVIO_VAULT_KEY on the Python service to enable key storage.</p>}
    {error && <Failure message={error} />}
    <div className="button-row">
      {vault && <button type="submit" className="button small primary" disabled={busy}>{busy ? 'Saving…' : 'Save key and connect'}</button>}
      <button type="button" className="button small" onClick={cancel} disabled={busy}>Cancel</button>
    </div>
  </form>
}

/** Services that can't be called yet, with a place for each key. Everything can be saved without them. */
export function MissingKeys({ services, onAdded, children }: { services: { id: string; name: string }[]; onAdded: () => void; children: ReactNode }) {
  const { connection } = useWorkspace(), [adding, setAdding] = useState<string>(), [added, setAdded] = useState<string[]>([])
  const left = services.filter(s => !added.includes(s.id))
  if (!left.length) return null
  if (adding) return <KeyEntry id={adding} cancel={() => setAdding(undefined)} onAdded={() => { setAdded([...added, adding]); setAdding(undefined); onAdded() }} />
  return <div className="ask-key"><KeyRound aria-hidden /><p>{children}{connection.kind !== 'studio' && ' Add it where that service keeps its keys, then reload this page.'}</p>
    {connection.kind === 'studio' && left.map(s => <button key={s.id} type="button" className="button small" onClick={() => setAdding(s.id)}>Enter the {s.name} key</button>)}</div>
}
function KeyEntry({ id, onAdded, cancel }: { id: string; onAdded: () => void; cancel: () => void }) {
  const { data, error, retry } = useStudio(), provider = data?.providers.find(p => p.id === id)
  if (error) return <Failure message={error} onRetry={retry} />
  if (!data) return <Loading what="the key form" />
  return provider ? <AddKey provider={provider} vault={data.vault} onAdded={onAdded} cancel={cancel} /> : <Failure message="This service isn’t offered any more." />
}

/** Which services get the inputs. Connecting one adds it to the comparison, and removing the connection takes it out. */
export function SourceGraph({ workload, providers, picked, onPick, onKeySaved, max, total, cost }: {
  workload: Workload; providers: Provider[]; picked: Provider[]
  onPick: (ids: string[]) => void; onKeySaved: () => void; max: number; total: number; cost: number
}) {
  const sources = providers.filter(p => p.workload === workload.id), ids = picked.map(p => p.id)
  const [selected, setSelected] = useState<Picked>(), [message, setMessage] = useState('')
  const missing = (p: Provider) => p.credential === 'missing', locked = picked.filter(missing)
  const add = (id: string) => {
    if (!sources.some(p => p.id === id) || ids.includes(id)) return
    setMessage('')
    if (ids.length >= max) setMessage(`You can compare up to ${max} at a time. Disconnect one first.`)
    else onPick([...ids, id])
  }
  const remove = (id: string) => { setSelected(undefined); setMessage(''); if (ids.includes(id)) onPick(ids.filter(k => k !== id)) }
  const nodes: GraphNode[] = [
    { id: 'input', kind: 'input', title: plural(total, 'input'), note: workload.lookups.join(', '), icon: <Table2 />, outputs: [{ id: 'items' }] },
    ...sources.map((p): GraphNode => { const slot = ids.indexOf(p.id); return { id: p.id, kind: 'source', title: p.name, note: missing(p) ? 'Needs a key' : `${price(p.pricePerCall)} a call`, off: slot < 0, ...(slot >= 0 && { slot }), icon: slot >= 0 ? <b>{LETTERS[slot]}</b> : missing(p) ? <LockKeyhole /> : <Plus />, inputs: [{ id: 'items' }], outputs: [{ id: 'data' }], label: slot >= 0 ? p.name : `Add ${p.name}` } }),
    { id: 'compare', kind: 'output', title: 'Compare', note: picked.length > 1 ? `${num(total * picked.length)} calls, at most ${usd(cost)}` : 'Connect at least two', off: picked.length < 2, icon: <Scale />, inputs: [{ id: 'data' }] },
  ]
  const edges = ids.flatMap(id => [{ id: `in/${id}`, from: 'input', out: 'items', to: id, in: 'items' }, { id: `out/${id}`, from: id, out: 'data', to: 'compare', in: 'data' }])
  const middle = (sources.length - 1) * 35, positions = Object.fromEntries([['input', { x: 0, y: middle }], ...sources.map((p, i) => [p.id, { x: 280, y: i * 70 }]), ['compare', { x: 560, y: middle }]])
  return (
    <div className="source-graph">
      <header><h2>Services to compare</h2><span className="hint">{ids.length} of {max} connected</span></header>
      <MissingKeys services={locked} onAdded={onKeySaved}>{and(locked.map(p => p.name))} {locked.length === 1 ? 'needs' : 'need'} a key before this can run. You can save it now and add the key later.</MissingKeys>
      {message && <p className="hint" role="status">{message}</p>}
      <Graph
        label={`Services to compare. ${picked.map(p => p.name).join(', ') || 'None'} connected.`} nodes={nodes} edges={edges} positions={positions} picked={selected}
        onPick={(p) => { if (p && 'node' in p && sources.some(s => s.id === p.node) && !ids.includes(p.node)) add(p.node); else setSelected(p) }}
        refuse={(from, to) => from.node !== 'input' ? 'Every answer already goes to the comparison.' : to.node === 'compare' ? 'Inputs go to a service first.' : undefined}
        onConnect={(_, to) => add(to.node)} onRemove={(p) => remove('node' in p ? p.node : p.edge.slice(p.edge.indexOf('/') + 1))}
      />
    </div>
  )
}
