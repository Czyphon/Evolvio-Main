import Link from 'next/link'
import { Board } from '../src/home/Board.tsx'
import { example, tradeOff } from '../src/home/data.ts'
import { Journey } from '../src/home/Journey.tsx'
import { Slider } from '../src/home/Slider.tsx'
import { Wordmark } from '../src/ui/bits.tsx'
import '../src/home/home.css'

const ANSWERS = [
  { body: '{ "name": "Kelbrook Energy",\n  "employees": 177 }', verdict: 'Usable', why: 'Everything you need, and it’s right.' },
  { body: '{ "name": "Kelbrook Energy",\n  "employees": null }', verdict: 'Incomplete', why: 'The field you were paying for is empty.' },
  { body: '{ "name": "Kelbrook Energy",\n  "employees": 17700 }', verdict: 'Wrong', why: 'A hundred times too many. Nothing warns you.' },
  { body: '<html>\n  <h1>Upstream error</h1>', verdict: 'Unreadable', why: 'An error page that calls itself a success.' },
]
const LIMITS = [
  ['Touch your live traffic', 'You get a policy file. You decide when to use it, and you deploy it.'],
  ['Rank providers for everyone', 'A result holds for your inputs, your prices and your rules. Someone else’s will differ.'],
  ['Guess from a small sample', 'With too little evidence, it says so and recommends nothing.'],
  ['Spend past your cap', 'The run stops before the call that would go over.'],
]

export default async function Page() {
  const [board, trade] = await Promise.all([example(), tradeOff()])
  return (
    <div className="home">
      <main>
        <div className="hero">
          <header><Link href="/" aria-label="Evolvio home"><Wordmark /></Link><Link className="button" href="/app">Open the workspace</Link></header>
          <div className="hero-top">
            <h1>Call the right API first</h1>
            <div>
              <p>Evolvio tests the data providers you pay for on your own inputs. Then it works out who to call first, who steps in when that fails, and what it will cost.</p>
              <Link className="button primary big" href="/app/new">Set up a test</Link>
            </div>
          </div>
          <Board example={board} />
        </div>

        <section className="answers">
          <h2>A 200 isn’t an answer</h2>
          <p>All four of these came back as a success, and all four were charged.</p>
          <ul>{ANSWERS.map((a) => <li key={a.verdict}><b aria-hidden="true">200</b><pre>{a.body}</pre><h3>{a.verdict}</h3><p>{a.why}</p></li>)}</ul>
        </section>

        <section className="how">
          <h2>From your inputs to a route you can defend</h2>
          <Journey />
        </section>

        <section className="tradeoff">
          <div><h2>How good is good enough?</h2><p>The last few points of quality cost the most. Move the slider and watch the cheapest route change, region by region.</p></div>
          <Slider data={trade} />
        </section>

        <section className="limits">
          <h2>What it won’t do</h2>
          <ul>{LIMITS.map(([what, why]) => <li key={what}><h3>{what}</h3><p>{why}</p></li>)}</ul>
        </section>
      </main>

      <footer>
        <h2>Find out who to call first</h2>
        <div><Link className="button ink big" href="/app/new">Set up a test</Link><p>Every company, provider and result on this site is made up. The arithmetic is real.</p></div>
      </footer>
    </div>
  )
}
