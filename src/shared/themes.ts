/**
 * Theme presets: starting points for each mode (Settings → Appearance → Colours). "Standard" is the
 * built-in palette in styles.css. A preset only sets CSS variables, the same as the colour pickers.
 */
export type ThemeMode = 'dark' | 'light'

/** The built-in palette, for the preset swatches and the contrast checks */
export const BASE: Record<ThemeMode, Record<string, string>> = {
  dark: { '--bg-0': '#0b0d12', '--bg-1': '#11141b', '--bg-2': '#181c25', '--text': '#dfe4ee', '--text-dim': '#9aa3b5', '--accent': '#6c8cff', '--accent-ink': '#0b0d12' },
  light: { '--bg-0': '#ffffff', '--bg-1': '#f5f6f8', '--bg-2': '#eaecf0', '--text': '#1b1f27', '--text-dim': '#4d5566', '--accent': '#3b5fd9', '--accent-ink': '#ffffff' }
}

const full = (bg0: string, bg1: string, bg2: string, bg3: string, border: string, text: string, dim: string, faint: string, accent: string, ink: string) => ({
  '--bg-0': bg0,
  '--bg-1': bg1,
  '--bg-2': bg2,
  '--bg-3': bg3,
  '--border': border,
  '--text': text,
  '--text-dim': dim,
  '--text-faint': faint,
  '--accent': accent,
  '--accent-ink': ink,
  '--unread': accent
})

export const PRESETS: Record<ThemeMode, Record<string, Record<string, string>>> = {
  dark: {
    Standard: {},
    Verdigris: {
      '--accent': '#3ddc84',
      '--bg-0': '#080c0a',
      '--bg-1': '#0d1411',
      '--bg-2': '#18241f',
      '--bg-3': '#1f2e27',
      '--border': '#1f2c26',
      '--unread': '#3ddc84'
    },
    // Deep navy, cyan accent
    Midnight: full('#0a1020', '#0f1729', '#172238', '#1e2b45', '#22304d', '#e2e8f5', '#9fb0cc', '#66789a', '#38bdf8', '#04121c'),
    // Dark green, amber accent
    Forest: full('#0b120d', '#101a13', '#18261c', '#203225', '#223527', '#e3ecdf', '#a3b59f', '#6c8068', '#f0b429', '#1a1200'),
    // Aubergine, rose accent
    Plum: full('#150d17', '#1c1220', '#2a1b2f', '#34223a', '#3a2740', '#f0e4f0', '#c0a6c2', '#866d89', '#f472b6', '#22061a')
  },
  light: {
    Standard: {},
    Verdigris: {
      '--accent': '#177a45',
      '--unread': '#177a45',
      '--bg-1': '#f3f8f5',
      '--bg-2': '#e5eee8',
      '--bg-3': '#d8e5dc',
      '--border': '#d3e0d7'
    },
    // Warm off-white, ink-black text, ink-blue accent
    Paper: full('#fffdf8', '#f7f3ea', '#eee8db', '#e4dccb', '#e0d8c6', '#1c1a16', '#4f4a40', '#8a8374', '#2f4a8a', '#ffffff'),
    // Beige, terracotta accent
    Sand: full('#fffaf3', '#f6ecdf', '#eddfcc', '#e3d2bb', '#e0cfb6', '#2a1f14', '#5e4b37', '#97836c', '#b4532a', '#ffffff'),
    // Cool grey-blue, teal accent
    Mist: full('#fbfcfe', '#eef2f6', '#e1e8ef', '#d4dde7', '#d0dae5', '#17212b', '#455565', '#7d8b99', '#0f7c80', '#ffffff')
  }
}

/** A preset's colours with the built-in ones filling the gaps */
export const presetColours = (mode: ThemeMode, vars: Record<string, string>): Record<string, string> => ({ ...BASE[mode], ...vars })

/** Dark text for light accents */
export const DARK_INK = '#0b0d12'

/**
 * Text colour for buttons and badges on the accent: the theme's own ink when it reads well (4.5:1),
 * otherwise white or dark, whichever stands out more. Accents that aren't #rrggbb keep the theme's ink.
 */
export function inkFor(accent: string, ink?: string): string | undefined {
  if (!/^#[0-9a-f]{6}$/i.test(accent)) return ink
  if (ink && /^#[0-9a-f]{6}$/i.test(ink) && contrast(ink, accent) >= 4.5) return ink
  return contrast('#ffffff', accent) >= contrast(DARK_INK, accent) ? '#ffffff' : DARK_INK
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21) */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
