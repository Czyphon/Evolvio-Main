import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import './globals.css'

const overpass = localFont({
  src: '../src/fonts/overpass.woff2', weight: '100 900', display: 'swap', variable: '--overpass',
  // The letters sit high in this font's own box, so text would look off-center in buttons.
  declarations: [{ prop: 'ascent-override', value: '95%' }, { prop: 'descent-override', value: '25%' }],
})
export const metadata: Metadata = {
  title: { default: 'Evolvio', template: '%s | Evolvio' },
  description: 'Test the data APIs you pay for on your own inputs, and find the cheapest order to call them in that is still good enough.',
}
export const viewport: Viewport = { themeColor: '#0e1624', colorScheme: 'dark' }

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" className={overpass.variable}><body>{children}</body></html>
}
