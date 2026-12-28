import { z } from 'zod'
import { Observation } from '../backend/contract.ts'
import { download } from '../exports.ts'

const Candle = z.object({ timestamp: z.string(), values: z.record(z.string(), z.number().nullable()) })
export const TrialResult = Observation.extend({ warning: z.string().optional(), sessionDate: z.string().optional(), interval: z.string().optional(), bars: z.array(Candle).optional() })

export function Session({ bars, interval, symbol }: { bars: z.infer<typeof Candle>[]; interval: string; symbol: string }) {
  const clock = (value: string) => /(?:d|wk|mo)$/.test(interval) ? value.slice(0, 10) :
    bars[0].timestamp.slice(0, 10) === bars.at(-1)!.timestamp.slice(0, 10) ? value.slice(11, 16) : value.slice(0, 16).replace('T', ' ')
  const fields = ['open', 'high', 'low', 'close', 'volume'].filter(k => k in bars[0].values)
  const closes = bars.map((bar, i) => ({ i, close: bar.values.close })).filter((p): p is { i: number; close: number } => p.close != null)
  const min = Math.min(...closes.map(c => c.close)), max = Math.max(...closes.map(c => c.close))
  const csv = () => download(`${symbol}-${bars[0].timestamp.slice(0, 10)}-${interval}.csv`,
    [['timestamp', ...fields], ...bars.map(b => [b.timestamp, ...fields.map(k => b.values[k])])].map(r => r.join(',')).join('\n'), 'text/csv')
  return <div className="bar-series">
    <p>{bars.length} × {interval} bars · Exchange time</p>
    {closes.length > 1 && <svg role="img" aria-label={`${/(?:d|wk|mo)$/.test(interval) ? interval : 'Intraday'} closes from ${min.toFixed(2)} to ${max.toFixed(2)}`} viewBox="0 0 300 84">
      <polyline points={closes.map(p => `${2 + 296 * p.i / (bars.length - 1)},${max === min ? 42 : 80 - 76 * (p.close - min) / (max - min)}`).join(' ')} stroke="currentColor" strokeWidth="1.5" fill="none" />
    </svg>}
    <div className="bar-times"><span>{clock(bars[0].timestamp)}</span><span>{clock(bars.at(-1)!.timestamp)}</span></div>
    <details><summary>View all bars</summary>
      <div className="bar-table"><table><thead><tr><th>Time</th>{fields.map(k => <th key={k}>{k}</th>)}</tr></thead>
        <tbody>{bars.map(bar => <tr key={bar.timestamp}><th>{clock(bar.timestamp)}</th>
          {fields.map(k => <td key={k}>{bar.values[k]?.toLocaleString('en-US', { maximumFractionDigits: 5 }) ?? '—'}</td>)}
        </tr>)}</tbody></table></div>
    </details>
    <button type="button" className="button small" onClick={csv}>Download CSV</button>
    <strong>Last bar · {clock(bars.at(-1)!.timestamp)}</strong>
  </div>
}
