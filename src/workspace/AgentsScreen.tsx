'use client'
import { Check, Copy } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { Failure, Loading } from '../ui/bits.tsx'
import { ModelStatus } from './AgentDock.tsx'
import { Bar } from './Bar.tsx'
import { useWorkspace } from './hooks.ts'
import { useStudio } from './Studio.tsx'

export function CopyButton({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const [state, setState] = useState<'copied' | 'failed'>()
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('copied') } catch { setState('failed') }
    setTimeout(() => setState(undefined), 2000)
  }
  return <button type="button" className={`button${primary ? ' primary' : ''}`} onClick={copy}>{state === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copying is blocked here' : label}</button>
}

const CAN = [
  ['Look around', 'See which kinds of data can be tested, which services are ready, and every test and saved workflow.'],
  ['Plan and save a test', 'It gets a link back, where you approve the calls and the spending.'],
  ['Read a result', 'Scores, the recommended order and the frozen policy, ready to turn into code.'],
  ['Build a workflow', 'From a few lines of text to a priced graph in this workspace, with a link to look at and test it.'],
  ['Improve a workflow', 'Prices other ways to connect the same components. It changes nothing.'],
]
/** Your own agents can use this workspace too. */
export function AgentsScreen() {
  const { connection } = useWorkspace()
  return (
    <>
      <Bar title="Agents" />
      <div className="page">
        <p>Work with the built-in agent, or connect the coding agent you already use. Neither can call a service, spend money, freeze a route or read a key.</p>
        <details className="block" open><summary><h2 className="head">The built-in agent</h2></summary><div className="block-body">
          <p>It opens beside any screen with the button at the top right, or Ctrl J, and knows what you are looking at. It can search the API database, edit the open workflow, select benchmark services and explain results. Ask for a preview to review wiring before applying it. Use Undo to reverse a direct canvas edit.</p>
          {connection.kind === 'studio' && <ModelStatus stamp="page" />}
          <Link className="button" href="/app/assistant">Open it on its own page</Link>
        </div></details>
        <details className="block" open><summary><h2 className="head">Connect your own</h2></summary><div className="block-body">
          <p>Evolvio speaks the Model Context Protocol, so Claude Code, Cursor and other clients can use this workspace while you build.</p>
          {connection.kind === 'studio' ? <Setup /> : <p>Switch to the built-in service on the <Link href="/app/connection">Connection</Link> page first.</p>}
          <dl className="notes">{CAN.map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
        </div></details>
      </div>
    </>
  )
}

function Setup() {
  const { data, error, retry } = useStudio()
  if (error) return <Failure message={error} onRetry={retry} />
  if (!data) return <Loading what="your workspace" />
  if (!data.devWorkspace || !data.devRoot) return <p className="callout">This only works where Evolvio runs on your own computer, because the client starts it directly. Run <code>npm run dev</code> in the project and open this page there.</p>
  const args = ['-m', 'backend.mcp', '--workspace', data.devWorkspace], root = data.devRoot
  const config = JSON.stringify({ mcpServers: { evolvio: { command: 'python', args, env: { PYTHONPATH: root } } } }, null, 2)
  // Options go before the name, and --env can't be the last of them.
  const command = `claude mcp add --env PYTHONPATH="${root}" --transport stdio evolvio -- python ${args.join(' ')}`
  return (
    <>
      <h3>Claude Code</h3>
      <pre className="code" tabIndex={0}>{command}</pre>
      <CopyButton text={command} label="Copy the command" />
      <h3>Cursor and other clients</h3>
      <pre className="code" tabIndex={0}>{config}</pre>
      <CopyButton text={config} label="Copy the settings" />
      <p className="hint">The long code opens this browser’s workspace, so treat it like a password.</p>
    </>
  )
}
