'use client'
import type { Provider, Rate, Run } from '../backend/contract.ts'
import { num, pct, plural, share, usd } from '../format.ts'
import { Failure } from '../ui/bits.tsx'
import { useAction, useWorkspace } from './hooks.ts'

/** What an API's numbers rest on: a benchmark on the same inputs as everything else, or someone's own estimate. */
export function ApiEvidence({ provider, inputs, usable, running, ended, runId, estimate, onEstimate, onStarted, simulated }: {
  provider: Provider
  /** How many calls a benchmark takes. */
  inputs: number
  usable?: Rate
  running: Run | null
  /** The last attempt, when it stopped without finishing. */
  ended?: Run | null
  /** The finished run it would join. Without one it is benchmarked by itself. */
  runId?: string
  /** Set while the estimate counts. */
  estimate?: number
  onEstimate: (passes?: number) => void
  onStarted: (run: Run) => void
  /** Real services can't join made-up results. */
  simulated?: boolean
}) {
  const { backend } = useWorkspace(), { busy, error, act } = useAction('Updating the provider benchmark'), most = Math.round(provider.pricePerCall * 1e6) * inputs / 1e6
  const own = (r?: Run | null) => r?.progress.providers[0]?.providerId === provider.id, now = own(running) ? running : null, failed = !now && !usable && own(ended) && ended!.status !== 'done' ? ended : null
  const start = () => act(async () => onStarted(runId ? await backend.addToRun(runId, provider.id, most, inputs) : await backend.benchmarkAlone(provider.id, most, inputs)))
  return (
    <div className="evidence">
      {now ? (
        <>
          <p role="status">Benchmarking. {num(now.progress.callsDone)} of {num(now.progress.callsTotal)} calls, {usd(now.progress.spend)} spent.</p>
          {now.progress.activity && <p className="hint">{now.progress.activity}</p>}
          <div className="meter" role="progressbar" aria-label={`Benchmarking ${provider.name}`} aria-valuemin={0} aria-valuemax={now.progress.callsTotal} aria-valuenow={now.progress.callsDone}><b style={{ width: pct(now.progress.callsDone / Math.max(1, now.progress.callsTotal)) }} /></div>
          <button type="button" className="button small" disabled={busy} onClick={() => act(async () => { await backend.cancelRun(now.id) })}>Stop</button>
        </>
      ) : usable ? (
        <>
          <p>Benchmarked on {num(usable.of)} inputs. {pct(share(usable))} usable.</p>
          <label className="pick"><input type="checkbox" checked={estimate !== undefined} onChange={(e) => onEstimate(e.target.checked ? Math.round(share(usable) * 100) / 100 : undefined)} />Ignore this benchmark</label>
        </>
      ) : (
        <>
          {failed && <p><strong>{failed.status === 'failed' ? failed.error : 'The last benchmark stopped before it finished, so it doesn’t count.'}</strong></p>}
          <p>{provider.name} hasn’t been benchmarked{runId ? ' on these inputs' : ''}.</p>
          {!simulated && <button type="button" className="button small primary" disabled={busy || !!running || provider.credential === 'missing'} onClick={start}>{busy ? 'Starting' : `Approve ${plural(inputs, 'call')}, at most ${usd(most)}`}</button>}
          <p className="hint">{simulated ? 'These results are simulated, so a real service can’t be compared with them.' : provider.credential === 'missing' ? 'It needs a key first. Add one under Providers.' : running ? 'Another service is being benchmarked right now.' : runId ? 'It gets exactly the inputs the others had, so the comparison is fair. Your finished run stays as it is.' : 'It gets ordinary public inputs. Services you benchmark next get the same ones.'}</p>
          {estimate === undefined && <button type="button" className="button small" onClick={() => onEstimate(0.9)}>Skip it and use an estimate</button>}
        </>
      )}
      {estimate !== undefined && !now && (
        <label className="slider"><span>My estimate of answers that pass <output>{pct(estimate, 0)}</output></span>
          <input type="range" min="0" max="100" step="1" value={Math.round(estimate * 100)} style={{ '--at': pct(estimate) } as React.CSSProperties} onChange={(e) => onEstimate(Number(e.target.value) / 100)} aria-valuetext={pct(estimate, 0)} /></label>
      )}
      {error && <Failure message={error} />}
    </div>
  )
}
