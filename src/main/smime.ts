import type { Account, Outgoing, SmimeInfo } from '@shared/types'
import * as db from './db'
import * as store from './store'
import { isSmime, openSmime, protect, readP12, summarise, type CertSummary, type SmimeIdentity } from './smimeCore'
import { log } from './log'

/**
 * S/MIME for accounts: each account's own certificate and private key, kept in the system keyring like its
 * sign-in; certificates of people who sent signed mail, kept in the database to encrypt mail to them.
 */
const secretName = (accountId: string) => `smime:${accountId}`

export function identityFor(accountId: string): SmimeIdentity | null {
  try {
    const s = store.getSecret(secretName(accountId))
    return s ? (JSON.parse(s) as SmimeIdentity) : null
  } catch {
    // Keyring locked: as if there were none (encrypted mail says how to open it)
    return null
  }
}

export function identitySummary(accountId: string): CertSummary | null {
  const id = identityFor(accountId)
  return id ? summarise(id.cert) : null
}

/** A .p12/.pfx file for an account: must be for its address and still valid */
export function importIdentity(account: Account, file: Buffer, password: string): CertSummary {
  const id = readP12(file, password)
  const s = summarise(id.cert)
  if (!s.emails.includes(account.email.toLowerCase()))
    throw new Error(`This certificate is for ${s.emails.join(', ') || s.subject}, not ${account.email}. Choose the certificate for this address.`)
  if (s.notAfter < Date.now()) throw new Error(`This certificate expired on ${new Date(s.notAfter).toLocaleDateString()}.`)
  store.setSecret(secretName(account.id), JSON.stringify(id))
  return s
}

export function removeIdentity(accountId: string): void {
  store.setSecret(secretName(accountId), null)
}

/** A raw incoming message: the content to show, and what S/MIME says. Untouched when it isn't S/MIME. */
export function openRaw(raw: Buffer, accountId: string): { mime: Buffer; info?: SmimeInfo } {
  if (!isSmime(raw)) return { mime: raw }
  const o = openSmime(raw, undefined, identityFor(accountId))
  if (!o) return { mime: raw }
  // A good signature: keep the sender's certificate, so mail to them can be encrypted
  if (o.signerPem)
    try {
      const c = summarise(o.signerPem)
      for (const e of c.emails) db.saveCertificate(e, o.signerPem, c.notAfter)
    } catch (e) {
      // Not worth failing to show the message over
      log.warn('[smime] certificate not kept:', (e as Error).message)
    }
  return { mime: o.mime, info: o.info }
}

/** Addresses Letterwing has no certificate for: these can't get encrypted mail */
export function missingCertificates(addresses: string[]): string[] {
  const have = db.certificatesFor(addresses)
  return addresses.filter((a) => !have.has(a.toLowerCase()))
}

/** An outgoing message, signed and/or encrypted as asked */
export function protectOutgoing(mime: Buffer, account: Account, out: Outgoing): Buffer {
  if (!out.sign && !out.encrypt) return mime
  const id = identityFor(account.id)
  if (!id) throw new Error(`To sign or encrypt, add your certificate for ${account.email} in Settings → Accounts.`)
  let encryptTo: string[] | undefined
  if (out.encrypt) {
    const all = [...out.to, ...out.cc, ...out.bcc].map((a) => a.address)
    const missing = missingCertificates(all)
    if (missing.length)
      throw new Error(`Can't encrypt to ${missing.join(', ')}: Letterwing doesn't have their certificate yet. It gets one when they send you a signed message. Send without encryption, or ask them for a signed message first.`)
    // The sender too, so the Sent copy can be read
    encryptTo = [...db.certificatesFor(all).values(), id.cert]
  }
  return protect(mime, { ...(out.sign ? { sign: id } : {}), ...(encryptTo ? { encryptTo } : {}) })
}
