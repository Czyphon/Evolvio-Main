import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import { THEME_SCRIPT } from '../src/ui/theme-script.ts'
import './globals.css'

/** One family for everything. Its width axis does the work a second typeface would. */
const text = localFont({ src: '../src/fonts/special-gothic.woff2', weight: '400 700', display: 'swap', variable: '--font-text', declarations: [{ prop: 'font-stretch', value: '75% 125%' }] })
export const metadata: Metadata = {
  title: { default: 'Evolvio', template: '%s | Evolvio' },
  description: 'Test the data APIs you pay for on your own inputs, and find the cheapest order to call them in that is still good enough.',
}
export const viewport: Viewport = { themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ffffff' }, { media: '(prefers-color-scheme: dark)', color: '#11161f' }], colorScheme: 'light dark' }

export default function Layout({ children }: { children: ReactNode }) {
  // The script may set data-theme before React starts, so that one attribute is allowed to differ.
  return (
    <html lang="en" className={text.variable} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body>{children}</body>
    </html>
  )
}
