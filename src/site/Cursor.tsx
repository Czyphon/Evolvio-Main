'use client'
import { useEffect, useRef, useState } from 'react'
import { useCalm } from '../ui/measure.ts'

const PRESSABLE = 'a, button:not(:disabled), summary, label', NATIVE = 'input, textarea, select, [contenteditable]'

/** The pointer is a port, like the ones in every graph: a dot, and a ring that plugs into whatever can be pressed.
 *  Only for a real mouse. Touch, reduced motion and high contrast keep their own pointer. */
export function Cursor() {
  const calm = useCalm(), [on, setOn] = useState(false), dot = useRef<HTMLDivElement>(null), ring = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (calm) return setOn(false)
    const fine = matchMedia('(hover: hover) and (pointer: fine)'), forced = matchMedia('(forced-colors: active)'), check = () => setOn(fine.matches && !forced.matches)
    check()
    fine.addEventListener('change', check)
    return () => fine.removeEventListener('change', check)
  }, [calm])
  useEffect(() => {
    if (!on) return
    const root = document.documentElement, mouse = { x: innerWidth / 2, y: innerHeight / 2 }, now = { x: mouse.x, y: mouse.y, w: 34, h: 34, r: 17 }
    let target: Element | null = null, frame = 0, last = 0, seen = false
    const look = (el: Element | null) => {
      const native = !!el?.closest(NATIVE), next = native ? null : el?.closest(PRESSABLE) ?? null
      root.dataset.pointer = !seen || native ? 'native' : next ? 'press' : 'free'
      target = next
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      if (!seen) { seen = true; now.x = e.clientX; now.y = e.clientY }
      mouse.x = e.clientX
      mouse.y = e.clientY
      look(e.target instanceof Element ? e.target : null)
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const down = () => { root.dataset.pressed = '' }, up = () => { delete root.dataset.pressed }, leave = () => { seen = false; look(null) }
    const scrolled = () => look(document.elementFromPoint(mouse.x, mouse.y))
    const tick = (t: number) => {
      const gap = Math.min(0.05, (t - last) / 1000 || 0.016), ease = 1 - Math.exp(-gap * 16)
      last = t
      const box = target?.getBoundingClientRect(), small = box && box.width < 420 && box.height < 120 && box.width > 0
      // It wraps the thing, and leans a little toward the pointer inside it.
      const want = small
        ? { x: box.left + box.width / 2 + (mouse.x - box.left - box.width / 2) * 0.12, y: box.top + box.height / 2 + (mouse.y - box.top - box.height / 2) * 0.18, w: box.width + 12, h: box.height + 10, r: Math.min((box.height + 10) / 2, (parseFloat(getComputedStyle(target!).borderRadius) || 6) + 5) }
        : { x: mouse.x, y: mouse.y, w: target ? 50 : 34, h: target ? 50 : 34, r: target ? 25 : 17 }
      let still = true
      for (const k of ['x', 'y', 'w', 'h', 'r'] as const) { const by = want[k] - now[k]; now[k] += by * ease; if (Math.abs(by) > 0.1) still = false }
      if (dot.current) dot.current.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`
      if (ring.current) Object.assign(ring.current.style, { transform: `translate(${now.x - now.w / 2}px, ${now.y - now.h / 2}px)`, width: `${now.w}px`, height: `${now.h}px`, borderRadius: `${now.r}px` })
      frame = still ? 0 : requestAnimationFrame(tick)
    }
    root.dataset.pointer = 'native'
    addEventListener('pointermove', move, { passive: true })
    addEventListener('pointerdown', down)
    addEventListener('pointerup', up)
    addEventListener('scroll', scrolled, { passive: true })
    root.addEventListener('pointerleave', leave)
    return () => {
      cancelAnimationFrame(frame)
      delete root.dataset.pointer
      removeEventListener('pointermove', move)
      removeEventListener('pointerdown', down)
      removeEventListener('pointerup', up)
      removeEventListener('scroll', scrolled)
      root.removeEventListener('pointerleave', leave)
    }
  }, [on])
  return on ? <div className="cursor" aria-hidden="true"><div ref={ring} className="cursor-ring" /><div ref={dot} className="cursor-dot" /></div> : null
}
