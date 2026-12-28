import { useState } from 'react'
import type { Provider } from '../backend/contract.ts'
import { download } from '../exports.ts'
import { ms, plural, usd } from '../format.ts'
import { Session } from '../workspace/Intraday.tsx'
import type { Equity, Receipt, Series, Workflow, WorkflowTest } from './contract.ts'
import type { Tests } from './TestPanel.tsx'

export function withEquity(workflow: Workflow, equity: Equity): Workflow {
  return { ...workflow, equity, per: 'run', components: workflow.components.map(part =>
    part.type === 'input' ? { ...part, items: equity.symbols.length } :
    part.type === 'source' ? { ...part, gives: [equity.interval + ' bars'], perItem: equity.reconcileDaily ? 2 : 1 } : part) }
}

const minutes = (i: string) => /^\d+[mh]$/.test(i) ? parseInt(i) * (i.endsWith('h') ? 60 : 1) : 0
const split = (value: string) => [...new Set(value.trim().split(/[\s,]+/).filter(Boolean))]

export function EquitySettings({ workflow, live, edit }: { workflow: Workflow; live: Provider[]; edit: (w: Workflow) => void }) {
  const sources = workflow.components.filter(c => c.type === 'source')
  const providers = sources.map(c => live.find(p => p.id === c.provider))
  const [editing, setEditing] = useState(false)
  const e = workflow.equity
  if (!e && (!sources.length || providers.some(p => !p?.intervals))) return null
  const choices = (providers[0]?.intervals ?? []).filter(i => providers.every(p => p?.intervals?.includes(i)))
  return <section className="stock-panel" aria-label="Equity settings">
    <h2>Equity data</h2>
    {e && <><strong>{e.symbols.join(', ')}</strong><p>{e.interval} · {e.start}{e.end && ' through ' + e.end}</p>
      {!!e.derive.length && <p>Roll up to {e.derive.join(', ')}</p>}{e.reconcileDaily && <p>Check against native daily bars</p>}</>}
    {providers.some(p => !p?.intervals) ? <p className="hint">Use Yahoo Finance or Alpaca for stock series.</p> :
      editing ? <SettingsForm key={JSON.stringify(e)} equity={e} choices={choices} cancel={() => setEditing(false)}
        onSave={params => { edit(withEquity(workflow, params)); setEditing(false) }} /> :
      <button type="button" className="button small" onClick={() => setEditing(true)}>{e ? 'Edit tickers and bars' : 'Set tickers and bars'}</button>}
  </section>
}

function SettingsForm({ equity: e, choices, cancel, onSave }: { equity?: Equity; choices: string[]; cancel: () => void; onSave: (e: Equity) => void }) {
  const [text, setText] = useState(e?.symbols.join(', ') ?? ''), [latest, setLatest] = useState(!e || e.start === 'latest')
  const [start, setStart] = useState(e && e.start !== 'latest' ? e.start : ''), [end, setEnd] = useState(e?.end ?? '')
  const [interval, setInterval] = useState(e?.interval ?? '5m'), [roll, setRoll] = useState(e?.derive.join(', ') ?? ''), [compare, setCompare] = useState(!!e?.reconcileDaily)
  const symbols = split(text.toUpperCase()), base = minutes(interval)
  const derive = base ? split(roll.toLowerCase() + (compare ? ' 1d' : '')) : []
  const issue = !symbols.length || symbols.length > 100 || symbols.some(s => !/^(?:[A-Z][A-Z0-9]{0,9}|\^GSPC)$/.test(s)) ? 'Enter up to 100 valid US tickers.' :
    !latest && (!start || end && start > end) ? 'Check the date range.' :
    !choices.includes(interval) ? 'Choose an interval offered by every source.' :
    derive.length > 6 || derive.some(i => i !== '1d' && (minutes(i) <= base || minutes(i) > 390 || minutes(i) % base)) ? 'Use up to six larger multiples of the input interval or 1d.' : ''
  return <form className="stock-panel" onSubmit={event => { event.preventDefault(); if (!issue) onSave({ symbols, interval, start: latest ? 'latest' : start,
    end: !latest && end ? end : null, derive, reconcileDaily: !!base && compare }) }}>
    <label className="form-field">Tickers<input value={text} onChange={event => setText(event.target.value)} placeholder="NVDA, AAPL, MSFT, ORCL" /></label>
    <label className="form-field">Input bars<select value={interval} onChange={event => setInterval(event.target.value)}>
      {!choices.includes(interval) && <option value={interval} disabled>{interval} · unavailable</option>}
      {choices.map(i => <option key={i}>{i}</option>)}</select></label>
    <label className="pick"><input type="checkbox" checked={latest} onChange={event => setLatest(event.target.checked)} />Latest session</label>
    {!latest && <><label className="form-field">Start date<input type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label className="form-field">Through (optional)<input type="date" min={start} value={end} onChange={event => setEnd(event.target.value)} /></label></>}
    {!!base && <><label className="form-field">Roll up locally (optional)<input placeholder="15m, 1h, 1d" value={roll} onChange={event => setRoll(event.target.value)} /></label>
      <label className="pick"><input type="checkbox" checked={compare} onChange={event => setCompare(event.target.checked)} />Compare with native daily bars</label></>}
    {issue && <p className="hint">{issue}</p>}
    <div className="button-row"><button className="button small primary" disabled={!!issue}>Apply settings</button><button className="button small" type="button" onClick={cancel}>Cancel</button></div>
  </form>
}

export function EquityApproval({ workflow, live, tests, receipt }: { workflow: Workflow; live: Provider[]; tests: Tests; receipt?: Receipt }) {
  const e = workflow.equity!, sources = workflow.components.filter(c => c.type === 'source')
  const ready = sources.flatMap(c => live.filter(p => p.id === c.provider && p.credential !== 'missing' && p.intervals))
  const skipped = sources.filter(c => !ready.some(p => p.id === c.provider))
  const n = e.symbols.length, times = n * (e.reconcileDaily ? 2 : 1), calls = times * ready.length
  const spend = times * ready.reduce((sum, p) => sum + Math.round(p.pricePerCall * 1e6), 0) / 1e6
  return <div className="stock-panel">
    <strong>{e.symbols.join(', ')} · {e.interval}</strong>
    <p>{e.start === 'latest' ? 'Latest session' : e.start}{e.end && ' through ' + e.end}{!!e.derive.length && ' → ' + e.derive.join(', ')}</p>
    {!!ready.length && <p>{ready.map(p => p.name + (p.id === 'alpaca' ? ' (IEX)' : '')).join(' · ')}</p>}
    {!!skipped.length && <p className="hint">Skipped until connected · {skipped.map(s => s.name).join(', ')}</p>}
    {e.reconcileDaily && <p className="hint">Includes a daily comparison for complete sessions.</p>}
    <button type="button" className="button small primary" disabled={!calls || tests.busy || tests.running || tests.rehearsing}
      onClick={() => void tests.start(n, calls, spend, undefined, receipt)}>
      {tests.running ? 'Running pipeline' : `Approve up to ${plural(calls, 'call')} · ${usd(spend)}`}
    </button>
  </div>
}

const fields = ['open', 'high', 'low', 'close', 'volume']

export function exportSeries(series: Series[]) {
  const rows = [['symbol', 'provider', 'kind', 'interval', 'timestamp', ...fields, 'status']]
  for (const s of series) {
    const add = (kind: string, interval: string, timestamp: string, values: Record<string, number | null>) =>
      rows.push([s.symbol, s.provider, kind, interval, timestamp, ...fields.map(k => String(values[k] ?? '')), s.outcome])
    for (const bar of s.bars) add('native', s.interval, bar.timestamp, bar.values)
    for (const [i, bars] of Object.entries(s.derived)) for (const bar of bars) add('derived', i, bar.timestamp, bar.values)
    for (const d of s.comparisons) {
      add('native', '1d', d.date, d.native)
      add('derived minus native', '1d', d.date, d.delta)
    }
  }
  return rows.map(row => row.join(',')).join('\n')
}

function Result({ series: s }: { series: Series }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><strong>{s.symbol}</strong> · {s.provider} · {s.bars.length} bars · {s.outcome.replaceAll('_', ' ')}</summary>
    {open && <div className="stock-panel">
      <p className="hint">{ms(s.latencyMs)}{s.dailyOutcome && ' · Daily check ' + s.dailyOutcome}</p>
      {s.warnings.map((w, i) => <p key={i} className="hint">{w}</p>)}
      {s.comparisons.map(d => <div key={d.date}>
        <p>{d.date} · Derived minus native</p>
        <dl className="figures">{fields.map(k => <div key={k}><dt>{k}</dt><dd>{d.delta[k].toLocaleString('en-US', { maximumFractionDigits: 5, signDisplay: 'exceptZero' })}</dd></div>)}</dl>
      </div>)}
      {!!s.bars.length && <Session bars={s.bars} symbol={s.symbol} interval={s.interval} />}
      {Object.entries(s.derived).map(([i, bars]) => <div key={i}><strong>Derived · {i}</strong><Session bars={bars} symbol={s.symbol} interval={i} /></div>)}
    </div>}
  </details>
}

export function EquityResults({ test }: { test: WorkflowTest }) {
  const series = test.series ?? []
  const checks = series.flatMap(s => s.comparisons)
  const discrepancies = checks.filter(c => fields.some(k => c.delta[k] !== 0))
  return <div className="stock-panel">
    <strong>{series.filter(s => s.outcome === 'usable').length} of {series.length} returned series usable</strong>
    {!!checks.length && <p>{discrepancies.length} of {checks.length} daily bars differ from native OHLCV. Expand a ticker to inspect the differences.</p>}
    {!!test.skipped?.length && <p>Skipped · {test.skipped.join(', ')}</p>}
    {series.map(s => <Result key={s.provider + s.symbol} series={s} />)}
    {series.some(s => s.bars.length) && <button type="button" className="button small" onClick={() => download('equity-bars.csv', exportSeries(series), 'text/csv')}>Download all bars as CSV</button>}
  </div>
}
