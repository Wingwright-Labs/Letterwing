import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Account, Settings } from '@shared/types'

/**
 * Settings → About → Export and Import: every setting, and each mailbox's own (name, badge, signatures...) by
 * its address, in a file to move to another computer or keep. Passwords and sign-in tokens are never in it:
 * they're in the system keyring, not in settings. The one setting that is a secret is left out too.
 */

/** Settings never written to the file (or read from one): a secret, and what only means something here */
const LEFT_OUT = new Set<keyof Settings>(['googleClientSecret', 'seenVersion'])

/** What's kept of each account: how it looks and writes, not how it signs in */
const ACCOUNT_KEYS = ['name', 'label', 'color', 'senderName', 'signature', 'signatureOnReplies', 'replySignature', 'signatures', 'signatureForNew', 'signatureForReplies', 'caldavUrl', 'smimeSign', 'sounds', 'teamsApp'] as const
type AccountPart = Pick<Account, (typeof ACCOUNT_KEYS)[number]>

export interface SettingsFile {
  app: 'Letterwing'
  kind: 'settings'
  version: string
  saved: string
  settings: Partial<Settings>
  accounts: ({ email: string } & Partial<AccountPart>)[]
}

export function settingsFile(settings: Settings, accounts: Account[], version: string, now = new Date()): SettingsFile {
  const kept = Object.fromEntries(Object.entries(settings).filter(([k]) => k in DEFAULT_SETTINGS && !LEFT_OUT.has(k as keyof Settings))) as Partial<Settings>
  return {
    app: 'Letterwing',
    kind: 'settings',
    version,
    saved: now.toISOString(),
    settings: kept,
    accounts: accounts.map((a) => ({ email: a.email, ...Object.fromEntries(ACCOUNT_KEYS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])) }))
  }
}

/**
 * A settings file read back: only settings Letterwing knows, of the right kind, and account parts for the
 * mailboxes here (matched by address). Throws if it isn't a Letterwing settings file.
 */
export function readSettingsFile(text: string, accounts: Account[]): { settings: Partial<Settings>; accounts: { id: string; patch: Partial<Account> }[] } {
  let data: Partial<SettingsFile>
  try {
    data = JSON.parse(text) as Partial<SettingsFile>
  } catch {
    throw new Error("That file isn't a Letterwing settings file.")
  }
  if (data?.app !== 'Letterwing' || data.kind !== 'settings' || !data.settings || typeof data.settings !== 'object') throw new Error("That file isn't a Letterwing settings file.")
  const settings: Partial<Settings> = {}
  for (const [k, v] of Object.entries(data.settings)) {
    const key = k as keyof Settings
    if (!(key in DEFAULT_SETTINGS) || LEFT_OUT.has(key)) continue
    const want = DEFAULT_SETTINGS[key]
    const same = Array.isArray(want) ? Array.isArray(v) : want !== null && typeof want === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v) : typeof v === typeof want
    if (same) (settings as Record<string, unknown>)[key] = v
  }
  const out: { id: string; patch: Partial<Account> }[] = []
  for (const part of Array.isArray(data.accounts) ? data.accounts : []) {
    const here = accounts.find((a) => a.email.toLowerCase() === String(part?.email ?? '').toLowerCase())
    if (!here) continue
    const patch = Object.fromEntries(ACCOUNT_KEYS.filter((k) => part[k] !== undefined).map((k) => [k, part[k]])) as Partial<Account>
    if (Object.keys(patch).length) out.push({ id: here.id, patch })
  }
  return { settings, accounts: out }
}
