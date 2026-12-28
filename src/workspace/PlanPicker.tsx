import { ChevronsUpDown, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Progress } from '../ui/Progress.tsx'
import { Subscription } from '../backend/contract.ts'
import { messageOf } from './hooks.ts'
import { studioCall } from './Studio.tsx'

export const showPlans = () => window.dispatchEvent(new Event('evolvio:plans'))
export function PlanPicker({ current, onChange }: { current: Subscription; onChange: (next: Subscription) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const plan = current.plans[current.tier]
  useEffect(() => {
    const open = () => { setError(''); dialog.current?.showModal() }
    window.addEventListener('evolvio:plans', open)
    return () => window.removeEventListener('evolvio:plans', open)
  }, [])
  async function choose(tier: Subscription['tier']) {
    setBusy(true)
    setError('')
    try {
      onChange(await studioCall('subscription', Subscription, { tier }))
      dialog.current?.close()
    } catch (e) { setError(messageOf(e)) }
    finally { setBusy(false) }
  }
  const format = (n: number) => n.toLocaleString('en-US')
  return (
    <>
      <button type="button" className="plan-picker" aria-haspopup="dialog" onClick={showPlans}>
        <strong>{plan.name} plan</strong><ChevronsUpDown aria-hidden />
        <span>{current.agentUsed} / {plan.agentRequests} agent requests today</span>
      </button>
      {createPortal(
        <dialog ref={dialog} className="form-dialog plan-dialog" aria-labelledby="plan-heading">
          <header><h2 id="plan-heading">Workspace plan</h2><button type="button" className="icon-button" aria-label="Close plans" onClick={() => dialog.current?.close()}><X aria-hidden /></button></header>
          <p>Switch plans to try the demo. No payment is collected.</p>
          <div className="plan-options">
            {(['free', 'pro'] as const).map(id => {
              const p = current.plans[id], selected = id === current.tier
              return <section key={id} aria-label={p.name} data-selected={selected}>
                <h3>{p.name}</h3>
                <p><strong>${p.monthlyUSD}</strong> / month per workspace</p>
                <ul>
                  <li>{p.providers} services per route</li>
                  <li>{p.components} components · {p.connections} connections</li>
                  <li>{format(p.inputs)} benchmark inputs · {p.segments} segments</li>
                  <li>{format(p.rehearsal)} simulated items per run</li>
                  <li>Up to {p.testItems} live test items</li>
                  <li>{p.agentRequests} agent requests per day</li>
                  <li>{id === 'pro' ? 'Split, filter, merge and outage simulations' : 'Fallbacks, checks, caching and reviews'}</li>
                </ul>
                <button type="button" className={selected ? 'button' : 'button primary'} disabled={selected || busy} onClick={() => choose(id)}>{selected ? 'Current plan' : 'Switch to ' + p.name}</button>
              </section>
            })}
          </div>
          <p className="hint">You’ve used {current.agentUsed} requests today. Usage carries over when you switch and resets at midnight UTC. Groq availability and API provider charges are separate.</p>
          <p className="hint">Your saved work stays in this browser’s workspace. Larger workflows can still be opened and exported on Free.</p>
          {busy && <Progress label="Switching the workspace plan" />}
          {error && <p role="alert">{error}</p>}
        </dialog>, document.body)}
    </>
  )
}
