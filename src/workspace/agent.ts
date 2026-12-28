// Stream tool activity and validated actions. Provider requests still need explicit approval.

import { z } from 'zod'
import { BackendError, NewEvaluation } from '../backend/contract.ts'
import { Connection, Workflow } from '../workflow/contract.ts'

const Service = z.object({ id: z.string(), name: z.string(), about: z.string(), needsKey: z.boolean(), pricePerCall: z.number() })
export type Service = z.infer<typeof Service>
/** A whole test, worked out and ready to approve. `request` is what would be saved. */
export const Plan = z.object({
  workload: z.string(), title: z.string(), gives: z.string(), unit: z.string(), providers: z.array(Service), others: z.array(Service),
  inputs: z.int(), setAside: z.int(), enough: z.boolean(), /** Nothing is left of today's allowance, so it can be saved now and run tomorrow. */ waits: z.boolean(), calls: z.int(), usd: z.number(), seconds: z.number(),
  monthlyInputs: z.int(), monthlyUsd: z.number(), target: z.int(), objective: z.enum(['cost', 'quality']), warning: z.string(), request: NewEvaluation,
})
export type Plan = z.infer<typeof Plan>

const Step = z.object({ tool: z.string(), title: z.string(), detail: z.string(), active: z.boolean().optional() })
export type Step = z.infer<typeof Step>
export const appendStep = (steps: Step[], step: Step) => [...steps.filter(s => !s.active), step]
const Lookup = z.object({
  receipt: z.object({ thread: z.string(), id: z.string() }).optional(),
  provider: z.string().regex(/^[a-z-]+$/), name: z.string(), title: z.string(), inputs: z.record(z.string(), z.string()),
  mappingVersion: z.int(), spendCap: z.number().nonnegative(), needsKey: z.boolean(),
})
export type Lookup = z.infer<typeof Lookup>
const Edit = z.object({
  id: z.string(), title: z.string(), reason: z.string(), workflow: Workflow, changes: z.array(z.object({ op: z.enum(['add', 'remove']), connection: Connection })),
  calls: z.number(), totalMicros: z.number(), deltaMicros: z.number(), usable: z.number().nullable(),
})
export type Edit = z.infer<typeof Edit>
const Capabilities = z.record(z.string(), z.array(z.string()))
const Selection = z.object({ workload: z.string(), providers: z.array(z.string()) })
const Match = z.object({
  id: z.string(), name: z.string(), workload: z.string(), status: z.enum(['ready', 'needs_key', 'catalog_only']),
  access: z.string(), summary: z.string(), fields: z.array(z.string()), inputs: z.array(z.string()),
  usdPerCall: z.number().nullable(), docs: z.string().regex(/^https?:\/\//).nullable(),
})
export const Reply = z.object({
  source: z.enum(['Groq', 'Rules']), tool: z.string(), answer: z.string(), steps: z.array(Step).optional(),
  draft: z.object({ workload: z.string(), providers: z.array(z.string()), target: z.int(), objective: z.string(), monthlyInputs: z.int() }).optional(),
  plan: Plan.optional(), lookup: Lookup.optional(),
  workflow: z.object({ primary: z.string(), fallback: z.string().nullable(), inputs: z.int(), calls: z.number(), monthlyUSD: z.number(), usable: z.number() }).optional(),
  edits: z.array(Edit).optional(), apply: z.boolean().optional(), selection: Selection.optional(),
  capabilities: Capabilities.optional(), matches: z.array(Match).optional(),
  /** A workflow put together from nothing. It isn't saved until someone asks for that or opens it. */
  build: z.object({ receipt: z.object({ thread: z.string(), id: z.string() }).optional(), workflow: Workflow, calls: z.number(), totalMicros: z.number(), usable: z.number().nullable() }).optional(),
  /** Whether the answer is the model's own words, and why it wasn't used when it wasn't. */
  written: z.boolean().optional(), why: z.string().nullable().optional(),
  links: z.array(z.object({ label: z.string(), href: z.string().startsWith('/app/') })).optional(),
})
export type Reply = z.infer<typeof Reply>
const Event = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), title: z.string(), detail: z.string() }),
  Step.extend({ type: z.literal('step') }), z.object({ type: z.literal('reply'), reply: Reply }), z.object({ type: z.literal('error'), message: z.string() }),
])

export const Conversation = z.object({ turns: z.array(z.object({
  prompt: z.string(), answer: z.string(), apiIds: z.array(z.string()).optional(),
  lookup: z.object({ provider: z.string(), symbol: z.string().optional(), interval: z.string().optional(), date: z.string().optional(),
    result: z.object({ outcome: z.string(), sessionDate: z.string().optional(), barCount: z.number().optional(), latestClose: z.number().nullable().optional() }).optional(),
  }).optional(),
})) })
const Status = z.object({ capabilities: Capabilities.optional(), configured: z.boolean(), model: z.string(), standIn: z.string().nullable(), used: z.int(), limit: z.int(), trouble: z.string().nullable() })
/** Which model answers, and how much of today's allowance is left. */
export async function agentStatus(signal?: AbortSignal) {
  const response = await fetch('/api/demo/agent', { signal, cache: 'no-store' })
  if (!response.ok) throw new BackendError('The agent’s status could not be read.', 'refused')
  return Status.parse(await response.json())
}

export interface Ask { thread?: string; prompt: string; context?: string; runId?: string; workflow?: Workflow; selected?: string; recentApis?: string[]; sourceGraph?: z.infer<typeof Selection> & { inputs?: number } }
/** One turn. `onStep` hears about each step as soon as it is done. */
export async function askAgent(ask: Ask, onStep: (step: Step) => void, signal?: AbortSignal): Promise<Reply> {
  let response: Response
  try {
    response = await fetch('/api/demo/assistant/stream', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ask, progress: true }), signal, cache: 'no-store' })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new BackendError('The agent could not be reached. Check that the service is running.', 'unreachable')
  }
  window.dispatchEvent(new window.Event('evolvio:usage'))
  if (!response.ok || !response.body) {
    const sent = z.object({ error: z.union([z.string(), z.object({ message: z.string() }).transform((e) => e.message)]) }).safeParse(await response.json().catch(() => null))
    throw new BackendError(sent.success ? sent.data.error : 'The agent could not answer.', 'refused')
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += value ?? ''
    const lines = rest.split('\n')
    rest = done ? '' : lines.pop()!
    for (const line of lines) {
      if (!line.trim()) continue
      let event: z.infer<typeof Event>
      try { event = Event.parse(JSON.parse(line)) } catch { throw new BackendError('The agent sent something this page can’t read.', 'bad_response') }
      if (event.type === 'reply') return event.reply
      if (event.type === 'error') throw new BackendError(event.message, 'refused')
      onStep(event.type === 'progress' ? { tool: 'progress', title: event.title, detail: event.detail, active: true } : event)
    }
    if (done) throw new BackendError('The agent stopped before it answered. Try again.', 'bad_response')
  }
}
