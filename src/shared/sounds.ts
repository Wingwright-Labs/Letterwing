import type { Account, Settings } from './types'

/**
 * A sound is a string:
 * - 'system': the desktop's own notification sound (Letterwing plays nothing itself)
 * - 'none': silence
 * - 'tone:<id>': one of Letterwing's built-in tones, made on the fly (no audio files, nothing to license)
 * - 'file:<name>': a sound file the user added, kept in Letterwing's sounds folder
 * - '' (on an account or sender): no choice of its own, use the next one up
 */
export type Sound = string
export type SoundEvent = 'newMail' | 'reminder' | 'sent'

/** One note of a built-in tone. Times in seconds; f2 glides the pitch to that frequency. */
export interface Note {
  f: number
  f2?: number
  t: number
  d: number
  type?: OscillatorType
  g?: number
}

export const TONES: { id: string; name: string; notes: Note[] }[] = [
  { id: 'chime', name: 'Chime', notes: [{ f: 1046.5, t: 0, d: 0.55 }, { f: 1568, t: 0.12, d: 0.8 }] },
  { id: 'droplet', name: 'Droplet', notes: [{ f: 620, f2: 1500, t: 0, d: 0.28 }] },
  {
    id: 'wingbeat',
    name: 'Wingbeat',
    notes: [
      { f: 880, t: 0, d: 0.14, type: 'triangle' },
      { f: 988, t: 0.09, d: 0.14, type: 'triangle' },
      { f: 1319, t: 0.18, d: 0.45, type: 'triangle' }
    ]
  },
  {
    id: 'bell',
    name: 'Soft bell',
    notes: [
      { f: 880, t: 0, d: 1.4 },
      { f: 2429, t: 0, d: 0.7, g: 0.25 },
      { f: 4752, t: 0, d: 0.35, g: 0.1 }
    ]
  },
  { id: 'pop', name: 'Pop', notes: [{ f: 380, f2: 950, t: 0, d: 0.1 }] },
  {
    id: 'marimba',
    name: 'Marimba',
    notes: [
      { f: 523, t: 0, d: 0.4 },
      { f: 2092, t: 0, d: 0.08, g: 0.2 },
      { f: 659, t: 0.15, d: 0.5 },
      { f: 2636, t: 0.15, d: 0.08, g: 0.2 }
    ]
  },
  {
    id: 'retro',
    name: 'Retro',
    notes: [
      { f: 660, t: 0, d: 0.08, type: 'square', g: 0.35 },
      { f: 990, t: 0.09, d: 0.14, type: 'square', g: 0.35 }
    ]
  },
  {
    id: 'ripple',
    name: 'Ripple',
    notes: [
      { f: 1175, t: 0, d: 0.25 },
      { f: 1397, t: 0.07, d: 0.25 },
      { f: 1760, t: 0.14, d: 0.25 },
      { f: 2093, t: 0.21, d: 0.5 }
    ]
  },
  {
    id: 'knock',
    name: 'Knock',
    notes: [
      { f: 180, f2: 120, t: 0, d: 0.09, type: 'triangle' },
      { f: 180, f2: 120, t: 0.16, d: 0.09, type: 'triangle' }
    ]
  },
  {
    id: 'sparkle',
    name: 'Sparkle',
    notes: [
      { f: 2093, t: 0, d: 0.18, g: 0.5 },
      { f: 2637, t: 0.05, d: 0.18, g: 0.5 },
      { f: 3136, t: 0.1, d: 0.18, g: 0.5 },
      { f: 4186, t: 0.15, d: 0.45, g: 0.4 }
    ]
  },
  {
    id: 'swoosh',
    name: 'Swoosh (sent)',
    notes: [{ f: 300, f2: 1800, t: 0, d: 0.32, type: 'sawtooth', g: 0.12 }]
  },
  {
    id: 'flutter',
    name: 'Wing flutter',
    notes: [
      { f: 1400, f2: 700, t: 0, d: 0.07, type: 'triangle', g: 0.22 },
      { f: 1300, f2: 650, t: 0.075, d: 0.07, type: 'triangle', g: 0.2 },
      { f: 1200, f2: 600, t: 0.15, d: 0.07, type: 'triangle', g: 0.18 },
      { f: 1100, f2: 560, t: 0.225, d: 0.07, type: 'triangle', g: 0.15 },
      { f: 1000, f2: 520, t: 0.3, d: 0.09, type: 'triangle', g: 0.12 }
    ]
  },
  {
    id: 'alarm',
    name: 'Gentle alarm',
    notes: [
      { f: 988, t: 0, d: 0.18 },
      { f: 988, t: 0.25, d: 0.18 },
      { f: 988, t: 0.5, d: 0.18 },
      { f: 1319, t: 0.75, d: 0.5 }
    ]
  }
]

/** Sounds people can add: kept under this name pattern in the sounds folder */
export const SOUND_FILE = /^[A-Za-z0-9 _.()-]{1,80}\.(wav|mp3|ogg|oga|opus|flac|m4a|webm)$/i

export function soundLabel(s: Sound): string {
  if (s === 'system') return 'System sound'
  if (s === 'none' || !s) return 'No sound'
  if (s.startsWith('tone:')) return TONES.find((t) => t.id === s.slice(5))?.name ?? 'Tone'
  if (s.startsWith('file:')) return s.slice(5).replace(/-[0-9a-f]{6}(?=\.[^.]+$)/, '')
  return s
}

/** A sender rule matches a whole address ("boss@firm.com") or a domain ("@firm.com" or "firm.com", subdomains too) */
export function senderMatches(rule: string, address: string): boolean {
  const r = rule.trim().toLowerCase()
  const a = address.trim().toLowerCase()
  if (!r || !a) return false
  if (r.includes('@') && !r.startsWith('@')) return a === r
  const domain = r.replace(/^@/, '')
  const host = a.split('@')[1] ?? ''
  return host === domain || host.endsWith('.' + domain)
}

/** Quiet hours wrap past midnight when they end before they start (22 to 7) */
export function inQuietHours(s: Pick<Settings, 'quietHours'>, at: Date): boolean {
  const q = s.quietHours
  if (!q?.on || q.start === q.end) return false
  const h = at.getHours() + at.getMinutes() / 60
  return q.start < q.end ? h >= q.start && h < q.end : h >= q.start || h < q.end
}

/**
 * Which sound to play: a matching sender first (new mail only), then the account's own choice, then the general one.
 * Quiet hours make everything silent.
 */
export function chooseSound(event: SoundEvent, s: Settings, account: Account | undefined, at: Date, from?: string): Sound {
  if (inQuietHours(s, at)) return 'none'
  if (event === 'newMail' && from) {
    const rule = s.senderSounds.find((r) => r.sound && senderMatches(r.match, from))
    if (rule) return rule.sound
  }
  const own = account?.sounds?.[event]
  if (own) return own
  return s.sounds[event]
}
