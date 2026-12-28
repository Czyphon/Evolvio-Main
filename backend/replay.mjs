// One offline invocation of the same pure analysis used by the browser demo.
// No HTTP server, credentials or provider access.
import { readFileSync } from 'node:fs'
import { measure } from '../dummy/engine/benchmark.ts'
import { optimize } from '../dummy/engine/optimize.ts'
import { policyDocument, validate } from '../dummy/engine/validate.ts'
import { assemble, buildPart, compose } from '../dummy/engine/assemble.ts'
import { runWorkflow } from '../dummy/engine/run.ts'
import { changes, improve, price, refuse, routes, scenario } from '../dummy/engine/workflow.ts'

const { action, spec, cases, goal, policy, routes: byHand, at, workflow, evidence, allowed, maxCalls, items, answers, pretend, rough, wish, services } = JSON.parse(readFileSync(0, 'utf8'))
const send = (value) => process.stdout.write(JSON.stringify(value))
if (action === 'improve') send({ quote: price(workflow), proposals: improve(workflow, goal) })
else if (action === 'routes') send(routes(evidence, allowed, maxCalls))
else if (action === 'scenario') send(scenario(workflow, pretend.multiplier, pretend.failed))
else if (action === 'patch') {
  const problems = []
  const next = rough.workflow
  for (const part of rough.add) {
    const made = buildPart(part, part.id, services, problems)
    if (made) next.components.push(made)
  }
  // Check the final topology so a change to a format also checks downstream edges.
  for (const edge of next.connections) {
    if (refuse(next, edge)) problems.push(`Check ${edge.from}.${edge.port} > ${edge.to} for loops, port types and matching formats.`)
  }
  if (problems.length) send({ problems })
  else send({ problems, workflow: next, quote: price(next), changes: changes(workflow, next) })
}
else if (action === 'changes') send(changes(workflow, rough))
else if (action === 'run') send(runWorkflow(workflow, items, answers, pretend))
else if (action === 'assemble' || action === 'compose') {
  const made = action === 'compose' ? compose(wish, services) : assemble(rough, services, workflow ?? undefined)
  send({ ...made, changes: workflow ? changes(workflow, made.workflow) : [], was: workflow ? price(workflow) : null })
}
else {
  const result = optimize(spec, cases, goal, byHand ?? undefined)
  if (action === 'measure') send({ benchmark: measure(spec, cases, 'measured'), status: result.status })
  else if (action === 'validate') {
    const chosen = Object.fromEntries(policy.segments.map(s => [s.segmentId, s.route]))
    send(validate(spec, cases, chosen, goal, result.uniform, at))
  } else {
    if (policy && result.status === 'route_found') {
      policy.segments = result.segments
      policy.measured = result.best.measured
      policy.document = policyDocument(spec, policy.evaluationId, policy, result.segments, result.uniform)
      result.policy = policy
    }
    send(result)
  }
}
