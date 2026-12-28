'use client'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { STANDARD_FIELDS } from '../fields.ts'
import { ms, price } from '../format.ts'
import { Failure, Loading } from '../ui/bits.tsx'
import { useLoad, useWorkspace } from './hooks.ts'
import { ProviderForm } from './ProviderForm.tsx'
import { Catalog } from './Studio.tsx'

export function Providers() {
  return useWorkspace().connection.kind === 'studio' ? <Catalog /> : <OtherProviders />
}

function OtherProviders() {
  const { changes, changed } = useWorkspace()
  const { data, error, retry } = useLoad(`providers/${changes}`, (b, signal) => b.listProviders(signal))
  const [adding, setAdding] = useState(false), [added, setAdded] = useState<string>()
  return (
    <div className="page wide-page">
      <div className="page-head"><h1>Providers</h1>{data && !adding && <button type="button" className="button primary" onClick={() => { setAdding(true); setAdded(undefined) }}><Plus aria-hidden />Add a provider</button>}</div>
      <p>The APIs you could call for the same thing. Prices and keys are your own.</p>
      {error && <Failure message={error} onRetry={retry} />}
      {!data && !error && <Loading what="providers" />}
      {added && <p className="success" role="status">{added} is added. You can choose it in your next evaluation.</p>}
      {adding && data && <section className="boxed"><h2 className="head">Add a provider</h2><ProviderForm example={data[0]} onAdded={(p) => { setAdded(p.name); setAdding(false); changed() }} onCancel={() => setAdding(false)} /></section>}
      {data?.length === 0 && !adding && <div className="empty"><h2 className="head">No providers yet</h2><p>You need at least two before you can compare them.</p></div>}
      {data && data.length > 0 && (
        <div className="scroll-x spaced" tabIndex={0} role="group" aria-label="Providers">
          <table className="database">
            <thead><tr><th scope="col">Provider</th><th scope="col" className="n">Per call</th><th scope="col">Failed calls</th><th scope="col" className="n">Timeout</th><th scope="col">Key</th><th scope="col">Fields mapped</th></tr></thead>
            <tbody>
              {data.map((p) => {
                const absent = STANDARD_FIELDS.filter((f) => !p.mapping[f.id])
                return (
                  <tr key={p.id}>
                    <th scope="row">{p.name}<span className="address">{p.endpoint}</span></th><td className="n">{price(p.pricePerCall)}</td><td>{p.billsFailures ? 'Charged' : 'Free'}</td><td className="n">{ms(p.timeoutMs)}</td>
                    <td>{{ set: 'Set', missing: 'Missing', not_needed: 'Not needed' }[p.credential]}</td>
                    <td>{STANDARD_FIELDS.length - absent.length} of {STANDARD_FIELDS.length}{absent.length > 0 && <span className="under">Not {absent.map((f) => f.label.toLowerCase()).join(', ')}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="foot">Changing a price or a mapping never touches evaluations that already exist. They keep the version they were run with.</p>
    </div>
  )
}
