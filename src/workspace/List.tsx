'use client'
import { ArrowDown, ArrowUp } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import type { EvaluationSummary, Result } from '../backend/contract.ts'
import { day, num, usd } from '../format.ts'
import { Bullet, Failure, Loading, ResultTag } from '../ui/bits.tsx'
import { useLoad, useProject, useWorkspace } from './hooks.ts'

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

export function List() {
  const project = useProject(), { changes } = useWorkspace()
  const { data, error, retry } = useLoad(`list/${changes}`, (b, signal) => b.listEvaluations(project, signal))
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
  return (
    <div className="page">
      <h1>Evaluations</h1>
      <p className="lead">Each one tests your providers on the same inputs, then looks for the cheapest route that is still good enough.</p>
      {error && <Failure message={error} onRetry={retry} />}
      {!data && !error && <Loading what="evaluations" />}
      {data?.length === 0 && <div className="empty"><h2>Nothing here yet</h2><p>Bring a file of inputs you really process, and at least two providers that can answer them.</p><Link className="button primary" href="/app/new">Create the first evaluation</Link></div>}
      {data && data.length > 0 && matches && (
        <>
          <div className="bar">
            <div className="chips" role="group" aria-label="Filter">
              <button type="button" aria-pressed={!group} onClick={() => setGroup(undefined)}>All <span>{data.length}</span></button>
              {GROUPS.map((g) => <button key={g.name} type="button" aria-pressed={group === g.name} onClick={() => setGroup(g.name)}>{g.name} <span>{data.filter((e) => inGroup(e, g.name)).length}</span></button>)}
            </div>
            <label className="search"><span className="sr-only">Find an evaluation</span><input type="search" placeholder="Find by name" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          </div>
          <p className="sr-only" role="status">{matches.length} shown</p>
          {matches.length === 0 ? <div className="empty"><p>No evaluations match.</p><button type="button" className="button" onClick={() => { setSearch(''); setGroup(undefined) }}>Clear filters</button></div> : (
            <table className="table board">
              <thead><tr>{head('name', 'Evaluation')}<th scope="col">Result</th><th scope="col">Providers</th><th scope="col" className="n">Inputs</th>{head('spend', 'Spent', true)}{head('createdAt', 'Created', true)}</tr></thead>
              <tbody>
                {matches.map((e) => (
                  <tr key={e.id}>
                    <th scope="row"><Link href={`/app/evaluations/${e.id}`}>{e.name}</Link><span>{e.headline}</span></th>
                    <td><ResultTag result={e.result} /></td>
                    <td><span className="bullets" role="img" aria-label={e.providers.map((p) => p.name).join(', ')} title={e.providers.map((p) => p.name).join(', ')}>{e.providers.map((p, slot) => <Bullet key={p.id} slot={slot} />)}</span></td>
                    <td className="n" data-label="Inputs">{num(e.inputs)}</td><td className="n" data-label="Spent">{e.spend === null ? 'Nothing' : usd(e.spend)}</td><td className="n">{day(e.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  )
}
