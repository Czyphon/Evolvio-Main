import type { Draft } from './contract.ts'

export function graphHint(draft: Draft) {
  const start = 'Move cards or drag a teal dot '
  if (draft.kind === 'equity') return start + 'to an output. Connect the rollup to reuse 5 min bars.'
  if (draft.kind === 'reuse') return start + 'to the lower output to change its source.'
  return start + 'to the check for primary or the output for fallback. Connect the primary to the output to clear fallback.'
}

// Only offer edges whose data and cost can be evaluated by the Python planner.
export function connections(draft: Draft): Record<string, Record<string, Draft>> {
  if (draft.kind === 'equity') {
    const thirty = { ...draft, thirty: 'rollup' as const }
    const daily = { ...draft, daily: 'rollup' as const }
    return {
      'five-api': { five: { ...draft, five: true }, thirty, daily },
      'thirty-api': { thirty: { ...draft, thirty: 'native' } },
      'daily-api': { daily: { ...draft, daily: 'native' } },
      rollup: { thirty, daily },
    }
  }
  if (draft.kind === 'reuse') {
    const share = { second: { ...draft, shared: true } }
    return { source: share, derive: share, other: { second: { ...draft, shared: false } } }
  }
  if (draft.kind === 'fx') return {
    primary: { output: { ...draft, fallback: false } },
    backup: {
      check: { ...draft, primary: draft.primary === 'ecb' ? 'frankfurter' : 'ecb' },
      output: { ...draft, fallback: true },
    },
  }
  return Object.fromEntries(draft.providers.map(({ id }, index) => {
    const targets: Record<string, Draft> = {}
    if (id === draft.primary) targets.output = { ...draft, fallback: null }
    else {
      targets.check = { ...draft, primary: id, fallback: null }
      if (draft.recovery.some(pair => pair.first === draft.primary && pair.then === id))
        targets.output = { ...draft, fallback: id }
    }
    return ['api-' + index, targets]
  }))
}
