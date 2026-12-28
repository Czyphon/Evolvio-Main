'use client'
import { useEffect, useRef, useState } from 'react'

const STOPS = [
  ['Bring inputs', 'A file of lookups you really make, with the answers you already know.'],
  ['Set the rules', 'Which fields have to be there, and what counts as right.'],
  ['Approve the cost', 'You see the most a run can cost. Nothing is called before you agree.'],
  ['Test everyone', 'Every provider gets every input. Timeouts and errors count too.'],
  ['Find the route', 'Who goes first and who steps in, worked out for each segment.'],
  ['Check it', 'The route faces inputs it has never seen. Then the file is yours.'],
]

/** One line that splits into three providers where they are tested, and joins again at the decision. */
export function Journey() {
  const ref = useRef<HTMLDivElement>(null), [drawn, setDrawn] = useState(false)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setDrawn(true); return }
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setDrawn(true); watch.disconnect() } }, { threshold: 0.35 })
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  return (
    <div className={drawn ? 'journey drawn' : 'journey'} ref={ref}>
      <svg viewBox="0 0 1200 176" aria-hidden="true">
        <linearGradient id="ribbon" gradientUnits="userSpaceOnUse" x1="100" x2="1100"><stop className="from" /><stop className="to" offset="1" /></linearGradient>
        <g fill="none" strokeWidth="16" strokeLinejoin="round">
          {[24, 88, 152].map((y, i) => <path key={y} className={`leg-2 line-${i}`} pathLength="1" d={`M598 88L640 ${y}H760L802 88`} />)}
          <path className="leg-1" pathLength="1" strokeLinecap="round" d="M100 88H602" />
          <path className="leg-3" pathLength="1" strokeLinecap="round" d="M798 88H1100" />
        </g>
        {[100, 300, 500, 900].map((x) => <circle key={x} cx={x} cy="88" r="17" />)}
        <rect x="683" y="6" width="34" height="164" rx="17" />
        <circle className="last" cx="1100" cy="88" r="22" />
      </svg>
      <ol>{STOPS.map(([name, text]) => <li key={name}><h3>{name}</h3><p>{text}</p></li>)}</ol>
    </div>
  )
}
