import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Answers } from '../src/home/Answers.tsx'
import { Ask } from '../src/home/Ask.tsx'
import { Explore } from '../src/home/Explore.tsx'
import { Film } from '../src/home/Film.tsx'
import { Finish } from '../src/home/Finish.tsx'
import { Judge } from '../src/home/Judge.tsx'
import { sample } from '../src/home/sample.ts'
import { Story } from '../src/home/Story.tsx'
import { Why } from '../src/home/Why.tsx'
import '../src/home/home.css'

export default async function Page() {
  const [s, logo] = await Promise.all([sample(), readFile(join(process.cwd(), 'public', 'logo.svg'), 'utf8')])
  return (
    <div className="home">
      <a className="skip" href="#main">Skip to content</a>
      <main>
        <Film film={s.film} goal={s.goal} />
        <Why why={s.why} film={s.film} />
        <Story story={s.story} goal={s.goal} inputs={s.inputs} training={s.training} holdout={s.holdout} />
        <Explore trade={s.trade} providers={s.providers} goal={s.goal} />
        <Judge judge={s.judge} />
        <Answers answers={s.answers} />
        <Ask />
      </main>
      <Finish logo={logo.replace(/<title>.*?<\/title>/, '')} />
    </div>
  )
}
