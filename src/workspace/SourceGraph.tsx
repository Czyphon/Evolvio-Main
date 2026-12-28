'use client'
import { useState } from 'react'
import { z } from 'zod'
import { X } from 'lucide-react'
import type { Provider } from '../backend/contract.ts'
import { price, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { WorkflowCanvas, useGraphLayout, type Point } from '../workflow/WorkflowCanvas.tsx'
import type { Estimate } from '../workflow/contract.ts'
import { useAction } from './hooks.ts'
import { studioCall, useStudio, type Workload } from './Studio.tsx'

function AddKey({ provider, vault, onAdded, cancel }: {
  provider: Provider; vault: boolean; onAdded: () => void; cancel: () => void
}) {
  const { busy, error, act } = useAction()
  const alpaca = provider.id === 'alpaca'
  return <form className="inline-key boxed stack" autoComplete="off" onSubmit={event => {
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
      <p className="hint">Saved in this workspace’s encrypted vault. Adding a key makes no provider requests.</p>
    </> : <p>Set EVOLVIO_VAULT_KEY on the Python service to enable key storage.</p>}
    {error && <Failure message={error} />}
    <div className="button-row">
      {vault && <button type="submit" className="button small primary" disabled={busy}>{busy ? 'Saving…' : 'Save key and connect'}</button>}
      <button type="button" className="button small" onClick={cancel} disabled={busy}>Cancel</button>
    </div>
  </form>
}

export function WorkflowCredentials({ ids }: { ids: string[] }) {
  const { data, retry, error } = useStudio()
  const [active, setActive] = useState('')
  const [message, setMessage] = useState('')
  if (error) return <Failure message={error} onRetry={retry} />
  if (!data) return null
  const sources = data.providers.filter(p => ids.includes(p.id) && p.auth !== 'none')
  if (!sources.length) return null
  const pending = sources.find(p => p.id === active && p.credential === 'missing')
  return <div className="spaced">
    <p className="hint">Keys are optional for estimates. Save them here for live benchmarks.</p>
    <div className="button-row">
      {sources.map(p => p.credential === 'missing'
        ? <button className="button small" type="button" key={p.id} onClick={() => { setActive(p.id); setMessage('') }}>Add key · {p.name}</button>
        : <span className="hint" key={p.id}>{p.name} · Key saved</span>)}
    </div>
    {pending && <AddKey key={pending.id} provider={pending} vault={data.vault} cancel={() => setActive('')}
      onAdded={() => { setActive(''); setMessage(pending.name + ' key saved.'); retry() }} />}
    {message && <p role="status" className="hint">{message}</p>}
  </div>
}

export function SourceGraph({ workload, providers, vault, requested, picked, onPick, onKeySaved, max, total, cost }: {
  workload: Workload; providers: Provider[]; vault: boolean; requested: string[]; picked: Provider[]
  onPick: (ids: string[]) => void; onKeySaved?: () => void; max: number; total: number; cost: number
}) {
  const sources = providers.filter(p => p.workload === workload.id)
  const layout = useGraphLayout()
  const ids = picked.map(p => p.id)
  const [connected, setConnected] = useState<string[]>([])
  const missing = (p: Provider) => p.credential === 'missing' && !connected.includes(p.id)
  const [pending, setPending] = useState(() => sources.find(p => requested.includes(p.id) && missing(p)))
  const [drop, setDrop] = useState<Point>()
  const [message, setMessage] = useState('')
  const attach = (id: string, at?: Point) => {
    const selected = [...ids, id]
    const order = sources.filter(p => selected.includes(p.id))
    const positions = { ...layout.positions, ...(at && { [id]: at }) }
    const next = [
      positions.input ?? { x: 160, y: 500 }, positions.compare ?? { x: 840, y: 500 },
      ...order.map((p, i) => positions[p.id] ?? { x: 500, y: 500 + (i - (order.length - 1) / 2) * 325 }),
    ]
    const overlap = next.some((a, i) => next.slice(i + 1).some(b => Math.abs(a.x - b.x) < 275 && Math.abs(a.y - b.y) < 275))
    layout.setPositions(overlap ? {} : positions)
    onPick(selected)
  }
  const toggle = (id: string, at?: Point) => {
    if (pending) return
    const provider = sources.find(p => p.id === id)!
    setMessage('')
    if (ids.includes(id)) {
      onPick(ids.filter(k => k !== id))
      layout.setPositions({})
    } else if (ids.length >= max) {
      setMessage('Remove a source before adding another. You can compare up to ' + max + ' APIs.')
      return
    } else if (missing(provider)) {
      setDrop(at)
      setPending(provider)
    } else attach(id, at)
  }
  const nodes: Estimate['nodes'] = [
    { id: 'input', label: total + ' inputs', kind: 'check', detail: workload.lookups.join(' · '), column: 0, row: 1, active: true },
    ...picked.map((p, index) => ({ id: p.id, kind: 'source' as const, label: p.name, detail: price(p.pricePerCall) + ' / call',
      column: 1, row: 1 + index - (picked.length - 1) / 2, active: true })),
    { id: 'compare', label: 'Compare', kind: 'output', detail: total * picked.length + ' calls · ' + usd(cost), column: 2, row: 1, active: picked.length > 1 },
  ]
  const edges = ids.flatMap(id => [{ source: 'input', target: id, label: '' }, { source: id, target: 'compare', label: '' }])
  return <div className="workflow-canvas study-graph">
    <header><h2 className="head">Data sources</h2><span className="hint">{ids.length} of {max} connected</span></header>
    {pending && <AddKey key={pending.id} provider={pending} vault={vault} cancel={() => setPending(undefined)}
      onAdded={() => {
        const saved = [...connected, pending.id]
        setConnected(saved)
        onKeySaved?.()
        attach(pending.id, drop)
        setDrop(undefined)
        setMessage(pending.name + ' connected.')
        setPending(ids.length + 1 < max ? sources.find(p => requested.includes(p.id) && missing(p) && !saved.includes(p.id)) : undefined)
      }} />}
    {message && <p className="workflow-notice hint" role="status">{message}</p>}
    <div inert={!!pending}>
      <WorkflowCanvas estimate={{nodes, edges}} layout={layout}
        palette={{ items: sources.map(p => ({ id:p.id, name:p.name, selected:ids.includes(p.id), missing:missing(p) })), toggle }}
        hint="Drag a source onto the graph or select it. Drag cards to arrange them."
        ports={node => node.kind === 'source' ? <>
          <p>{node.detail}</p>
          <button type="button" className="remove-source" aria-label={'Remove ' + node.label} onClick={() => toggle(node.id)}><X /></button>
        </> : null} />
    </div>
  </div>
}
