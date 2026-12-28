'use client'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { THEME_KEY } from './theme-script.ts'

const THEMES = [{ id: 'light', name: 'Light', Icon: Sun }, { id: 'system', name: 'Same as this device', Icon: Monitor }, { id: 'dark', name: 'Dark', Icon: Moon }] as const
type Theme = (typeof THEMES)[number]['id']

/** Light, dark, or whatever the device uses. Kept in this browser. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>('system')
  // Read after the first paint, because the server can't know it.
  useEffect(() => { const saved = document.documentElement.dataset.theme; if (saved === 'light' || saved === 'dark') setTheme(saved) }, [])
  const choose = (next: Theme) => {
    setTheme(next)
    if (next === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = next
    try { if (next === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, next) } catch { /* Lasts until the page closes. */ }
  }
  return (
    <div className="segments icons" role="group" aria-label="Theme">
      {THEMES.map(({ id, name, Icon }) => <button key={id} type="button" aria-pressed={theme === id} aria-label={name} title={name} onClick={() => choose(id)}><Icon aria-hidden /></button>)}
    </div>
  )
}
