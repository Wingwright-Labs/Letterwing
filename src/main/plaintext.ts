import type { ServerSettings } from '@shared/types'

/** This computer: a local test server or a mail bridge app. Nothing unencrypted ever crosses a network. */
export function isThisComputer(host: string): boolean {
  return /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i.test(host.trim())
}

/** Security "None" sends the password in the clear: refused unless the server is on this computer */
export function checkSecurity(s: ServerSettings, what: 'Incoming (IMAP)' | 'Outgoing (SMTP)'): void {
  if (s.security === 'none' && !isThisComputer(s.host))
    throw new Error(`${what} security is set to "None", which would send your password unencrypted over the network. Choose SSL/TLS or STARTTLS. ("None" only works for a server on this computer.)`)
}

/** A CalDAV address that gets a password or sign-in token: https, or a server on this computer */
export function checkCalendarUrl(url: string): void {
  const u = new URL(url)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isThisComputer(u.hostname)))
    throw new Error(`The calendar address must start with https:// (${u.host} would get your password unencrypted).`)
}
