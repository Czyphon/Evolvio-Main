'use client'
import { useState } from 'react'

const QUESTIONS = [
  { ask: 'Can you promise it works in production?', word: 'No', text: 'It worked on your sample. Inputs change, and providers do too. Nothing here has touched live traffic.' },
  { ask: 'Will it switch my traffic?', word: 'Never', text: 'You get a policy file. You decide when to use it, and you deploy it.' },
  { ask: 'So which provider is best?', word: 'Depends', text: 'A result holds for your inputs, your prices and your rules. Someone else’s will differ, so there are no rankings here.' },
  { ask: 'Can a test overspend?', word: 'It stops', text: 'You set the cap, and nothing is called before you do. The run stops before the call that would go over.' },
  { ask: 'How does it know what’s right?', word: 'You do', text: 'It compares answers with ones you already trust. Without those it can only check that nothing is missing, and it says so.' },
  { ask: 'What if my sample is small?', word: 'It waits', text: 'With too little evidence it recommends nothing, and tells you to bring more inputs.' },
  { ask: 'Is any of this data real?', word: 'Not yet', text: 'Every company, provider and result on this site is made up until you connect a real backend. The arithmetic is real.' },
]
export function Ask() {
  const [now, setNow] = useState(0)
  return (
    <section className="ask full" id="limits">
      <div className="wrap ask-grid">
        <h2>Ask the hard questions</h2>
        <div className="asks" role="group" aria-label="Questions">{QUESTIONS.map((q, n) => <button key={q.ask} type="button" aria-pressed={n === now} onClick={() => setNow(n)}>{q.ask}</button>)}</div>
        <div className="reply" role="status"><div key={now}><strong>{QUESTIONS[now].word}.</strong> <p>{QUESTIONS[now].text}</p></div></div>
      </div>
    </section>
  )
}
