const routes = new Map([
  ['GET health', '/health'],
  ['GET catalog', '/catalog'],
  ['POST example', '/example'],
])
const maxBytes = 5_000_000
const getPath = /^(info|studio|providers|workflows|projects\/private\/evaluations|evaluations\/[a-f0-9]{32}|runs\/[a-f0-9]{32}(\/(cases|additions))?|policies\/[a-f0-9]{32}|tests\/[a-f0-9]{32}|agent)$/
const postPath = /^(subscription|assistant(\/(stream|history|reset))?|plans|tests|tests\/[a-f0-9]{32}\/stop|benchmarks|providers|providers\/test-call|workflows\/(save|delete)|workspace\/clear|providers\/[a-z-]+\/(settings|trial|credential|remove)|projects\/private\/evaluations|evaluations\/[a-f0-9]{32}\/(runs|preview\/[a-z-]+)|runs\/[a-f0-9]{32}\/(cancel|optimize|additions|branch)|policies\/[a-f0-9]{32}\/validate)$/

async function readBody(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let size = 0
  let body = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return body + decoder.decode()
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

async function forward(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params
  const pathname = path.join('/')
  const target = routes.get(request.method + ' ' + pathname) ??
    ((request.method === 'GET' ? getPath : postPath).test(pathname) ? '/' + pathname : undefined)
  if (!target) return Response.json({ error: 'This endpoint does not exist.' }, { status: 404 })
  const origin = request.headers.get('origin')
  if (request.method === 'POST' && (request.headers.get('sec-fetch-site') === 'cross-site' ||
      (origin && !['https://', 'http://'].some(protocol => origin === protocol + request.headers.get('host'))) ||
      !request.headers.get('content-type')?.startsWith('application/json'))) {
    return Response.json({ error: 'Only same-origin JSON requests are allowed.' }, { status: 403 })
  }

  try {
    const body = request.method === 'POST' ? await readBody(request) : undefined
    if (body === null) return Response.json({ error: { message: 'Request exceeds 5 MB.' } }, { status: 413 })
    const upstream = process.env.EVOLVIO_API_URL ?? 'http://127.0.0.1:8789'
    const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)evolvio_session=[a-f0-9]{64}(?=;|$)/)?.[0].trim().replace(/^;\s*/, '')
    const response = await fetch(new URL(target, upstream), {
      method: request.method,
      headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(pathname.startsWith('assistant') ? 48_000 : 36_000)]),
    })
    const session = response.headers.get('set-cookie')
    return new Response(response.body, {
      status: response.status,
      // no-transform keeps compression from holding back the agent's steps.
      headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store, no-transform', ...(session && { 'Set-Cookie': session }) },
    })
  } catch {
    return Response.json({ error: 'The Python workflow service is unavailable.' }, { status: 503 })
  }
}

export const GET = forward
export const POST = forward
