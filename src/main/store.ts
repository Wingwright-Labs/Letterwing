import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRESETS } from '@shared/keys'
import type { Account, Settings } from '@shared/types'
import { emptySentLog, type SentLog } from '@shared/surprises'

const dir = (): string => {
  const d = app.getPath('userData')
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  return d
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(join(dir(), file), 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Write via a temp file so a crash mid-write can't leave half a JSON file */
function writeJson(file: string, value: unknown): void {
  const path = join(dir(), file)
  writeFileSync(path + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

export const DEFAULT_SETTINGS: Settings = {
  readingPane: 'right',
  theme: 'system',
  layout: 'auto',
  blockedSenders: [],
  mailColors: 'theme',
  appFont: '',
  mailFont: '',
  mailFontSize: 11,
  density: 'comfortable',
  themeVars: {},
  themeVarsLight: {},
  loadRemoteImages: false,
  conversations: true,
  markRead: 'leave',
  markReadAfter: 5,
  undoSendSeconds: 5,
  composeInWindow: false,
  autoEmoji: true,
  surprises: { on: true, off: [] },
  templates: [],
  savedSearches: [],
  keepMail: '3m',
  offlineDays: 30,
  encryptMail: false,
  threadView: 'conversation',
  icsSubscriptions: [],
  hiddenCalendars: [],
  calendarColors: {},
  calendarColorBy: 'calendar',
  calendarScope: 'all',
  folderPrefs: {},
  calendarView: 'workweek',
  workDayStart: 8,
  workDayEnd: 17,
  reminderMinutes: 15,
  autoUpdate: true,
  closeToTray: true,
  closeAction: 'tray',
  startAtLogin: 'off',
  zoom: 100,
  readingTextSize: 100,
  unreadBadge: true,
  notifications: true,
  autoHide: { on: true, seconds: 0 },
  quietCalendars: [],
  ruleAlerts: [],
  historyDays: 90,
  saveMailFolder: '',
  saveMailStart: 'chosen',
  sounds: { newMail: 'system', reminder: 'system', sent: 'none' },
  senderSounds: [],
  soundVolume: 70,
  quietHours: { on: false, start: 22, end: 7 },
  soundWhenFocused: true,
  keymapPreset: 'classic',
  keybindings: {},
  syncInterval: 5,
  microsoftClientId: '',
  googleClientId: '',
  googleClientSecret: ''
}

const clampPercent = (v: unknown, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : 100)

export function getSettings(): Settings {
  const s = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>('settings.json', {}) }
  // A scheme name from an older version falls back to the default
  if (!(s.keymapPreset in PRESETS)) s.keymapPreset = 'classic'
  s.sounds = { ...DEFAULT_SETTINGS.sounds, ...s.sounds }
  // Older versions only had the tray tick box
  if (!(s.closeAction as string | undefined) || !['tray', 'minimize', 'quit', 'ask'].includes(s.closeAction)) s.closeAction = s.closeToTray === false ? 'quit' : 'tray'
  s.quietHours = { ...DEFAULT_SETTINGS.quietHours, ...s.quietHours }
  if (!['off', 'open', 'tray'].includes(s.startAtLogin)) s.startAtLogin = 'off'
  s.zoom = clampPercent(s.zoom, 50, 200)
  s.readingTextSize = clampPercent(s.readingTextSize, 50, 300)
  return s
}

/**
 * Where saving mail (EML, MSG, PDF) and opening a saved message start: the folder chosen in Settings, or
 * Downloads when none is set or the chosen one is gone (a removed USB stick, a deleted folder).
 */
export function mailFolder(): string {
  const s = getSettings()
  const isFolder = (dir: string | undefined): dir is string => {
    try {
      return !!dir && statSync(dir).isDirectory()
    } catch {
      return false // gone
    }
  }
  const last = readJson<{ folder?: string }>('mail-folder.json', {}).folder
  if (s.saveMailStart === 'last' && isFolder(last)) return last
  return isFolder(s.saveMailFolder) ? s.saveMailFolder : app.getPath('downloads')
}

/**
 * The folder mail was just saved to (or a saved message opened from), for "start in the last folder".
 * Kept in a file of its own, so saving Settings (which writes them all) can't put back an older one.
 */
export function rememberMailFolder(dir: string): void {
  if (dir) writeJson('mail-folder.json', { folder: dir })
}

/** How many mails were sent with Letterwing on this computer, and which milestones were reached (little surprises) */
/** Sent mail counted on this computer (milestones, the flight log), with anything missing filled in */
export function surpriseState(): SentLog {
  const s = readJson<Partial<SentLog>>('surprises.json', {})
  const base = emptySentLog(new Date())
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : {})
  return {
    sent: typeof s.sent === 'number' ? s.sent : 0,
    milestones: Array.isArray(s.milestones) ? s.milestones : [],
    days: obj(s.days),
    months: obj(s.months),
    busiest: s.busiest && typeof s.busiest.n === 'number' ? s.busiest : null,
    longest: typeof s.longest === 'number' ? s.longest : 0,
    since: typeof s.since === 'string' ? s.since : base.since,
    yearShown: typeof s.yearShown === 'number' ? s.yearShown : 0
  }
}

export function saveSurpriseState(s: SentLog): void {
  writeJson('surprises.json', s)
}

/** When Letterwing was installed on this computer: when its profile folder was made (Letterwing's birthday) */
export function installedAt(): number {
  try {
    const st = statSync(dir())
    return st.birthtimeMs || st.ctimeMs
  } catch {
    return 0
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch }
  writeJson('settings.json', next)
  return next
}

export function getAccounts(): Account[] {
  return readJson<Account[]>('accounts.json', [])
}

export function saveAccounts(accounts: Account[]): void {
  writeJson('accounts.json', accounts)
}

/**
 * Passwords and OAuth tokens, encrypted with the OS keyring (KWallet /
 * libsecret on Linux, DPAPI on Windows, Keychain on macOS). Refuses to store
 * anything if the keyring is unavailable rather than falling back to plain text.
 */
type SecretMap = Record<string, string>

/**
 * A secret IS saved but the keyring can't decrypt it right now: the keyring is locked, isn't running yet, or a
 * different one answered (on Linux an app can ask before KWallet is up and get an empty GNOME Keyring). The saved
 * sign-in is fine, so this must never read as "not signed in": removing the account would throw it away.
 */
export class KeyringError extends Error {
  constructor(who?: string) {
    const backend = safeStorage.getSelectedStorageBackend?.()
    super(
      `${who ? `${who}: ` : ''}Letterwing can't unlock your saved sign-in, because the system keyring isn't available or isn't unlocked${backend ? ` (tried "${backend}")` : ''}. ` +
        `Your account is fine: don't remove it. Unlock KWallet or GNOME Keyring (logging out and back in usually does it), then restart Letterwing.`
    )
    this.name = 'KeyringError'
  }
}

/** The saved secret, null if none is saved; throws KeyringError if one is saved but can't be decrypted */
export function getSecret(accountId: string, who?: string): string | null {
  const v = readJson<SecretMap>('secrets.json', {})[accountId]
  if (v === undefined) return null
  try {
    return safeStorage.decryptString(Buffer.from(v, 'base64'))
  } catch {
    throw new KeyringError(who)
  }
}

export function setSecret(accountId: string, value: string | null): void {
  if (value !== null && !safeStorage.isEncryptionAvailable()) {
    throw new Error(`No system keyring answered (Letterwing tried "${safeStorage.getSelectedStorageBackend?.() ?? 'unknown'}"). Start KWallet or GNOME Keyring and try again; Letterwing won't store passwords unencrypted.`)
  }
  const raw = readJson<SecretMap>('secrets.json', {})
  if (value === null) delete raw[accountId]
  else raw[accountId] = safeStorage.encryptString(value).toString('base64')
  writeJson('secrets.json', raw)
}

export function dataDir(): string {
  return dir()
}
