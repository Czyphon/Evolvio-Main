import type { Rate } from '../../src/backend/contract.ts'

/** A well-mixed 32-bit number from text, so "random" choices repeat exactly. */
export function hash(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return (h ^ (h >>> 16)) >>> 0
}
/** A repeatable number from 0 up to 1. */
export const chance = (...parts: (string | number)[]) => hash(parts.join('|')) / 2 ** 32
export const shuffle = <T>(items: readonly T[], key: (item: T) => string) =>
  items.map((item) => ({ item, at: hash(key(item)) })).sort((a, b) => a.at - b.at).map((x) => x.item)

const Z = 1.96
/** `count` of `of` with its 95% Wilson interval, which stays honest for small samples and near 100%. */
export function rate(count: number, of: number): Rate {
  if (!of) return { count, of, low: 0, high: 1 }
  const p = count / of, z2 = Z * Z / of
  const middle = (p + z2 / 2) / (1 + z2), half = (Z / (1 + z2)) * Math.sqrt((p * (1 - p)) / of + z2 / (4 * of))
  return { count, of, low: Math.max(0, middle - half), high: Math.min(1, middle + half) }
}

/** The smallest value with at least `share` of the sorted values at or below it. */
export const quantile = (sorted: readonly number[], share: number) =>
  sorted.length ? sorted[Math.max(0, Math.ceil(share * sorted.length - 1e-9) - 1)] : null

/** Mean of `values` with a 95% bootstrap interval. The values are per-input differences, so it is paired. */
export function bootstrapMean(values: readonly number[], resamples = 1000) {
  const n = values.length
  if (!n) return { value: 0, low: 0, high: 0 }
  let state = 0x2545f491
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const means = Array.from({ length: resamples }, () => {
    let sum = 0
    for (let i = 0; i < n; i++) sum += values[Math.floor(next() * n)]
    return sum / n
  }).sort((a, b) => a - b)
  return { value: values.reduce((a, b) => a + b, 0) / n, low: quantile(means, 0.025)!, high: quantile(means, 0.975)! }
}

/** Money is added up in millionths of a dollar, so totals are exact. */
export const toMicros = (usd: number) => Math.round(usd * 1e6)
export const toUsd = (micros: number) => micros / 1e6
