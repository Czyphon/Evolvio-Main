// One offline invocation of the same pure analysis used by the browser demo.
// No HTTP server, credentials or provider access.
import { readFileSync } from 'node:fs'
import { measure } from '../dummy/engine/benchmark.ts'
import { optimize } from '../dummy/engine/optimize.ts'
import { policyDocument, validate } from '../dummy/engine/validate.ts'

const { action, spec, cases, goal, policy, at } = JSON.parse(readFileSync(0, 'utf8'))
const result = optimize(spec, cases, goal)
if (action === 'measure') {
  const benchmark = measure(spec, cases, 'measured')
  process.stdout.write(JSON.stringify({ benchmark, status: result.status }))
} else if (action === 'validate') {
  const routes = Object.fromEntries(policy.segments.map(s => [s.segmentId, s.route]))
  const validation = validate(spec, cases, routes, goal, result.uniform, at)
  process.stdout.write(JSON.stringify(validation))
} else {
  if (policy && result.status === 'route_found') {
    policy.segments = result.segments
    policy.measured = result.best.measured
    policy.document = policyDocument(spec, policy.evaluationId, policy, result.segments, result.uniform)
    result.policy = policy
  }
  process.stdout.write(JSON.stringify(result))
}
