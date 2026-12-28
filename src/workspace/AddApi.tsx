'use client'
import { KeyRound, Link2, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Provider } from '../backend/contract.ts'
import { price } from '../format.ts'
import { Failure, Loading } from '../ui/bits.tsx'
import { useLoad, useWorkspace } from './hooks.ts'
import { ProviderForm } from './ProviderForm.tsx'
import { AddKey } from './SourceGraph.tsx'
import { useStudio } from './Studio.tsx'

/** Connects an API nobody has told Evolvio about. `kind` fixes what it gives, when it has to match something. */
export function NewApi({ kind, onAdded, onClose }: { kind?: string; onAdded: (p: Provider) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), { connection, changed } = useWorkspace()
  useEffect(() => { dialog.current?.showModal?.() }, [])
  const added = (p: Provider) => { changed(); onAdded(p); onClose() }
  return createPortal((
    <dialog ref={dialog} className="form-dialog" aria-label="Connect an API" onClose={onClose}>
      <h2>Connect an API</h2>
      <div onSubmit={(e) => e.stopPropagation()}>{connection.kind === 'studio' ? <OwnApi kind={kind} onAdded={added} onClose={onClose} /> : <PlainApi onAdded={added} onClose={onClose} />}</div>
    </dialog>
  ), document.body)
}
function PlainApi({ onAdded, onClose }: { onAdded: (p: Provider) => void; onClose: () => void }) {
  const { data } = useLoad('api-example', (b, signal) => b.listProviders(signal))
  return data ? <ProviderForm example={data[0]} onAdded={onAdded} onCancel={onClose} /> : <Loading what="the form" />
}
function OwnApi({ kind, onAdded, onClose }: { kind?: string; onAdded: (p: Provider) => void; onClose: () => void }) {
  const { data, error, retry } = useStudio(), [id, setId] = useState(kind ?? '')
  if (error) return <Failure message={error} onRetry={retry} />
  if (!data) return <Loading what="the form" />
  const w = data.workloads.find((x) => x.id === id) ?? data.workloads[0]
  return (
    <div className="stack">
      {!kind && <label className="form-field">What it gives<select value={w.id} onChange={(e) => setId(e.target.value)}>{data.workloads.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <ProviderForm key={w.id} kind={{ id: w.id, lookups: w.lookups, fields: w.fields, example: w.examples[0] }} onAdded={onAdded} onCancel={onClose} />
    </div>
  )
}

/** Services that could join what is on the canvas. */
export function AddApi({ present, kind, needs, onAdd }: { present: string[]; kind?: string; needs: string[]; onAdd: (p: Provider) => void }) {
  const { changes, info } = useWorkspace(), [open, setOpen] = useState(false), [connecting, setConnecting] = useState(false), [locked, setLocked] = useState<Provider>()
  const { data, error, retry } = useLoad(`providers/${changes}`, (b, signal) => b.listProviders(signal)), { connection } = useWorkspace()
  const list = data?.filter((p) => !present.includes(p.id) && p.workload === kind && needs.every((f) => p.mapping[f]))
  const add = (p: Provider) => { if (p.credential === 'missing' && connection.kind === 'studio') setLocked(p); else { onAdd(p); setOpen(false) } }
  return (
    <>
      {!open ? <button type="button" className="button" onClick={() => setOpen(true)}><Plus aria-hidden />Add an API</button> : (
        <div className="palette" role="group" aria-label="Add an API" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
          <header><h2>Add an API</h2><button type="button" className="icon-button" aria-label="Close" onClick={() => setOpen(false)}><X aria-hidden /></button></header>
          <div>
            {error && <Failure message={error} onRetry={retry} />}
            {locked ? <AddKey provider={locked} vault cancel={() => setLocked(undefined)} onAdded={() => { setLocked(undefined); retry(); onAdd({ ...locked, credential: 'set' }); setOpen(false) }} /> : (
              <>
                <ul>{list?.map((p) => <li key={p.id}><button type="button" onClick={() => add(p)}>{p.credential === 'missing' ? <KeyRound /> : <Plus />}<span>{p.name}</span><small>{p.credential === 'missing' ? 'Needs a key' : `${price(p.pricePerCall)} a call`}</small></button></li>)}</ul>
                {list && !list.length && <p className="hint">Every service here for this kind of data is already on the canvas.</p>}
                {info.ownApis && <ul><li><button type="button" onClick={() => setConnecting(true)}><Link2 /><span>Connect a new API</span><small>Any https address that answers in JSON</small></button></li></ul>}
              </>
            )}
          </div>
        </div>
      )}
      {connecting && <NewApi kind={kind} onAdded={(p) => { onAdd(p); setOpen(false) }} onClose={() => setConnecting(false)} />}
    </>
  )
}
