// A frozen route in words a coding agent, or a person, can build from without opening Evolvio.

import type { Evaluation, Policy } from './backend/contract.ts'
import { ms, num, pct, share, usd } from './format.ts'

const envName = (id: string) => `${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`

export function handoff({ spec }: Evaluation, policy: Policy) {
  const name = (id: string) => spec.providers.find((p) => p.id === id)!.name, used = new Set(policy.segments.flatMap((s) => [s.route.first, s.route.then]).filter(Boolean)), required = spec.fields.filter((f) => f.required)
  const v = policy.validation, one = policy.segments.length === 1
  const order = (r: Policy['segments'][number]['route']) => r.then ? `call ${name(r.first)} first. If its answer fails the checks, call ${name(r.then)}.` : `call ${name(r.first)} only.`
  return [
    `# Build this API route: ${spec.name}`, '',
    `Write one function that looks up ${Object.keys(spec.preview[0]?.input ?? {}).join(' and ') || 'an input'} and returns ${spec.fields.map((f) => f.id).join(', ')}. It calls the services in the order below. Follow the conventions of the codebase you are in.`, '',
    '## Order', '',
    ...policy.segments.map((s) => `- ${one ? 'For every input' : `When ${spec.segmentBy ?? 'the segment'} is "${spec.segments.find((x) => x.id === s.segmentId)!.label}"`}, ${order(s.route)}`),
    ...(one ? [] : [`- For anything else, ${order({ first: policy.document.default_route.primary, then: policy.document.default_route.fallback })}`]), '',
    '## Requests', '',
    ...spec.providers.filter((p) => used.has(p.id)).flatMap((p) => [
      `### ${p.name}`, `- GET ${p.endpoint}`,
      `- Key: ${p.auth === 'none' ? 'none' : `read it from the environment, for example ${envName(p.id)}. Send it ${p.auth === 'bearer' ? 'as a bearer token' : p.auth === 'header' ? `in the ${p.authName} header` : `as the ${p.authName} parameter`}`}. Never write a key into the code or a log.`,
      `- Give up after ${ms(p.timeoutMs)}`, `- Read ${Object.entries(p.mapping).map(([f, path]) => `${f} from \`${path}\``).join(', ')}`, '',
    ]),
    '## Checks', '',
    `An answer passes when the response can be read and ${required.map((f) => f.id).join(', ')} ${required.length === 1 ? 'has a value' : 'all have values'}. A 200 status alone is not a pass. Timeouts, error statuses, unreadable bodies and empty fields all count as failures.`,
    'Decide on the second call only from these checks. If both fail, return a clear "not found" result, not a guess.', '',
    '## What to expect', '',
    `- Chosen from ${num(policy.measured.usable.of)} inputs: ${pct(share(policy.measured.usable))} usable, ${usd(policy.measured.costPer1k)} per 1,000.`,
    v ? `- On ${num(v.measured.usable.of)} inputs it had not seen: ${pct(share(v.measured.usable))} usable. Verdict: ${v.verdict}.` : '- It has not been tested on unseen inputs yet.',
    `- Log which service answered, whether the checks passed, and the time taken, so this can be compared with real traffic. Nothing here has run in production.`, '',
    '## Policy file', '', '```json', JSON.stringify(policy.document, null, 2), '```', '',
  ].join('\n')
}
