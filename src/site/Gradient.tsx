'use client'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { tilt, useStage } from '../home/motion.ts'
import { useCalm } from '../ui/measure.ts'
import type { GradientStage } from './gradient.ts'

/** Goes up whenever the page changes theme, by hand or with the device. */
export function useThemeStamp() {
  const [stamp, setStamp] = useState(0)
  useEffect(() => {
    const bump = () => setStamp((n) => n + 1), watch = new MutationObserver(bump), device = matchMedia('(prefers-color-scheme: dark)')
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    device.addEventListener('change', bump)
    return () => { watch.disconnect(); device.removeEventListener('change', bump) }
  }, [])
  return stamp
}
export const isDark = () => { const { theme } = document.documentElement.dataset; return theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches }

const NAMES = ['--g0', '--g1', '--g2', '--g3']
/** Fills its parent. `shift` runs from 0 to 1 and warms it up. Until it can draw, or if it can't, the stylesheet's own gradient shows. */
export function Gradient({ shift }: { shift?: RefObject<number> }) {
  const canvas = useRef<HTMLCanvasElement>(null), calm = useCalm(), stamp = useThemeStamp(), painted = useRef(-1), skip = useRef(false)
  useStage<GradientStage>(canvas, async (el) => (await import('./gradient.ts')).makeGradient(el), ({ seconds, width, height }, stage) => {
    if (!stage) return
    if (painted.current !== stamp) { stage.colors(NAMES); painted.current = stamp; canvas.current?.setAttribute('data-ready', '') }
    // It moves slowly, so every other frame is plenty.
    skip.current = !skip.current
    if (!skip.current) stage.draw({ seconds, width, height, at: tilt, shift: shift?.current ?? 0.35 })
  }, !calm)
  return <div className="gradient" aria-hidden="true">{!calm && <canvas ref={canvas} />}</div>
}
