import { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { inkFor } from '@shared/themes'
import { applyFonts } from './fonts'

/**
 * Sets --accent-ink to a colour that reads on the accent in use (the theme's own if it does). Older
 * themes saved white text on light accents. Returns a function that takes it off again.
 */
export function fitAccentInk(root: HTMLElement, vars: Record<string, string>): () => void {
  root.style.removeProperty('--accent-ink')
  const css = getComputedStyle(root)
  const ink = inkFor(css.getPropertyValue('--accent').trim(), vars['--accent-ink'] ?? css.getPropertyValue('--accent-ink').trim())
  if (ink) root.style.setProperty('--accent-ink', ink)
  return () => root.style.removeProperty('--accent-ink')
}

/** Windows other than the main one look like it: density, the theme's colours and fonts, following light and dark */
export function useWindowLook(settings: Settings | null): void {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setDark(mq.matches)
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    root.dataset.density = settings.density
    root.dataset.mailcolors = settings.mailColors
    const applied = Object.entries(dark ? settings.themeVars : settings.themeVarsLight)
    for (const [k, v] of applied) root.style.setProperty(k, v)
    const unink = fitAccentInk(root, dark ? settings.themeVars : settings.themeVarsLight)
    const unfont = applyFonts(settings)
    return () => {
      for (const [k] of applied) root.style.removeProperty(k)
      unink()
      unfont()
    }
  }, [settings, dark])
}
