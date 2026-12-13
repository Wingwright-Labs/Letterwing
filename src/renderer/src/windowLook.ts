import { useEffect, useState } from 'react'
import type { Settings } from '@shared/types'
import { applyFonts } from './fonts'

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
    const unfont = applyFonts(settings)
    return () => {
      for (const [k] of applied) root.style.removeProperty(k)
      unfont()
    }
  }, [settings, dark])
}
