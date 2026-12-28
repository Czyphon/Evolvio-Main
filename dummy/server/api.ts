// The dummy backend's HTTP side. Every route in API.md is one line here.

import { createServer, type IncomingMessage, type Server } from 'node:http'
import { z } from 'zod'
import { BackendError, NewEvaluation, OptimizeRequest, ProviderDraft, TestCallRequest } from '../../src/backend/contract.ts'
import type { Service } from '../service.ts'

const MAX_BODY = 5_000_000
const StartRun = z.object({ spendCap: z.number().positive() })
const StartOne = z.object({ providerId: z.string().min(1), spendCap: z.number().nonnegative() })

async function readJson(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    if ((size += part.length) > MAX_BODY) throw new BackendError('This request is too large.', 'refused')
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8') || 'null') as unknown
  } catch {
    throw new BackendError('The request is not valid JSON.', 'refused')
  }
}

type Handler = (id: string, body: unknown) => unknown
const routesFor = (s: Service): [method: string, pattern: RegExp, handler: Handler][] => [
  ['GET', /^\/info$/, () => s.info()],
  ['GET', /^\/providers$/, () => ({ providers: s.listProviders() })],
  ['POST', /^\/providers$/, (_, body) => s.addProvider(ProviderDraft.parse(body))],
  ['POST', /^\/providers\/test-call$/, (_, body) => s.testCall(TestCallRequest.parse(body))],
  ['GET', /^\/projects\/([^/]+)\/evaluations$/, (id) => ({ evaluations: s.listEvaluations(id) })],
  ['POST', /^\/projects\/([^/]+)\/evaluations$/, (id, body) => s.createEvaluation(id, NewEvaluation.parse(body))],
  ['GET', /^\/evaluations\/([^/]+)$/, (id) => s.getEvaluation(id)],
  ['POST', /^\/evaluations\/([^/]+)\/runs$/, (id, body) => s.startRun(id, StartRun.parse(body).spendCap)],
  ['GET', /^\/runs\/([^/]+)$/, (id) => s.getRun(id)],
  ['POST', /^\/runs\/([^/]+)\/cancel$/, (id) => s.cancelRun(id)],
  ['GET', /^\/runs\/([^/]+)\/cases$/, (id) => s.getCases(id)],
  ['POST', /^\/runs\/([^/]+)\/optimize$/, (id, body) => s.optimize(id, OptimizeRequest.parse(body))],
  ['GET', /^\/policies\/([^/]+)$/, (id) => s.getPolicy(id)],
  ['GET', /^\/runs\/([^/]+)\/additions$/, (id) => s.getAdditions(id)],
  ['POST', /^\/runs\/([^/]+)\/additions$/, (id, body) => { const { providerId, spendCap } = StartOne.parse(body); return s.addToRun(id, providerId, spendCap) }],
  ['POST', /^\/runs\/([^/]+)\/branch$/, (id, body) => s.branch(id, z.object({ providerIds: z.array(z.string()) }).parse(body).providerIds)],
  ['POST', /^\/benchmarks$/, (_, body) => { const { providerId, spendCap } = StartOne.parse(body); return s.benchmarkAlone(providerId, spendCap) }],
  ['POST', /^\/policies\/([^/]+)\/validate$/, (id) => s.validatePolicy(id)],
]

/** `origins` are the sites allowed to call it from a browser. */
export function createApi(service: Service, origins: string[]): Server {
  const routes = routesFor(service)
  return createServer(async (req, res) => {
    const origin = req.headers.origin
    if (origin && origins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    }
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)) }
    if (req.method === 'OPTIONS') return void res.writeHead(204).end()
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname
      const matched = routes.filter(([, pattern]) => pattern.test(path))
      const route = matched.find(([method]) => method === req.method)
      if (!route) return send(matched.length ? 405 : 404, { error: { message: `There is nothing at ${req.method} ${path}. See API.md.` } })
      const id = decodeURIComponent(route[1].exec(path)![1] ?? '')
      send(200, await route[2](id, req.method === 'POST' ? await readJson(req) : null))
    } catch (error) {
      if (error instanceof BackendError) return send(error.code === 'not_found' ? 404 : 422, { error: { message: error.message } })
      if (error instanceof z.ZodError) {
        const [issue] = error.issues
        return send(422, { error: { message: `The request has a problem at "${issue.path.join('.') || 'the top level'}": ${issue.message}` } })
      }
      console.error(error)
      send(500, { error: { message: 'The dummy backend hit an unexpected error. Its terminal has the details.' } })
    }
  })
}
