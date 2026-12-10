import type { Settings } from '@shared/types'

const clean = (name: string) => name.replace(/[^\w\s.-]/g, '').trim()

/**
 * The chosen fonts as CSS variables on <html>: --font for the app (left alone when it's the built-in choice, so a
 * theme's own --font still counts) and --mail-font / --mail-font-size for the message editor, matching what
 * recipients get (see compose.ts).
 */
export function applyFonts(s: Settings): () => void {
  const root = document.documentElement
  const set: string[] = []
  const put = (k: string, v: string) => {
    root.style.setProperty(k, v)
    set.push(k)
  }
  if (clean(s.appFont)) put('--font', `'${clean(s.appFont)}', system-ui, sans-serif`)
  put('--mail-font', `${clean(s.mailFont) ? `'${clean(s.mailFont)}', ` : ''}Calibri, 'Segoe UI', Arial, sans-serif`)
  put('--mail-font-size', `${s.mailFontSize >= 6 && s.mailFontSize <= 36 ? s.mailFontSize : 11}pt`)
  return () => {
    for (const k of set) root.style.removeProperty(k)
  }
}

/** Fonts installed on this computer, for the font pickers; empty if the system won't say */
export async function installedFonts(): Promise<string[]> {
  try {
    const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts
    if (!query) return []
    return [...new Set((await query()).map((f) => f.family))].sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}
