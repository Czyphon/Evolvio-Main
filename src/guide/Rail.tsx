import { Check } from 'lucide-react'
import type { ReactNode } from 'react'

/** A plan as components on a wire. The wire is lit as far as the work has got. */
export const Rail = ({ children, label }: { children: ReactNode; label: string }) => <ol className="rail" aria-label={label}>{children}</ol>
export const Stop = ({ state, title, children }: { state: 'done' | 'now' | 'later'; title: string; children?: ReactNode }) => (
  <li className={state} aria-current={state === 'now' ? 'step' : undefined}>
    <i aria-hidden="true">{state === 'done' && <Check />}</i>
    <h2>{title}{state === 'done' && <span className="sr-only">, done</span>}</h2>
    {children && <div className="rail-body">{children}</div>}
  </li>
)
