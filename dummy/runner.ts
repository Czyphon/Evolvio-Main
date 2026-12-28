// Runs a benchmark: the same inputs through every provider, recording every attempt.
// `simulate` gets answers from the made-up world at once. `runLive` waits for real HTTP calls.
// Both follow the same steps, so budget, retries and scoring can't differ between them.

import type { Attempt, NewCase, Observation, Provider, Spec } from '../src/backend/contract.ts'
import { chargeFor, judge, readAttempt, type RawResponse } from './engine/judge.ts'
import { chance, shuffle, toMicros } from './engine/stats.ts'

export interface StoredCase extends NewCase { segmentId: string; split: 'training' | 'holdout' }
export interface Job { spec: Spec; cases: StoredCase[]; seed: string; capMicros: number }
export interface Request { provider: Provider; input: Record<string, string>; attempt: number }
export interface Finished { caseId: string; observation: Observation }

/** Money is set aside before a call goes out, so calls in flight can't add up to more than the cap. */
export class Budget {
  spent = 0
  private held = 0
  private readonly cap: number
  constructor(cap: number) { this.cap = cap }
  reserve(amount: number) {
    if (this.spent + this.held + amount > this.cap) return false
    this.held += amount
    return true
  }
  settle(reserved: number, actual: number) {
    this.held -= reserved
    this.spent += actual
  }
}

/** Inputs in shuffled order, with the providers in a different order for each, so none gets the quiet moments. */
export const plan = ({ spec, cases, seed }: Job) =>
  shuffle(cases, (c) => `${seed}/${c.id}`).flatMap((input) =>
    [...spec.providers].sort((a, b) => chance(seed, input.id, a.id) - chance(seed, input.id, b.id)).map((provider) => ({ input, provider })))
type Planned = ReturnType<typeof plan>[number]

/** One provider's answer to one input, with a single retry when it asks to slow down. */
function* observe(spec: Spec, { input, provider }: Planned, budget: Budget, clock: () => number): Generator<Request, Finished | undefined, RawResponse> {
  const attempts: Attempt[] = []
  for (let attempt = 1; ; attempt++) {
    const price = toMicros(provider.pricePerCall)
    if (!budget.reserve(price)) return undefined
    const at = new Date(clock()).toISOString()
    const response = yield { provider, input: input.input, attempt }
    const read = readAttempt(response)
    const cost = chargeFor(provider, read.result)
    budget.settle(price, toMicros(cost))
    attempts.push({ at, httpStatus: response.status, result: read.result, latencyMs: Math.round(response.latencyMs), cost })
    if (read.result !== 'rate_limited' || attempt === 2) return { caseId: input.id, observation: judge(provider, spec, input.truth, attempts, read) }
  }
}

export type Ending = 'done' | 'spend_cap'

/** The whole run at once. `ms` spaces the timestamps out. */
export function simulate(job: Job, answer: (request: Request) => RawResponse, startedAt: number, ms: number): { finished: Finished[]; ending: Ending } {
  const budget = new Budget(job.capMicros), calls = plan(job), finished: Finished[] = []
  for (const [i, planned] of calls.entries()) {
    const steps = observe(job.spec, planned, budget, () => Math.round(startedAt + (i / calls.length) * ms))
    let next = steps.next()
    while (!next.done) next = steps.next(answer(next.value))
    if (!next.value) return { finished, ending: 'spend_cap' }
    finished.push(next.value)
  }
  return { finished, ending: 'done' }
}

export async function runLive(job: Job, call: (request: Request) => Promise<RawResponse>, options: { concurrency: number; signal: AbortSignal; onFinished: (f: Finished) => void }): Promise<Ending | 'cancelled'> {
  const budget = new Budget(job.capMicros), calls = plan(job)
  let next = 0, capped = false
  // Cancelling stops new calls. Calls already out are waited for, because they may be charged.
  const work = async () => {
    while (next < calls.length && !capped && !options.signal.aborted) {
      const steps = observe(job.spec, calls[next++], budget, Date.now)
      let step = steps.next()
      while (!step.done) step = steps.next(await call(step.value))
      if (step.value) options.onFinished(step.value)
      else capped = true
    }
  }
  await Promise.all(Array.from({ length: options.concurrency }, work))
  return options.signal.aborted ? 'cancelled' : capped ? 'spend_cap' : 'done'
}
