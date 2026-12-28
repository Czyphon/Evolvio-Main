import { createService, type Options, type Service } from '../../dummy/service.ts'
import type { Backend } from './contract.ts'

/** Made-up data that behaves like a backend, with no server. It only knows its own made-up
 *  companies, so it can never show invented results about a real one. */
export function createSampleBackend(options: Partial<Options> = {}): Backend {
  // Built on first use, so opening the site with another backend costs nothing.
  let service: Service | undefined
  const use = async () => (service ??= createService({ host: 'https://fake-apis.example', storage: options.storage ?? globalThis.sessionStorage, ...options }))
  // Copies go out, so a screen can't change what is stored.
  const ask = async <T>(from: (s: Service) => T | Promise<T>): Promise<T> => structuredClone(await from(await use()))
  return {
    kind: 'sample',
    info: () => ask((s) => s.info()),
    listProviders: () => ask((s) => s.listProviders()),
    addProvider: (draft) => ask((s) => s.addProvider(draft)),
    testCall: (request) => ask((s) => s.testCall(request)),
    listEvaluations: (project) => ask((s) => s.listEvaluations(project)),
    createEvaluation: (project, request) => ask((s) => s.createEvaluation(project, request)),
    getEvaluation: (id) => ask((s) => s.getEvaluation(id)),
    startRun: (id, cap) => ask((s) => s.startRun(id, cap)),
    getRun: (id) => ask((s) => s.getRun(id)),
    cancelRun: (id) => ask((s) => s.cancelRun(id)),
    getCases: (id) => ask((s) => s.getCases(id)),
    optimize: (id, request) => ask((s) => s.optimize(id, request)),
    getPolicy: (id) => ask((s) => s.getPolicy(id)),
    validatePolicy: (id) => ask((s) => s.validatePolicy(id)),
    getAdditions: (id) => ask((s) => s.getAdditions(id)),
    addToRun: (id, provider, cap) => ask((s) => s.addToRun(id, provider, cap)),
    benchmarkAlone: (provider, cap) => ask((s) => s.benchmarkAlone(provider, cap)),
    branch: (id, providers) => ask((s) => s.branch(id, providers)),
  }
}
