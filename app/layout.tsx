import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import './globals.css'

/** Headlines, set wide and heavy. */
const head = localFont({ src: '../src/fonts/anybody.woff2', weight: '100 900', display: 'swap', variable: '--font-head', declarations: [{ prop: 'font-stretch', value: '50% 150%' }] })
/** Everything else. */
const text = localFont({ src: '../src/fonts/special-gothic.woff2', weight: '400 700', display: 'swap', variable: '--font-text', declarations: [{ prop: 'font-stretch', value: '75% 125%' }] })
export const metadata: Metadata = {
  title: { default: 'Evolvio', template: '%s | Evolvio' },
  description: 'Test the data APIs you pay for on your own inputs, and find the cheapest order to call them in that is still good enough.',
}
export const viewport: Viewport = { themeColor: '#11161f', colorScheme: 'dark' }

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${head.variable} ${text.variable}`}><body>{children}</body></html>
}
