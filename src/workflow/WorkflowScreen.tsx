'use client'

import { ArrowRight, Download, GitBranch, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import type { Evaluation, Run } from '../backend/contract.ts'
import { download } from '../exports.ts'
import { num, pct } from '../format.ts'
import { Block, Failure, Loading } from '../ui/bits.tsx'
import { messageOf, useWorkspace } from '../workspace/hooks.ts'
import { WorkflowCredentials } from '../workspace/SourceGraph.tsx'
import { Draft, listCatalog, quoteWorkflow, suggestWorkflow, type BenchmarkDraft, type CatalogEntry, type EquityDraft, type FxDraft, type Quote, type Suggestions } from './contract.ts'
import { WorkflowCanvas, useGraphLayout } from './WorkflowCanvas.tsx'
import { connections, graphHint } from './connections.ts'
import type { ReuseDraft } from './contract.ts'

const sources = {
  news: { gnews: 'GNews', 'the-news-api': 'The News API', newsapi: 'NewsAPI' },
  definitions: { 'dictionary-dev': 'DictionaryAPI.dev', 'free-dictionary': 'FreeDictionaryAPI.com' },
  weather: { 'open-meteo': 'Open-Meteo', weatherapi: 'WeatherAPI', openweather: 'OpenWeather' },
  papers: { crossref: 'Crossref', openalex: 'OpenAlex' },
  books: { 'open-library': 'Open Library', 'google-books': 'Google Books' },
}
function reuse(domain: ReuseDraft['domain']): ReuseDraft {
  const [source, alternative] = Object.keys(sources[domain])
  const free = domain === 'news' || domain === 'definitions'
  return { kind: 'reuse', domain, source, alternative, shared: false, inputs: free ? 20 : 1000, unitMicros: free ? 0 : 500, otherMicros: free ? 0 : 800, transformMicros: free ? 0 : 10 }
}

const EQUITY: EquityDraft = {
  kind: 'equity', symbols: 10, sessions: 20, unitMicros: 2_000,
  five: true, thirty: 'native', daily: 'native',
  fiveProvider: 'alpaca', thirtyProvider: 'alpaca', dailyProvider: 'alpha-vantage',
}
const FX: FxDraft = { kind: 'fx', dates: 20, primary: 'ecb', fallback: false, failurePercent: 8 }
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
const money = (micros: number) => currency.format(micros / 1_000_000)
const ACCESS = { public: 'Public', free_key: 'Free account', fixture_only: 'Fixture only' }
const ALTERNATIVES: Record<string, string> = {
  alpaca: 'Try Twelve Data for matching listings, feeds and sessions. Alpha Vantage can cover eligible daily outputs.',
  'twelve-data': 'Try Alpaca for supported US equity history and Alpha Vantage for eligible recent daily bars.',
  'alpha-vantage': 'Try compatible daily data or validated daily rollups from Alpaca or Twelve Data.',
  ecb: 'Frankfurter can deliver the same fixing. They share the ECB publication.',
  frankfurter: 'The direct ECB endpoint can supply the same fixing.',
  'sec-edgar': 'Join filing facts to price bars using entity and filing availability time.',
  'yahoo-finance': 'Use yfinance for unadjusted daily bars in development. Cross-check close prices against Google Finance on recent sessions.',
  'google-finance': 'Google Finance offers a recent chart price through SerpApi. For full OHLCV fields compare with yfinance or an eligible daily-bar provider.',
}

export function WorkflowScreen() {
  const [recipe, setRecipe] = useState<Draft>(EQUITY)
  return (
    <div className="page wide-page workflow-page">
      <h1>Workflow planner</h1>
      <p>Connect data sources and outputs. Compare calls, cost and coverage before exporting a plan.</p>
      <div className="tabs workflow-tabs" aria-label="Workflow templates">
        <button type="button" aria-pressed={recipe.kind === 'equity'} onClick={() => setRecipe(EQUITY)}>Equity bars</button>
        <button type="button" aria-pressed={recipe.kind === 'fx'} onClick={() => setRecipe(FX)}>FX delivery</button>
        {(['news','definitions','weather','papers','books'] as const).map(domain => <button type="button" key={domain}
          aria-pressed={recipe.kind === 'reuse' && recipe.domain === domain}
          onClick={() => setRecipe(reuse(domain))}>{{ news: 'News', definitions: 'Definitions', weather: 'Weather', papers: 'Research', books: 'Books' }[domain]}</button>)}
      </div>
      <Planner key={recipe.kind === 'reuse' ? recipe.domain : recipe.kind} initial={recipe} />
      {recipe.kind !== 'reuse' && <FinanceCatalog />}
    </div>
  )
}

export function EvaluationWorkflow({ evaluation, run }: { evaluation: Evaluation; run: Run | null }) {
  const benchmark = run?.status === 'done' ? run.benchmark : null
  if (!run || !benchmark?.inputs || benchmark.providers.length < 2) {
    return (
      <div className="document broad">
        <p>Finish a matched benchmark to price a workflow with its evidence.</p>
        <p><Link className="button small" href="/app/workflows">Try a finance template <ArrowRight /></Link></p>
      </div>
    )
  }
  const providers = benchmark.providers.map((provider) => ({
    id: provider.providerId,
    name: evaluation.spec.providers.find((entry) => entry.id === provider.providerId)?.name ?? provider.providerId,
    passed: provider.coverage.count,
    usable: provider.usable.count,
    calls: provider.calls,
    spendMicros: Math.round(provider.spend * 1_000_000),
  }))
  const initial: BenchmarkDraft = {
    kind: 'benchmark',
    runId: run.id,
    inputs: Math.min(10_000_000, Math.max(1, evaluation.spec.monthlyInputs)),
    sampleSize: benchmark.inputs,
    providers,
    recovery: benchmark.recovery.map(({ first, then, usable, calls, spendMicros }) => ({ first, then, usable: usable.count, calls, spendMicros })),
    primary: providers[0].id,
    fallback: null,
  }
  return (
    <div className="document broad">
      <h2 className="head">Plan a workflow</h2>
      <p className="hint">Price a primary provider and a fallback using this run's {benchmark.provenance === 'sample' ? 'sample' : 'measured'} evidence.</p>
      <Planner key={run.id} initial={initial} />
      <Block title="Where each API helps">
        <ul className="workflow-options">{benchmark.providers.map((m, index) => {
          const pair = benchmark.recovery.filter(r => r.first === m.providerId && r.usable.of)
            .sort((a,b) => b.usable.count - a.usable.count)[0]
          const backup = providers.find(p => p.id === pair?.then)
          return <li key={m.providerId}><div><h3>{providers[index].name}</h3>
            <p>{m.usable.count} of {benchmark.inputs} usable · {m.p95Ms ?? 'Unknown'} ms p95 · {m.costPerUsable === null ? 'No usable results' : money(m.costPerUsable * 1e6) + ' per usable result'}</p>
            <p>{pair && backup ? `${backup.name} recovered ${pair.usable.count} of ${pair.usable.of} failed checks.` : 'No observed failures to estimate recovery.'}</p>
            <p className="hint">{ALTERNATIVES[m.providerId] ?? m.fields.map(f => f.fieldId + ' filled on ' + f.filled.count + '/' + f.filled.of).join(' · ')}</p>
          </div></li>
        })}</ul>
        <Link className="button small" href="/app/workflows">Explore shared requests and derived outputs</Link>
      </Block>
    </div>
  )
}

function readPlan(key: string, initial: Draft) {
  const hasScope = (value: Draft) => value.kind === initial.kind &&
    (value.kind !== 'benchmark' || (initial.kind === 'benchmark' && initial.runId === value.runId))
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '{}')
    const draft = Draft.safeParse(saved.draft), baseline = Draft.safeParse(saved.baseline)
    return {
      draft: draft.success && hasScope(draft.data) ? draft.data : initial,
      baseline: baseline.success && hasScope(baseline.data) ? baseline.data : null,
    }
  } catch {
    return { draft: initial, baseline: null }
  }
}

function Planner({ initial }: { initial: Draft }) {
  const key = 'evolvio.workflow.' + (initial.kind === 'benchmark' ? initial.runId : initial.kind === 'reuse' ? initial.domain : initial.kind)
  const [plan, setPlan] = useState(() => readPlan(key, initial))
  const layout = useGraphLayout(key)
  const { draft, baseline } = plan
  const [quote, setQuote] = useState<Quote>()
  const [quotedPlan, setQuotedPlan] = useState<typeof plan>()
  const [problem, setProblem] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [proposal, setProposal] = useState<BenchmarkDraft>()

  useEffect(() => {
    if (initial.kind !== 'benchmark') return
    const params = new URLSearchParams(window.location.search)
    const primary = params.get('primary'), fallback = params.get('fallback') || null
    const inputs = Number(params.get('inputs'))
    if (!primary || !initial.providers.some(p => p.id === primary) || inputs !== initial.inputs) return
    if (fallback && !initial.recovery.some(r => r.first === primary && r.then === fallback)) return
    setProposal({ ...initial, primary, fallback })
  }, [key])

  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(plan)) } catch { /* Storage may be disabled. */ }
    const stop = new AbortController()
    setProblem(undefined)
    const timer = setTimeout(() => {
      quoteWorkflow(plan.draft, plan.baseline, stop.signal).then((next) => {
        if (stop.signal.aborted) return
        setQuote(next)
        setQuotedPlan(plan)
      }, (error) => { if (!stop.signal.aborted) setProblem(messageOf(error)) })
    }, 130)
    return () => { stop.abort(); clearTimeout(timer) }
  }, [key, plan, attempt])

  function edit(next: Draft) {
    setPlan(({ draft: previous, baseline: saved }) => {
      const outputsChanged = previous.kind === 'equity' && next.kind === 'equity' && (
        previous.five !== next.five || (previous.thirty === 'off') !== (next.thirty === 'off') ||
        (previous.daily === 'off') !== (next.daily === 'off') ||
        (next.daily !== 'off' && (previous.dailyProvider === 'google-finance') !== (next.dailyProvider === 'google-finance'))
      )
      return { draft: next, baseline: outputsChanged ? null : saved }
    })
  }

  const routes = connections(draft)

  const current = quote?.current
  const syncing = quotedPlan !== plan && !problem
  const difference = quote ? quote.current.totalMicros - quote.baseline.totalMicros : 0
  function exportPlan() {
    if (!quote || quotedPlan !== plan) return
    download('evolvio-workflow.json', JSON.stringify({
      schemaVersion: 1, draft, graph: { nodes: quote.current.nodes, edges: quote.current.edges, positions: layout.positions }, estimate: quote,
    }, null, 2), 'application/json')
  }

  return (
    <div className="workflow">
      {proposal && <div className="boxed stack">
        <h3>Review the assistant’s workflow</h3>
        <p>{proposal.providers.find(p => p.id === proposal.primary)?.name}
          {proposal.fallback ? ' → ' + proposal.providers.find(p => p.id === proposal.fallback)?.name : ' alone'} · {num(proposal.inputs)} inputs per month</p>
        <div className="button-row">
          <button className="button small primary" onClick={() => { edit(proposal); setProposal(undefined) }}>Apply to graph</button>
          <button className="button small" onClick={() => setProposal(undefined)}>Keep current graph</button>
        </div>
      </div>}
      {draft.kind === 'equity' && <div className="chips" aria-label="Equity wiring presets">
        <button type="button" onClick={() => edit({ ...draft, five: true, thirty: 'native', daily: 'native' })}>Fetch separately</button>
        <button type="button" onClick={() => edit({ ...draft, five: true, thirty: 'rollup', daily: 'rollup' })}>Share 5 min fetch</button>
        <button type="button" onClick={() => edit({ ...draft, five: false, thirty: 'off', daily: 'native' })}>Daily only</button>
      </div>}
      <div className="workflow-board">
        <section className="workflow-canvas" aria-label="Data flow">
          <header><h2 className="head"><GitBranch /> Data flow</h2>{syncing && <span role="status" className="hint">Repricing</span>}</header>
          {problem && <Failure message={problem} onRetry={() => setAttempt((n) => n + 1)} />}
          {current ? <WorkflowCanvas estimate={current} layout={layout} hint={graphHint(draft)}
            targets={id => Object.keys(routes[id] ?? {})}
            onConnect={(from, to) => { if (routes[from]?.[to]) edit(routes[from][to]) }}
            ports={draft.kind === 'equity' ? (node) => node.kind === 'output' ? <EquityPort draft={draft} node={node} onEdit={edit} /> : null : undefined} />
            : !problem && <Loading what="the workflow" />}
        </section>
        <section className="workflow-cost" aria-labelledby="workflow-cost">
          <h2 className="head" id="workflow-cost">Estimate</h2>
          <div aria-live="polite" aria-atomic="true">
            <strong className="workflow-total">{current ? money(current.totalMicros) : '—'}</strong>
            <p className="hint">{draft.kind === 'benchmark' ? 'Per projected month' : 'Per run'}</p>
            {difference !== 0 && <p className="hint">{money(Math.abs(difference))} {difference < 0 ? 'below' : 'above'} the baseline</p>}
            {quote && <dl className="props workflow-props">
              <div><dt>API requests</dt><dd>{num(quote.current.calls)}</dd></div>
              <div><dt>Request ceiling</dt><dd>{num(quote.current.callLimit)}</dd></div>
              <div><dt>Baseline cost</dt><dd>{money(quote.baseline.totalMicros)}</dd></div>
              <div><dt>Baseline requests</dt><dd>{num(quote.baseline.calls)}</dd></div>
              {quote.current.transformMicros > 0 && <div><dt>Transform cost</dt><dd>{money(quote.current.transformMicros)}</dd></div>}
              {quote.current.usable !== null && <div><dt>Usable</dt><dd>{pct(quote.current.usable)}</dd></div>}
            </dl>}
          </div>
          {current && <p className="hint">{current.note}</p>}
          <div className="button-row">
            <button className="button small" type="button" disabled={syncing || !!problem}
              onClick={() => setPlan({ draft, baseline: draft })}>Save baseline</button>
            {baseline && <button className="button small" type="button" onClick={() => setPlan({ draft, baseline: null })}>Reset baseline</button>}
          </div>
        </section>
      </div>
      <WorkflowSettings draft={draft} onEdit={edit} />
      <SuggestionPanel draft={draft} onApply={edit} />
      <div className="button-row">
        <button className="button small" type="button" onClick={exportPlan} disabled={!current || syncing || !!problem}><Download /> Export workflow</button>
      </div>
    </div>
  )
}

function EquityPort({ draft, node, onEdit }: {
  draft: EquityDraft
  node: Quote['current']['nodes'][number]
  onEdit: (draft: Draft) => void
}): ReactNode {
  if (node.id === 'five') return <label className="pick"><input type="checkbox" checked={draft.five}
    onChange={(event) => onEdit({ ...draft, five: event.target.checked })} />Include 5 min</label>
  const key = node.id
  if (key !== 'thirty' && key !== 'daily') return null
  return <select aria-label={node.label + ' source'} value={draft[key]}
    onChange={(event) => onEdit({ ...draft, [key]: event.target.value })}>
    <option value="native">{key === 'daily' && draft.dailyProvider === 'google-finance' ? 'Chart price' : 'Native bars'}</option>
    <option value="rollup">Roll up 5 min</option>
    <option value="off">Exclude output</option>
  </select>
}

function NumberField({ name, value, min, max, step = 1, onChange }: {
  name: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  return (
    <label className="form-field">{name}<input type="number" min={min} max={max} step={step} value={text}
      onChange={(event) => {
        const input = event.currentTarget
        setText(input.value)
        if (input.value !== '' && input.validity.valid) onChange(input.valueAsNumber)
      }} onBlur={() => setText(String(value))} /></label>
  )
}

function EquityProvider({ name, value, daily, onChange }: {
  name: string; value: string; daily?: boolean; onChange: (id: string) => void
}) {
  return (
    <label className="form-field">{name}<select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="alpaca">Alpaca Market Data</option><option value="twelve-data">Twelve Data</option>
      {daily && <>
        <option value="alpha-vantage">Alpha Vantage</option>
        <option value="yahoo-finance">Yahoo Finance via yfinance</option>
        <option value="google-finance">Google Finance via SerpApi · Close only</option>
      </>}
    </select></label>
  )
}

function WorkflowSettings({ draft, onEdit }: { draft: Draft; onEdit: (draft: Draft) => void }) {
  const { connection } = useWorkspace()
  const selected = draft.kind === 'equity' ? [
    draft.five || draft.daily === 'rollup' || draft.thirty === 'rollup' ? draft.fiveProvider : '',
    draft.thirty === 'native' ? draft.thirtyProvider : '',
    draft.daily === 'native' ? draft.dailyProvider : '',
  ] : draft.kind === 'reuse' ? [draft.source, draft.shared ? '' : draft.alternative] : []
  return (
    <Block title="Workload and sources">
      {draft.kind === 'equity' ? (
        <div className="form-grid three">
          <NumberField name="Symbols" value={draft.symbols} min={1} max={10_000} onChange={(symbols) => onEdit({ ...draft, symbols })} />
          <NumberField name="Full sessions" value={draft.sessions} min={1} max={1_000} onChange={(sessions) => onEdit({ ...draft, sessions })} />
          <NumberField name="USD per 1,000 requests" value={draft.unitMicros / 1_000} min={0} max={10_000} step={0.01}
            onChange={(rate) => onEdit({ ...draft, unitMicros: Math.round(rate * 1_000) })} />
          <EquityProvider name="5 min API" value={draft.fiveProvider} onChange={(id) => onEdit({ ...draft, fiveProvider: id as EquityDraft['fiveProvider'] })} />
          <EquityProvider name="30 min API" value={draft.thirtyProvider} onChange={(id) => onEdit({ ...draft, thirtyProvider: id as EquityDraft['thirtyProvider'] })} />
          <EquityProvider name="Daily API" value={draft.dailyProvider} daily onChange={(id) => onEdit({ ...draft, dailyProvider: id as EquityDraft['dailyProvider'] })} />
        </div>
      ) : draft.kind === 'reuse' ? (
        <div className="form-grid three">
          <NumberField name="Inputs" value={draft.inputs} min={1} max={1_000_000} onChange={inputs => onEdit({ ...draft, inputs })} />
          {(['source', 'alternative'] as const).map(key => <label className="form-field" key={key}>{key === 'source' ? 'Primary API' : 'Second API'}
            <select value={draft[key]} onChange={e => onEdit({ ...draft, [key]: e.target.value })}>
              {Object.entries(sources[draft.domain]).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>)}
          {(['unitMicros','otherMicros','transformMicros'] as const).map(key => <NumberField key={key}
            name={{unitMicros:'Primary', otherMicros:'Second API', transformMicros:'Local work'}[key] + ' USD per 1,000'}
            value={draft[key]/1000} min={0} max={10000} step={0.001} onChange={price => onEdit({ ...draft, [key]: Math.round(price * 1000) })} />)}
          <label className="pick wide"><input type="checkbox" checked={draft.shared} onChange={e => onEdit({ ...draft, shared:e.target.checked })} />Derive both outputs from the first response</label>
        </div>
      ) : draft.kind === 'fx' ? (
        <div className="form-grid three">
          <NumberField name="Publication dates" value={draft.dates} min={1} max={10_000} onChange={(dates) => onEdit({ ...draft, dates })} />
          <label className="form-field">Primary API<select value={draft.primary} onChange={(event) => onEdit({ ...draft, primary: event.target.value as FxDraft['primary'] })}>
            <option value="ecb">European Central Bank</option><option value="frankfurter">Frankfurter</option>
          </select></label>
          <NumberField name="Assumed delivery failures (%)" value={draft.failurePercent} min={0} max={100}
            onChange={(failurePercent) => onEdit({ ...draft, failurePercent })} />
          <label className="pick wide"><input type="checkbox" checked={draft.fallback} onChange={(event) => onEdit({ ...draft, fallback: event.target.checked })} />Try the other endpoint when delivery fails</label>
        </div>
      ) : (
        <div className="form-grid three">
          <NumberField name="Inputs per month" value={draft.inputs} min={1} max={10_000_000} onChange={(inputs) => onEdit({ ...draft, inputs })} />
          <label className="form-field">Primary provider<select value={draft.primary} onChange={(event) => onEdit({ ...draft, primary: event.target.value, fallback: null })}>
            {draft.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select></label>
          <label className="form-field">Fallback provider<select value={draft.fallback ?? ''} onChange={(event) => onEdit({ ...draft, fallback: event.target.value || null })}>
            <option value="">Use the primary alone</option>
            {draft.providers.filter((provider) => draft.recovery.some((pair) => pair.first === draft.primary && pair.then === provider.id))
              .map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select></label>
        </div>
      )}
      {connection.kind === 'studio' && selected.length > 0 && <WorkflowCredentials ids={selected} />}
    </Block>
  )
}

function SuggestionPanel({ draft, onApply }: { draft: Draft; onApply: (draft: Draft) => void }) {
  const [goal, setGoal] = useState('')
  const [result, setResult] = useState<{ draft: Draft; suggestions: Suggestions }>()
  const [error, setError] = useState('')
  const [request, setRequest] = useState<AbortController>()
  useEffect(() => () => request?.abort(), [request])
  const suggestions = result?.draft === draft ? result.suggestions : null

  async function ask() {
    const stop = new AbortController()
    setRequest(stop)
    setError('')
    try {
      const next = await suggestWorkflow(draft, goal, stop.signal)
      if (!stop.signal.aborted) setResult({ draft, suggestions: next })
    } catch (failure) {
      if (!stop.signal.aborted) setError(messageOf(failure))
    } finally {
      if (!stop.signal.aborted) setRequest(undefined)
    }
  }

  return (
    <Block title="Workflow assistant">
      <form className="workflow-ask" onSubmit={(event) => { event.preventDefault(); void ask() }}>
        <label className="form-field" htmlFor="workflow-goal">What should this workflow optimize?</label>
        <input id="workflow-goal" placeholder="For example, stay within the daily call allowance" value={goal} maxLength={400}
          onChange={(event) => setGoal(event.target.value)} />
        <button className="button primary small" disabled={!!request}><Sparkles />{request ? 'Evaluating edits' : 'Suggest edits'}</button>
      </form>
      {error && <Failure message={error} />}
      {suggestions && <div aria-live="polite">
        <p className="hint">{suggestions.rankedBy === 'groq' ? 'Ranked by Groq and priced by the workflow engine.' : 'Priced and ranked by the workflow engine.'}</p>
        {suggestions.proposals.length === 0 && <p>This draft has no alternate wiring in the demo.</p>}
        <ul className="workflow-options">
          {suggestions.proposals.map((option) => <li key={option.id}>
            <div><h3>{option.title}</h3><p className="hint">{option.reason}</p>
              <p>{num(option.calls)} requests · {money(option.totalMicros)}{option.usable !== null && ' · ' + pct(option.usable) + ' usable'}</p></div>
            <button className="button small" type="button" onClick={() => onApply(option.draft)}>Apply edit</button>
          </li>)}
        </ul>
      </div>}
    </Block>
  )
}

function FinanceCatalog() {
  const [providers, setProviders] = useState<CatalogEntry[]>()
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    const stop = new AbortController()
    listCatalog(stop.signal).then((data) => setProviders(data.providers),
      (error) => { if (!stop.signal.aborted) setProblem(messageOf(error)) })
    return () => stop.abort()
  }, [])
  return (
    <Block title="Finance APIs and alternatives">
      {problem ? <Failure message={problem} /> : providers ? <ul className="workflow-options">
        {providers.filter(p => p.id in ALTERNATIVES).map((provider) => <li key={provider.id}>
          <div><h3><a href={provider.documentation_url} target="_blank" rel="noreferrer">{provider.name}</a></h3>
            <p className="hint">{provider.notes}</p><p>{ALTERNATIVES[provider.id]}</p></div>
          <span className="tag plain">{ACCESS[provider.access]}</span>
        </li>)}
      </ul> : <Loading what="the catalog" />}
    </Block>
  )
}
