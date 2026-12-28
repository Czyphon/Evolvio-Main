import Link from 'next/link'
import { useRef, useState } from 'react'
import { z } from 'zod'
import { Session, TrialResult as Trial } from './Intraday.tsx'
import { ms, OUTCOME_TEXT, price } from '../format.ts'
import { Progress } from '../ui/Progress.tsx'
import type { Lookup } from './agent.ts'
import { messageOf } from './hooks.ts'
import { studioCall } from './Studio.tsx'

export type LookupState = { busy?: boolean; error?: string; result?: z.infer<typeof Trial> }

export function LookupCard({ request, state, onChange }: {
  request: Lookup; state?: LookupState; onChange?: (state: LookupState) => void
}) {
  const [local, setLocal] = useState<LookupState>({})
  const { busy, result, error } = state ?? local, update = onChange ?? setLocal, running = useRef(false)
  const { provider, name, title, mappingVersion, spendCap, inputs, needsKey } = request
  const latest = inputs.date === 'latest', day = result?.sessionDate ?? inputs.date
  const run = async () => {
    if (running.current || busy) return
    running.current = true
    update({ busy: true })
    try {
      const result = await studioCall('providers/' + provider + '/trial', Trial, { mappingVersion, inputs, spendCap, callCap: 1, receipt: request.receipt })
      update({ result })
    } catch (e) { update({ error: messageOf(e) }) }
    finally { running.current = false }
  }
  const success = result?.outcome === 'usable'
  const equity = provider === 'yahoo-finance' || provider === 'google-finance' || provider === 'alpaca'
  const source = provider === 'yahoo-finance' ? 'Yahoo Finance via yfinance' : name
  return <div className="act lookup-card">
    <strong>{title}</strong>
    <p>{source}{provider === 'alpaca' ? ' · IEX' : inputs.interval ? ' · Exchange time' : latest ? ' · Latest daily bar' : inputs.symbol === '^GSPC' ? ' · ' + day : ''}</p>
    {busy ? <Progress label={'Fetching data from ' + source} detail="Waiting for the provider to respond" /> :
      result ? <>
        <Progress active={false} label={success ? 'Lookup complete' : OUTCOME_TEXT[result.outcome]} done={1} total={1}
          detail={`1 lookup · ${ms(result.latencyMs)} · ${price(result.cost)}`} />
        {equity && day && <p>Trading date · {day}</p>}
        {!!result.bars?.length && result.interval && <Session bars={result.bars} interval={result.interval} symbol={inputs.symbol} />}
        <dl>{Object.entries(result.values).map(([k, v]) => <div key={k}><dt>{k}</dt>
          <dd>{typeof v === 'number' ? v.toLocaleString('en-US', equity && k !== 'volume' ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 8 }) : v ?? 'Missing'}</dd></div>)}</dl>
        {result.warning && <p role="alert">{result.warning}</p>}
        {!success && !result.warning && <p role="alert">{result.outcome === 'no_match' ? 'No data matched. Check the input or try another date.' :
          result.outcome === 'rate_limited' ? 'The provider reached its rate limit. Wait before trying again.' :
          'The provider did not return a usable result. Check the inputs and provider settings.'}</p>}
      </> : <p role="status">{error ? 'Lookup stopped' : needsKey ? 'Waiting for a provider key' : 'Waiting for your approval'}</p>}
    {error && <p role="alert">{error}</p>}
    {latest && <p className="hint">The latest {inputs.interval ?? 'daily'} bar may be delayed or still in progress. {inputs.symbol === '^GSPC' && 'The index is quoted in points.'}</p>}
    {needsKey ? <Link href="/app/providers" className="button small">Set up {name}</Link> :
      <button type="button" className="button small primary" disabled={busy} onClick={run}>
        {busy ? 'Fetching…' : (result || error ? 'Run again' : 'Approve 1 lookup') + ' · ' + price(spendCap)}
      </button>}
  </div>
}
