'use client'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { num } from '../format.ts'
import type { Sample } from './sample.ts'

export function Why({ why, film: { lookup } }: Pick<Sample, 'why' | 'film'>) {
  const [open, setOpen] = useState(0), wrong = lookup.replies.find((r) => r.verdict === 'Wrong')!
  const CASES = [
    { name: 'Incomplete', count: why.incomplete, body: '{ "employees": null }', really: 'The field you were paying for is empty.', input: lookup.id },
    { name: 'Wrong', count: why.wrong, body: `{ "employees": ${wrong.value.replace(',', '')} }`, really: `The company has ${lookup.truth}. Nothing in the answer warns you.`, input: lookup.id },
    { name: 'Unreadable', count: why.unreadable, body: '<html><h1>Upstream error</h1>', really: 'An error page that calls itself a success.', input: 'dellwood-textiles' },
  ]
  return (
    <section className="why" id="why">
      <div className="wrap why-head">
        <h2>A 200 isn’t an answer. These all came back as a success.</h2>
        <p>In one sample test, {num(why.calls)} calls returned 200 OK. {num(why.incomplete + why.wrong + why.unreadable)} of them had nothing you could use. A status page counts every one as a success.</p>
      </div>
      <ul className="wrap incidents">
        {CASES.map((c, n) => (
          <li key={c.name} className={n === open ? 'open' : undefined}>
            <button type="button" aria-expanded={n === open} aria-controls={`why-${n}`} onClick={() => setOpen(n)}><b>{c.name}</b><span>{num(c.count)} calls</span></button>
            <div id={`why-${n}`} inert={n !== open}>
              <dl><div><dt>What came back</dt><dd><code>{c.body}</code></dd></div><div><dt>What it was worth</dt><dd>{c.really}</dd></div></dl>
              <Link href={`/app/evaluations/crm-enrichment/evidence?input=${c.input}`}>See one in the sample<ArrowRight aria-hidden /></Link>
            </div>
          </li>
        ))}
      </ul>
      <p className="wrap why-note">Every company, provider and result on this site is made up. The arithmetic is real.</p>
    </section>
  )
}
