// npm run dummy: starts the dummy backend and the fake provider APIs it calls.

import { createService } from '../service.ts'
import { createApi } from './api.ts'
import { createFakeApis } from './fakes.ts'
import { createLiveRunner } from './live.ts'

const port = (name: string, fallback: number) => Number(process.env[name]) || fallback
const API = port('API_PORT', 8787), FAKES = port('FAKES_PORT', 8788)
const origins = (process.env.ALLOWED_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000').split(',')

const service = createService({ host: `http://localhost:${FAKES}`, live: createLiveRunner() })
const fail = (what: string) => (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `${what} could not start: its port is already in use.` : error)
  process.exit(1)
}
// Only this computer can reach them.
createFakeApis().on('error', fail('The fake provider APIs')).listen(FAKES, 'localhost', () => console.log(`Fake provider APIs  http://localhost:${FAKES}`))
createApi(service, origins).on('error', fail('The dummy backend')).listen(API, 'localhost', () => console.log(`Dummy backend       http://localhost:${API}`))
