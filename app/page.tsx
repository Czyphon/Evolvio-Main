import { sample } from '../src/home/sample.ts'
import { Landing } from '../src/site/Landing.tsx'

export default async function Page() {
  return <Landing s={await sample()} />
}
