import Link from 'next/link'
import { Rail, Stop } from '../guide/Rail.tsx'
import { num, pct, share, usd } from '../format.ts'
import type { Sample } from '../home/sample.ts'
import { Cells, Wordmark } from '../ui/bits.tsx'
import { ThemeSwitch } from '../ui/theme.tsx'
import { Judge } from '../home/Judge.tsx'
import { Cursor } from './Cursor.tsx'
import { Gradient } from './Gradient.tsx'
import { Intro } from './Intro.tsx'
import { Live } from './Live.tsx'
import '../guide/guide.css'
import './site.css'

const QUESTIONS = [
  ['Will it switch my traffic?', 'Never. You get a policy file and instructions. You decide when to use them, and you deploy them.'],
  ['Can a test overspend?', 'No. You set the cap before anything is called, and the run stops before the call that would go over.'],
  ['What can the agent do by itself?', 'Plan tests, read results and suggest changes. It can’t call a service, spend money or see a key. Those always wait for you.'],
  ['How does it know what’s right?', 'It compares answers with ones you already trust. Without those it can only check that nothing is missing, and it says so.'],
  ['What if my sample is small?', 'With too little evidence it recommends nothing, and tells you to bring more.'],
  ['Can you promise it works in production?', 'No. It worked on your sample. Inputs change, and providers do too, so nothing here claims to have touched live traffic.'],
]

export function Landing({ s }: { s: Sample }) {
  const { lookup, rows } = s.film, wrong = lookup.replies.find((r) => r.verdict === 'Wrong')!
  const FAILS = [
    { body: '{ "employees": null }', worth: 'The field you paid for is empty.', count: s.why.incomplete },
    { body: `{ "employees": ${wrong.value.replace(',', '')} }`, worth: `The company has ${lookup.truth}. Nothing warns you.`, count: s.why.wrong },
    { body: '<h1>Upstream error</h1>', worth: 'An error page that calls itself a success.', count: s.why.unreadable },
  ]
  return (
    <div className="site">
      <a className="skip" href="#start">Skip to content</a>
      <Cursor />
      <header className="site-top">
        <Link href="/" aria-label="Evolvio home"><Wordmark /></Link>
        <nav aria-label="Main"><a href="#ways">Two views</a><a href="#how">How it works</a><a href="#questions">Questions</a></nav>
        <div className="site-actions"><ThemeSwitch /><Link className="button" href="/app">Open the app</Link></div>
      </header>
      <main>
        <Intro film={s.film} />
        <div className="sheet" id="start">
        <section className="hero">
          <h1>Call the right API first</h1>
          <p>Evolvio tests the data services you could use on the same inputs. Then it tells you who to call first, who steps in when that fails, and what it costs.</p>
          <div className="button-row"><Link className="button primary large" href="/app/guide">Plan it for me</Link><Link className="button large" href="/app/evaluations/crm-enrichment">See a finished test</Link></div>
        </section>
        <Live trade={s.trade} providers={s.providers} goal={s.goal} />

        <section className="ways" id="ways">
          <h2>Two views of the same work</h2>
          <article>
            <h3>Guided</h3>
            <p>Say what you need in your own words. The agent picks the services, plans the test and tells you which to use. You make one decision: whether to go ahead.</p>
            <Rail label="An example plan">
              <Stop state="done" title="“Exchange rates for our invoices”" /><Stop state="done" title="Compare two free services on 80 dates" /><Stop state="now" title="Try them out" /><Stop state="later" title="Tell you which to use" />
            </Rail>
            <Link className="button" href="/app/guide">Start in Guided</Link>
          </article>
          <article>
            <h3>Technical</h3>
            <p>Every input, field, cap and interval. Wire services, checks and transforms together on a canvas that prices itself, with the agent beside you when you want it.</p>
            <table className="database">
              <thead><tr><th scope="col">On {num(rows[0].usable.of)} unseen inputs</th><th scope="col" className="n">Usable</th><th scope="col" className="n">Per 1,000</th></tr></thead>
              <tbody>{rows.map((r, n) => <tr key={r.name}><th scope="row">{r.name}<Cells parts={[{ slot: undefined, share: share(r.usable) }]} /></th><td className="n">{n ? pct(share(r.usable)) : <strong>{pct(share(r.usable))}</strong>}</td><td className="n">{n ? usd(r.cost) : <strong>{usd(r.cost)}</strong>}</td></tr>)}</tbody>
            </table>
            <Link className="button" href="/app">Open Technical</Link>
          </article>
        </section>

        <section className="fails">
          <h2>A 200 isn’t an answer</h2>
          <p>In one sample test, {num(s.why.calls)} calls came back as a success. {num(s.why.incomplete + s.why.wrong + s.why.unreadable)} had nothing you could use.</p>
          <div className="scroll-x"><table className="database"><thead><tr><th scope="col">What came back</th><th scope="col">What it was worth</th><th scope="col" className="n">Calls</th></tr></thead><tbody>{FAILS.map((f) => <tr key={f.body}><td><code>{f.body}</code></td><td>{f.worth}</td><td className="n">{num(f.count)}</td></tr>)}</tbody></table></div>
        </section>

        <Judge judge={s.judge} />

        <section className="how" id="how">
          <h2>How it works</h2>
          <ol>
            <li><h3>Send the same inputs</h3><p>Every service gets the inputs you really process, so the comparison is fair.</p></li>
            <li><h3>Check every answer</h3><p>Blank, wrong and unreadable answers drop out, even when they arrive as a success.</p></li>
            <li><h3>Connect the cheapest order</h3><p>A second service is only asked when the first answer fails. That is often better and cheaper than any one alone.</p></li>
            <li><h3>Prove it on unseen inputs</h3><p>{num(s.holdout)} of {num(s.inputs)} were set aside in this sample. The route has to work on those too.</p></li>
          </ol>
        </section>

        <section className="questions" id="questions">
          <h2>Questions</h2>
          <div>{QUESTIONS.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>
        </div>
      </main>
      <footer className="finale">
        <Gradient />
        <div><h2>Find out who to call first</h2><div className="button-row"><Link className="button primary large" href="/app/guide">Plan it for me</Link><Link className="button large" href="/app">Open the app</Link></div></div>
        <p>Every company, provider and result on this page is made up. The arithmetic is real.</p>
      </footer>
    </div>
  )
}
