'use client'
import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { CaseRecord, Observation, Spec } from '../backend/contract.ts'
import { num, OUTCOME_TEXT } from '../format.ts'
import { ProviderName } from './bits.tsx'
import { useWidth } from './measure.ts'

type Mark = 'usable' | 'returned' | 'nothing'
const markOf = (o: Observation): Mark => (o.outcome === 'usable' ? 'usable' : ['wrong_value', 'missing_field', 'unverified'].includes(o.outcome) ? 'returned' : 'nothing')
const HALF: Record<Mark, number> = { usable: 5.5, returned: 4.8, nothing: 5 }
/** Many squares as one path, so a thousand inputs draw instantly. */
const squares = (spots: { x: number; y: number }[], r: number) => spots.map(({ x, y }) => `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}z`).join('')

/** One square per input, and the same input in the same place for every provider. Gaps that don't
 *  line up are the reason a second provider helps. */
export function MatchedField({ cases, spec, onOpen }: { cases: CaseRecord[]; spec: Spec; onOpen: (id: string) => void }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [at, setAt] = useState<number>()
  const across = width > 900 ? Math.min(3, spec.providers.length) : width > 560 ? Math.min(2, spec.providers.length) : 1
  const panel = Math.max(200, (width - (across - 1) * 40) / across)
  const pitch = 13, cols = Math.floor(panel / pitch)

  const { spots, height, ordered, labels } = useMemo(() => {
    const ordered: CaseRecord[] = [], spots: { x: number; y: number }[] = [], labels: { text: string; y: number }[] = []
    let y = 0
    for (const s of spec.segments) {
      const list = cases.filter((c) => c.segmentId === s.id)
      if (!list.length) continue
      if (spec.segments.length > 1) { labels.push({ text: s.label, y: y + 14 }); y += 22 }
      list.forEach((c, i) => { ordered.push(c); spots.push({ x: (i % cols + 0.5) * pitch, y: y + (Math.floor(i / cols) + 0.5) * pitch }) })
      y += Math.ceil(list.length / cols) * pitch + 12
    }
    return { ordered, spots, labels, height: Math.max(0, y - 12) }
  }, [cases, spec, cols])

  const paths = useMemo(() => spec.providers.map((p) => {
    const by: Record<Mark, { x: number; y: number }[]> = { usable: [], returned: [], nothing: [] }
    ordered.forEach((c, i) => { const o = c.observations.find((x) => x.providerId === p.id); if (o) by[markOf(o)].push(spots[i]) })
    return { counts: by, d: Object.fromEntries((Object.keys(by) as Mark[]).map((k) => [k, squares(by[k], HALF[k])])) as Record<Mark, string> }
  }), [ordered, spots, spec])

  const point = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top
    let best = -1, near = pitch * pitch
    spots.forEach((s, i) => { const d = (s.x - x) ** 2 + (s.y - y) ** 2; if (d < near) { near = d; best = i } })
    setAt(best < 0 ? undefined : best)
  }
  const keys = (e: KeyboardEvent) => {
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key]
    if (move) { e.preventDefault(); setAt((n) => Math.min(ordered.length - 1, Math.max(0, n === undefined ? 0 : n + move))) }
    if (e.key === 'Enter' && at !== undefined) onOpen(ordered[at].id)
  }
  const picked = at === undefined ? undefined : ordered[at]

  return (
    <figure className="field" ref={ref}>
      {width > 0 && (
        <div className="field-panels" style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }} role="group" tabIndex={0} aria-label="Results by input. Use the arrow keys to move between inputs." onKeyDown={keys} onPointerLeave={() => setAt(undefined)}>
          {spec.providers.map((p, slot) => (
            <div key={p.id}>
              <h3><ProviderName slot={slot} name={p.name} /><span>{num(paths[slot].counts.usable.length)} usable</span></h3>
              <svg width={cols * pitch} height={height} onPointerMove={point} onClick={() => picked && onOpen(picked.id)} aria-hidden="true">
                {labels.map((l) => <text key={l.text} x="1" y={l.y}>{l.text}</text>)}
                <path className={`mark-usable line-${slot}`} d={paths[slot].d.usable} />
                <path className={`mark-returned line-${slot}`} d={paths[slot].d.returned} />
                <path className="mark-nothing" d={paths[slot].d.nothing} />
                {at !== undefined && spots[at] && <rect className="mark-picked" x={spots[at].x - 7.5} y={spots[at].y - 7.5} width="15" height="15" />}
              </svg>
            </div>
          ))}
        </div>
      )}
      <figcaption>
        <ul className="legend">
          <li><i className="key usable" />Usable</li><li><i className="key returned" />Answered, but wrong or incomplete</li><li><i className="key nothing" />No answer</li>
        </ul>
        <p aria-live="polite">{picked ? <><strong>{picked.id}</strong>{spec.providers.map((p) => { const o = picked.observations.find((x) => x.providerId === p.id); return <span key={p.id}>{p.name}: {o ? OUTCOME_TEXT[o.outcome].toLowerCase() : 'not called'}</span> })}</> : 'Point at a square to follow one input across providers. Select it to see the evidence.'}</p>
      </figcaption>
    </figure>
  )
}
