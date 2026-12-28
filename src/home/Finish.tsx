'use client'
import Link from 'next/link'
import { useEffect, useRef } from 'react'
import { useCalm } from '../ui/measure.ts'
import { ease } from './motion.ts'

/** The page ends on the logo at full width. It arrives as you reach it. `logo` is public/logo.svg, so the art lives in one place. */
export function Finish({ logo }: { logo: string }) {
  const calm = useCalm(), footer = useRef<HTMLElement>(null)
  useEffect(() => {
    if (calm) return
    const el = footer.current!
    const move = () => el.style.setProperty('--drawn', String(ease(0.75, 0.02, (el.getBoundingClientRect().bottom - innerHeight) / innerHeight)))
    move()
    addEventListener('scroll', move, { passive: true })
    addEventListener('resize', move)
    return () => { removeEventListener('scroll', move); removeEventListener('resize', move); el.style.removeProperty('--drawn') }
  }, [calm])
  return (
    <footer ref={footer}>
      <div className="wrap"><h2>Find out who to call first</h2><Link className="button primary" href="/app/new">Set up a test</Link></div>
      <div className="wrap finish-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />
      <p className="wrap">Every company, provider and result shown is made up. <a href="#main">Back to top</a></p>
    </footer>
  )
}
