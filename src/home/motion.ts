'use client'
import { useEffect, useRef, useState, type RefObject } from 'react'

export const clamp = (x: number) => Math.min(1, Math.max(0, x))
export const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
/** Turns how far a section has scrolled (0 to 1) into a scene number from 0 to `last`, giving each scene the same share. */
export const sceneAt = (progress: number, last: number) => Math.min(last, Math.max(0, progress * (last + 1) - 0.5))

/** Splits a tall section into equal scenes by scroll. `target` moves smoothly; `now` is the nearest scene. */
export function useScenes(section: RefObject<HTMLElement | null>, clock: RefObject<HTMLElement | null>, count: number, calm: boolean) {
  const target = useRef(0)
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (calm) return
    const move = () => {
      const box = section.current!.getBoundingClientRect()
      target.current = sceneAt(clamp(-box.top / (box.height - innerHeight)), count - 1)
      setNow(Math.round(target.current))
      clock.current?.querySelectorAll('i').forEach((bar, n) => bar.style.setProperty('--full', String(clamp(target.current - n + 0.5))))
    }
    move()
    addEventListener('scroll', move, { passive: true })
    addEventListener('resize', move)
    return () => { removeEventListener('scroll', move); removeEventListener('resize', move) }
  }, [section, clock, count, calm])
  const jump = (n: number) => {
    const el = section.current!
    scrollTo({ top: el.offsetTop + ((n + 0.5) / count) * (el.offsetHeight - innerHeight), behavior: 'smooth' })
  }
  return { target, now, jump }
}

/** Where the mouse is, from -0.5 to 0.5 each way, eased so things lean and don't jump. */
export const tilt = { x: 0, y: 0 }
const aim = { x: 0, y: 0 }
const follow = (e: PointerEvent) => { if (e.pointerType === 'mouse') { aim.x = e.clientX / innerWidth - 0.5; aim.y = e.clientY / innerHeight - 0.5 } }

/** A 3D scene. `detail` is how many pixels to draw per screen pixel. */
export interface Stage { stop: () => void; detail: (ratio: number) => void }
export interface Tick { seconds: number; gap: number; width: number; height: number }

/** Runs `frame` while the canvas is on screen, at a detail the computer can keep up with.
 *  The scene arrives once its code has loaded. If it can't be drawn, `frame` still runs without it. */
export function useStage<S extends Stage>(canvas: RefObject<HTMLCanvasElement | null>, load: (el: HTMLCanvasElement) => Promise<S>, frame: (tick: Tick, stage?: S) => void, on: boolean) {
  const latest = useRef({ load, frame })
  latest.current = { load, frame }
  useEffect(() => {
    const el = canvas.current
    if (!on || !el) return
    let stage: S | undefined, off = false, seen = false, pending = 0, last = 0, slow = 0, detail = Math.min(devicePixelRatio, 2)
    const run = (ms: number) => {
      pending = 0
      if (!seen || off) return
      const gap = Math.min(0.1, (ms - last) / 1000)
      slow = ms - last > 28 ? slow + 1 : Math.max(0, slow - 1)
      last = ms
      if (slow > 20 && detail > 0.75) { detail *= 0.75; slow = 0; stage?.detail(detail) }
      tilt.x += (aim.x - tilt.x) * (1 - Math.exp(-gap * 4))
      tilt.y += (aim.y - tilt.y) * (1 - Math.exp(-gap * 4))
      latest.current.frame({ seconds: ms / 1000, gap, width: el.clientWidth, height: el.clientHeight }, stage)
      pending = requestAnimationFrame(run)
    }
    addEventListener('pointermove', follow)
    const visible = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; if (seen && !pending) pending = requestAnimationFrame(run) })
    visible.observe(el)
    // Get it ready a screen early, so arriving doesn't stutter.
    const early = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      early.disconnect()
      latest.current.load(el).then((made) => {
        if (off) return made.stop()
        stage = made
        stage.detail(detail)
      }).catch((error) => console.warn('A 3D scene could not be drawn', error))
    }, { rootMargin: '100% 0px' })
    early.observe(el)
    return () => { off = true; removeEventListener('pointermove', follow); visible.disconnect(); early.disconnect(); cancelAnimationFrame(pending); stage?.stop() }
  }, [canvas, on])
}
