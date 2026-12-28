import { useMemo, useState } from 'react'
import { price } from '../../dummy/engine/workflow.ts'
import { pct } from '../format.ts'
import { showPlans } from '../workspace/PlanPicker.tsx'
import type { TierPlan } from '../backend/contract.ts'
import type { Workflow } from './contract.ts'
import { about, money } from './view.tsx'

export function planProblem(w: Workflow, plan?: TierPlan) {
  if (!plan) return
  if (w.components.filter(c => c.type === 'source').length > plan.providers) return `${plan.name} allows ${plan.providers} services per route.`
  if (w.components.length > plan.components) return `${plan.name} allows ${plan.components} components.`
  if (w.connections.length > plan.connections) return `${plan.name} allows ${plan.connections} connections.`
  const restricted = w.components.find(c => plan.restricted.includes(c.type))
  if (restricted) return `The ${restricted.type} component requires Pro.`
}

export function scenario(w: Workflow, multiplier: number, failed: string) {
  const down = w.components.find(c => c.id === failed && c.type === 'source')
  return price({ ...w, components: w.components.map(c => {
    if (c.type === 'input') return { ...c, items: Math.min(10_000_000, c.items * multiplier) }
    if (c.type === 'source' && down?.type === 'source' && (c.id === failed || (down.provider && c.provider === down.provider)))
      return { ...c, passRate: 0, usableRate: 0, measured: false }
    return c
  }) })
}

export function Scenarios({ workflow, pro }: { workflow: Workflow; pro: boolean }) {
  const [load, setLoad] = useState(2), [failed, setFailed] = useState('')
  const sources = workflow.components.filter(c => c.type === 'source')
  const outage = sources.some(c => c.id === failed) ? failed : ''
  const result = useMemo(() => pro ? scenario(workflow, load, outage) : null, [workflow, pro, load, outage])
  if (!sources.length) return null
  return <section aria-label="Stress test">
    <h2>Stress test</h2>
    {result ? <>
      <label className="form-field">Traffic<select value={load} onChange={e => setLoad(Number(e.target.value))}>
        {[1, 2, 5, 10].map(n => <option value={n} key={n}>{n}× volume</option>)}
      </select></label>
      <label className="form-field">Simulate an outage<select value={outage} onChange={e => setFailed(e.target.value)}>
        <option value="">All services available</option>
        {sources.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
      </select></label>
      <dl className="figures" aria-live="polite">
        <div><dt>Projected cost</dt><dd>{money(result.totalMicros)}</dd></div>
        <div><dt>Expected calls</dt><dd>{about(result.calls)}</dd></div>
        {result.usable !== null && <div><dt>Usable</dt><dd>{pct(result.usable)}</dd></div>}
      </dl>
      <p className="hint">No live calls. Failed calls still cost the listed price. {workflow.components.some(c => c.type === 'input' && c.items * load > 10_000_000) && 'Inputs capped at 10 million each.'}</p>
    </> : <>
      <p className="hint">See what happens to costs and coverage if traffic spikes or a service goes down.</p>
      <button type="button" className="button small" onClick={showPlans}>Try with Pro</button>
    </>}
  </section>
}
