'use client'
import { ArrowDown, ArrowUp, Columns3, Plus, Rows3 } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { z } from 'zod'
import { studioCall } from './Studio.tsx'
import { useAgent } from './AgentDock.tsx'
import { Bar } from './Bar.tsx'
import { useState } from 'react'
import type { EvaluationSummary, Result } from '../backend/contract.ts'
import { day, num, plural, RESULT_TEXT, usd } from '../format.ts'
import { Bullet, Failure, Loading, StatusIcon } from '../ui/bits.tsx'
import { useAction, useLoad, useProject, useWorkspace } from './hooks.ts'

const GROUPS: { name: string; of: Result[] }[] = [
  { name: 'Waiting on you', of: ['route_found', 'untested', 'ready', 'running'] },
  { name: 'Tested', of: ['holds', 'missed'] },
  { name: 'No route', of: ['no_route', 'not_enough_data', 'stopped', 'failed'] },
]
const SORT = {
  name: (e: EvaluationSummary) => e.name.toLowerCase(),
  createdAt: (e: EvaluationSummary) => e.createdAt,
  spend: (e: EvaluationSummary) => (e.spend ?? -1),
}
type Key = keyof typeof SORT
const linkTo = (e: EvaluationSummary) => `/app/evaluations/${e.id}`

export function List() {
  const router = useRouter(), sample = useAction('Opening an example evaluation'), agent = useAgent()
  const project = useProject(), { changes, connection, connect } = useWorkspace()
  const { data, error, retry } = useLoad(`list/${changes}`, (b, signal) => b.listEvaluations(project, signal))
  const [view, setView] = useState<'table' | 'board'>('table')
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<string>()
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: 'createdAt', down: true })
  const inGroup = (e: EvaluationSummary, name?: string) => !name || GROUPS.find((g) => g.name === name)!.of.includes(e.result)
  const matches = data?.filter((e) => inGroup(e, group) && e.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => { const x = SORT[sort.key](a), y = SORT[sort.key](b); return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1) })
  const head = (key: Key, name: string, numeric = false) => (
    <th scope="col" className={numeric ? 'n' : undefined} aria-sort={sort.key === key ? (sort.down ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key !== 'name' })}>{name}{sort.key === key && (sort.down ? <ArrowDown aria-hidden /> : <ArrowUp aria-hidden />)}</button>
    </th>
  )
  const bullets = (e: EvaluationSummary) => { const names = e.providers.map((p) => p.name).join(', '); return <span className="bullets" role="img" aria-label={names} title={names}>{e.providers.map((p, slot) => <Bullet key={p.id} slot={slot} />)}</span> }
  return (
    <>
      <Bar title="Evaluations"><Link className="button primary" href="/app/new"><Plus aria-hidden />New evaluation</Link></Bar>
      <div className="page">
        {error && <Failure message={error} onRetry={retry} />}
        {!data && !error && <Loading what="evaluations" />}
        {data?.length === 0 && (
          <div className="empty">
            <h2>Nothing here yet</h2>
            <p>An evaluation sends the same inputs to your selected services, then finds the cheapest order to call them in that is still good enough.</p>
            <div className="button-row"><Link className="button primary" href="/app/new">Set one up</Link>{agent && connection.kind === 'studio' && <button type="button" className="button" onClick={() => agent.setOpen(true)}>Ask the agent to plan it</button>}</div>
          </div>
        )}
        {data && data.length > 0 && matches && (
          <>
            <div className="view-bar">
              <div className="chips" role="group" aria-label="Filter">
                <button type="button" aria-pressed={!group} onClick={() => setGroup(undefined)}>All <span>{data.length}</span></button>
                {GROUPS.map((g) => <button key={g.name} type="button" aria-pressed={group === g.name} onClick={() => setGroup(g.name)}>{g.name} <span>{data.filter((e) => inGroup(e, g.name)).length}</span></button>)}
              </div>
              <div className="button-row">
                <label className="search"><span className="sr-only">Find an evaluation</span><input type="search" placeholder="Find by name" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
                <div className="segments" role="group" aria-label="View">
                  <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}><Rows3 aria-hidden />Table</button>
                  <button type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}><Columns3 aria-hidden />Board</button>
                </div>
              </div>
            </div>
            <p className="sr-only" role="status">{matches.length} shown</p>
            {matches.length === 0 && <div className="empty"><p>No evaluations match.</p><button type="button" className="button" onClick={() => { setSearch(''); setGroup(undefined) }}>Clear filters</button></div>}
            {matches.length > 0 && view === 'table' && (
              <table className="database list">
                <thead><tr>{head('name', 'Evaluation')}<th scope="col">Result</th><th scope="col">Providers</th><th scope="col" className="n">Inputs</th>{head('spend', 'Spent', true)}{head('createdAt', 'Created', true)}</tr></thead>
                <tbody>
                  {matches.map((e) => (
                    <tr key={e.id}>
                      <th scope="row"><StatusIcon result={e.result} /><div><Link href={linkTo(e)}>{e.name}</Link>{e.headline !== RESULT_TEXT[e.result] && <span>{e.headline}</span>}</div></th>
                      <td>{RESULT_TEXT[e.result]}</td><td>{bullets(e)}</td>
                      <td className="n" data-label="Inputs">{num(e.inputs)}</td><td className="n" data-label="Spent">{e.spend === null ? 'Nothing' : usd(e.spend)}</td><td className="n">{day(e.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {matches.length > 0 && view === 'board' && (
              <div className="board scroll-x" tabIndex={0} role="group" aria-label="Board">
                {GROUPS.flatMap((g) => g.of).map((result) => {
                  const list = matches.filter((e) => e.result === result)
                  return list.length > 0 && (
                    <section key={result}>
                      <h2><StatusIcon result={result} />{RESULT_TEXT[result]} <span>{list.length}</span></h2>
                      {list.map((e) => <Link key={e.id} className="card" href={linkTo(e)}><strong>{e.name}</strong><span>{e.headline}</span><span>{plural(e.inputs, 'input')}, {day(e.createdAt)}</span>{bullets(e)}</Link>)}
                    </section>
                  )
                })}
              </div>
            )}
          </>
        )}
        {data && connection.kind === 'studio' && (
          <div className="button-row">
            <span className="quiet">To look around first:</span>
            <button type="button" className="button small" disabled={sample.busy} onClick={() => sample.act(async () => {
              const example = await studioCall('example', z.object({ id: z.string() }), {})
              router.push('/app/evaluations/' + example.id + '/benchmark')
            })}>{sample.busy ? 'Making it' : 'Add a simulated result'}</button>
            <button type="button" className="button small" onClick={() => connect({ kind: 'sample' })}>Browse sample companies</button>
          </div>
        )}
        {sample.error && <Failure message={sample.error} />}
      </div>
    </>
  )
}
