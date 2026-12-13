import { randomBytes } from 'node:crypto'
import * as db from './db'
import * as store from './store'
import { log } from './log'

/**
 * The key for "Encrypt mail on this computer": random, made the first time, and kept in the system keyring
 * like account sign-ins (Windows: the user's protected storage; macOS: Keychain; Linux: KWallet or GNOME
 * Keyring). Turning the setting off keeps the key, so text sealed earlier can still be opened.
 */
const KEY_NAME = 'letterwing:mail-key'

function mailKey(create: boolean): Buffer | null {
  const saved = store.getSecret(KEY_NAME, 'Encrypted mail')
  if (saved) return Buffer.from(saved, 'base64')
  if (!create) return null
  const key = randomBytes(32)
  // Throws, with what to do, when no keyring answers: the setting then stays off
  store.setSecret(KEY_NAME, key.toString('base64'))
  return key
}

/** Before turning encryption on: make sure there's a key in the keyring (throws if there can't be) */
export function ensureMailKey(): void {
  mailKey(true)
}

/** At start and when the setting changes: tell the database, then convert stored text in the background */
export function applyMailEncryption(): void {
  const on = store.getSettings().encryptMail
  let key: Buffer | null = null
  try {
    key = mailKey(on)
  } catch (e) {
    // Keyring locked or missing: sealed text reads as not downloaded and comes from the server again
    log.warn('[encrypted mail]', (e as Error).message)
  }
  db.setBodyEncryption(on, key)
  void convertAll()
}

let converting = false
async function convertAll(): Promise<void> {
  if (converting) return
  converting = true
  try {
    while (db.convertBodies() > 0) await new Promise((r) => setImmediate(r))
  } finally {
    converting = false
  }
}
