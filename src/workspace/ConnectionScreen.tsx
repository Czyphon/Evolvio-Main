'use client'
import { useState, type FormEvent } from 'react'
import { createHttpBackend } from '../backend/http.ts'
import { parseBackendUrl, type Info } from '../backend/index.ts'
import { Failure } from '../ui/bits.tsx'
import { useAction, useWorkspace } from './hooks.ts'
import { Bar } from './Bar.tsx'
import { ClearWorkspace } from './Studio.tsx'

/** Chooses which adapter the workspace uses. It has to work when the current backend doesn't. */
export function ConnectionScreen() {
  const { connection, connect, info } = useWorkspace(), { busy, error, act } = useAction('Checking the backend connection')
  const [kind, setKind] = useState(connection.kind)
  const [text, setText] = useState(connection.kind === 'http' ? connection.url : 'http://localhost:8787')
  const [tested, setTested] = useState<{ url: string; info: Info }>()
  const url = parseBackendUrl(text), current = kind === connection.kind && (kind === 'sample' || (connection.kind === 'http' && url === connection.url))
  const ready = tested && tested.url === url
  const test = (e: FormEvent) => { e.preventDefault(); if (url) act(async () => { setTested(undefined); setTested({ url, info: await createHttpBackend(url).info() }) }) }
  return (
    <>
    <Bar title="Connection" />
    <div className="page narrow">
      <p>Every screen works the same way with any backend that follows the contract in API.md.</p>
      <fieldset className="picker">
        <legend className="sr-only">Where data comes from</legend>
        <label className="choice"><input type="radio" name="kind" checked={kind === 'studio'} onChange={() => setKind('studio')} />
          <span><strong>The built-in service</strong><br />Live services, private runs and the agent. A cookie in this browser is the only way into this workspace.</span>
        </label>
        <label className="choice">
          <input type="radio" name="kind" checked={kind === 'sample'} onChange={() => setKind('sample')} />
          <span><strong>Sample data in this browser</strong><br />Made-up companies, providers and results. No server is needed, and nothing leaves this tab. What you add is gone when you close it.</span>
        </label>
        <label className="choice">
          <input type="radio" name="kind" checked={kind === 'http'} onChange={() => setKind('http')} />
          <span><strong>A backend</strong><br />The dummy backend from this project, or a real one. If it stops answering, you see an error, never sample data.</span>
        </label>
      </fieldset>
      {kind === 'studio' ? <p>{connection.kind === 'studio' ? 'You are using this now.' : <button type="button" className="button primary" onClick={() => connect({ kind: 'studio' })}>Use the built-in service</button>}</p> :
       kind === 'sample' ? <p>{current ? 'You are using this now.' : <button type="button" className="button primary" onClick={() => connect({ kind: 'sample' })}>Use sample data</button>}</p> : (
        <form className="boxed stack" onSubmit={test} noValidate>
          <div className="form-field">
            <label htmlFor="address">Address</label>
            <input id="address" type="url" spellCheck={false} value={text} aria-invalid={!url} aria-describedby="address-note" onChange={(e) => setText(e.target.value)} />
            <p id="address-note" className={url ? 'hint' : 'problem'}>{url ? 'npm run dev starts the dummy backend at http://localhost:8787.' : 'Enter a full address, such as http://localhost:8787.'}</p>
          </div>
          <div className="button-row">
            <button className={ready ? 'button' : 'button primary'} disabled={busy || !url}>{busy ? 'Testing' : 'Test the connection'}</button>
            {ready && !current && <button type="button" className="button primary" onClick={() => connect({ kind: 'http', url: tested.url })}>Use this backend</button>}
          </div>
          {error && <Failure message={error} />}
          {ready && <p className="success" role="status"><strong>{tested.info.name} answered.</strong> Version {tested.info.version}. {tested.info.fake ? 'Everything behind it is made up.' : 'It says its providers are real, so runs can cost money.'}</p>}
          {current && info.name && !ready && <p>You are using this now.</p>}
        </form>
      )}
      {connection.kind === 'studio' && <ClearWorkspace />}
    </div>
    </>
  )
}
