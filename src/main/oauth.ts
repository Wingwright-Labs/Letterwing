import { shell } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Account } from '@shared/types'
import { oauthClients } from './signin'
import { getAccounts, getSecret, setSecret } from './store'
import { log } from './log'

/**
 * OAuth 2.0 for desktop apps: authorization code + PKCE, signing in through
 * the system browser with a loopback redirect (RFC 8252). No embedded login
 * window, so password managers, MFA and passkeys all work as normal.
 */

interface Provider {
  authorize: string
  token: string
  scopes: string[]
  clientId: string
  clientSecret?: string
  extra?: Record<string, string>
}

export interface TokenSet {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

/**
 * Microsoft permissions only some features need. Letterwing's own app lists them, so they're asked for at
 * sign-in with everything else (one approval covers rules too). With any other app registration they aren't,
 * so an organisation that hasn't approved them can still use mail and calendar; the feature asks when first used.
 */
export const MICROSOFT_RULES_SCOPES = ['MailboxSettings.ReadWrite']
/** Opening shared and delegated mailboxes, and sending from them (asked for only when one is added) */
export const MICROSOFT_SHARED_SCOPES = ['Mail.ReadWrite.Shared', 'Mail.Send.Shared']

/** The organisation (or the user) hasn't approved a permission a feature needs */
export class NeedsApprovalError extends Error {}

/** Where Microsoft sends an admin after approving Letterwing's app: registered as a web redirect on that app only */
const APPROVED_PAGE = 'https://wingwright-labs.github.io/Letterwing/approved.html'
const APP_WITH_APPROVED_PAGE = 'a7adea7d-e36a-4311-980a-efcea295ec90'

/**
 * The saved sign-in no longer works (expired, revoked, or it belongs to an earlier Letterwing app ID): the
 * user signs in again in the browser. `detail` keeps the provider's own words for logs and checks.
 */
export class NeedsSignInError extends Error {
  constructor(public detail = '') {
    super('needs you to sign in again.')
  }
}

function provider(account: Pick<Account, 'kind' | 'clientId' | 'tenant'>, extraScopes: string[] = []): Provider {
  const built = oauthClients()
  if (account.kind === 'microsoft') {
    const tenant = account.tenant || built.microsoft.tenant
    const clientId = account.clientId || built.microsoft.clientId
    if (!clientId) throw new Error("This copy of Letterwing wasn't built with Microsoft sign-in. Whoever builds it adds it once (docs/SETUP.md).")
    return {
      authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      scopes: ['offline_access', 'User.Read', 'Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', ...extraScopes],
      clientId,
      extra: { prompt: 'select_account' }
    }
  }
  if (account.kind === 'google') {
    const clientId = account.clientId || built.google.clientId
    if (!clientId) throw new Error("This copy of Letterwing wasn't built with Google sign-in. Whoever builds it adds it once (docs/SETUP.md).")
    return {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      scopes: ['https://mail.google.com/', 'https://www.googleapis.com/auth/calendar', 'openid', 'email'],
      clientId,
      // Google issues "installed app" clients with a secret that isn't actually secret; PKCE is what protects the flow.
      clientSecret: built.google.clientSecret || undefined,
      extra: { access_type: 'offline', prompt: 'consent' }
    }
  }
  throw new Error(`Accounts of kind "${account.kind}" don't use OAuth`)
}

const b64url = (b: Buffer): string => b.toString('base64url')

/** Stops the sign-in that's waiting for the browser, if any (the Cancel button) */
let cancelWaiting: (() => void) | null = null
export function cancelSignIn(): void {
  cancelWaiting?.()
}

/**
 * The link an organisation's admin opens to approve Letterwing for everyone there, asking for exactly
 * the permissions Letterwing requests (so a permission missing from an earlier approval is included).
 * Null for accounts that don't need it.
 */
export function adminConsentUrl(account: Pick<Account, 'kind' | 'clientId' | 'tenant' | 'email'>): string | null {
  if (account.kind !== 'microsoft') return null
  const p = provider(account)
  const domain = account.email.split('@')[1]
  if (!domain) return null
  // Microsoft's admin approval page (the sign-in page no longer takes prompt=admin_consent). ".default" is every
  // permission on the app registration, the optional rules one included, so one approval covers every feature.
  const url = new URL(`https://login.microsoftonline.com/${encodeURIComponent(domain)}/v2.0/adminconsent`)
  url.searchParams.set('client_id', p.clientId)
  url.searchParams.set('scope', 'https://graph.microsoft.com/.default')
  // Letterwing's own app ends on a page that says whether it worked; any other app registration has only localhost
  url.searchParams.set('redirect_uri', p.clientId === APP_WITH_APPROVED_PAGE ? APPROVED_PAGE : 'http://localhost/callback')
  return url.toString()
}

/** Opens the browser, waits for the redirect and returns the tokens. Times out after 5 minutes. */
export async function signIn(account: Pick<Account, 'kind' | 'clientId' | 'tenant' | 'email'>, extraScopes: string[] = []): Promise<TokenSet> {
  if (account.kind === 'microsoft' && provider(account).clientId === APP_WITH_APPROVED_PAGE) extraScopes = [...new Set([...extraScopes, ...MICROSOFT_RULES_SCOPES])]
  const p = provider(account, extraScopes)
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const error = url.searchParams.get('error_description') || url.searchParams.get('error')
      const ok = !error && url.searchParams.get('state') === state && url.searchParams.get('code')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><title>Letterwing</title><body style="font-family:system-ui;padding:3em">
        <h2>${ok ? 'Signed in.' : 'Sign-in failed.'}</h2><p>${ok ? 'You can close this tab and return to Letterwing.' : 'Return to Letterwing for details.'}</p>`)
      clearTimeout(timer)
      cancelWaiting = null
      server.close()
      if (ok) resolve({ code: url.searchParams.get('code')!, redirectUri })
      else reject(new Error(error ? `Sign-in failed: ${error}` : 'Sign-in failed: the response did not match this request.'))
    })
    let redirectUri = ''
    const timer = setTimeout(() => {
      server.close()
      cancelWaiting = null
      reject(new Error('Sign-in timed out after 5 minutes.'))
    }, 5 * 60_000)
    cancelWaiting = () => {
      clearTimeout(timer)
      server.close()
      cancelWaiting = null
      reject(new Error('Sign-in cancelled.'))
    }
    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://${account.kind === 'microsoft' ? 'localhost' : '127.0.0.1'}:${(server.address() as AddressInfo).port}/callback`
      const url = new URL(p.authorize)
      const params: Record<string, string> = {
        client_id: p.clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: p.scopes.join(' '),
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        login_hint: account.email,
        ...p.extra
      }
      for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v)
      shell.openExternal(url.toString())
    })
  })

  const { granted, ...tokens } = await exchange(p, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }, null)
  // Google lets people untick permissions on its page. Without the Gmail one the sign-in "works", then the
  // mail server refuses it with nothing more than "Command failed"
  if (account.kind === 'google' && granted !== undefined && !granted.split(' ').includes('https://mail.google.com/'))
    throw new Error(
      "Google didn't give Letterwing access to your mail. Click Sign in with Google again, and on Google's page tick the box for reading, writing, sending and deleting your Gmail (or Select all)."
    )
  return tokens
}

/**
 * New sign-in for an account being added: the browser must have signed in as the address typed (a browser
 * already signed in to another Google or Microsoft account can pick that one)
 */
export async function signInAs(account: Pick<Account, 'kind' | 'clientId' | 'tenant' | 'email'>): Promise<TokenSet> {
  const fresh = await signIn(account)
  // Google only: a Microsoft 365 address can be an alias of a differently named sign-in
  if (account.kind !== 'google') return fresh
  const who = await signedInAs(account as Account, fresh.accessToken).catch((): string[] => [])
  if (who.length && !who.includes(account.email.toLowerCase()))
    throw new Error(`You signed in as ${who[0]}, but the address you're adding is ${account.email}. Click Sign in again and choose ${account.email} on the sign-in page.`)
  return fresh
}

async function exchange(p: Provider, body: Record<string, string>, previousRefresh: string | null): Promise<TokenSet & { granted?: string }> {
  const form = new URLSearchParams({ client_id: p.clientId, ...body })
  if (p.clientSecret) form.set('client_secret', p.clientSecret)
  if (p.token.includes('microsoftonline')) form.set('scope', p.scopes.join(' '))
  const res = await post(p.token, form)
  const json = (await res.json()) as Record<string, unknown>
  if (!res.ok) {
    const detail = String(json.error_description ?? json.error ?? res.status)
    // A refresh the provider won't honour any more: only a fresh sign-in fixes it
    if (body.grant_type === 'refresh_token' && /^(invalid_grant|interaction_required|unauthorized_client)$/.test(String(json.error))) {
      log.warn('[oauth] saved sign-in refused:', detail)
      throw new NeedsSignInError(detail)
    }
    throw new Error(`Token request failed: ${detail}`)
  }
  return {
    accessToken: json.access_token as string,
    // Google omits the refresh token on refresh; keep the one we had.
    refreshToken: (json.refresh_token as string) ?? previousRefresh ?? '',
    expiresAt: Date.now() + ((json.expires_in as number) ?? 3600) * 1000,
    // The permissions actually given (Google: space-separated); only looked at right after signing in
    granted: typeof json.scope === 'string' ? json.scope : undefined
  }
}

/** Access tokens that include optional permissions, by account and permissions (kept in memory only) */
const scoped = new Map<string, { token: string; expiresAt: number }>()

/**
 * A valid access token for the account, refreshing (and saving) it when it is about to expire. With
 * `extraScopes`, one that also carries those optional permissions: got silently once they're approved,
 * otherwise a NeedsApprovalError.
 */
export async function accessToken(account: Account, extraScopes: string[] = []): Promise<string> {
  // A shared mailbox uses the sign-in of the account it was opened with, with the shared-mailbox permissions
  if (account.sharedVia) {
    const owner = getAccounts().find((a) => a.id === account.sharedVia)
    if (!owner) throw new NeedsSignInError('the account it was opened with was removed')
    return accessToken(owner, [...new Set([...MICROSOFT_SHARED_SCOPES, ...extraScopes])])
  }
  const raw = getSecret(account.id, account.name)
  if (!raw) throw new NeedsSignInError('no saved sign-in')
  const tokens = JSON.parse(raw) as TokenSet
  if (extraScopes.length) {
    const key = `${account.id} ${extraScopes.join(' ')}`
    const hit = scoped.get(key)
    if (hit && hit.expiresAt - 60_000 > Date.now()) return hit.token
    let fresh: TokenSet
    try {
      fresh = await exchange(provider(account, extraScopes), { grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, tokens.refreshToken)
    } catch (e) {
      const why = e instanceof NeedsSignInError ? e.detail : (e as Error).message
      if (/AADSTS(65001|65004|90094|90008|900941)|consent_required/i.test(why)) throw new NeedsApprovalError(why)
      throw e
    }
    // Microsoft refresh tokens aren't tied to permissions: keep the newest for the everyday token too
    setSecret(account.id, JSON.stringify({ ...tokens, refreshToken: fresh.refreshToken }))
    scoped.set(key, { token: fresh.accessToken, expiresAt: fresh.expiresAt })
    return fresh.accessToken
  }
  if (tokens.expiresAt - 60_000 > Date.now()) return tokens.accessToken
  const fresh = await exchange(provider(account), { grant_type: 'refresh_token', refresh_token: tokens.refreshToken }, tokens.refreshToken)
  setSecret(account.id, JSON.stringify(fresh))
  return fresh.accessToken
}

/**
 * POST to a token endpoint, retrying network hiccups. Node's fetch only says "fetch failed";
 * the reason (DNS, timeout, refused, TLS) is in error.cause, so put it in the message.
 */
async function post(url: string, body: URLSearchParams): Promise<Response> {
  const host = new URL(url).host
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(20_000) })
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause
      const why = cause?.code ?? cause?.message ?? (e as Error).message
      log.error(`[oauth] POST ${host} failed (attempt ${attempt}):`, why, cause ?? e)
      if (attempt >= 3) throw new Error(`Couldn't reach ${host} (${why}). Check your internet connection and try again.`)
      await new Promise((r) => setTimeout(r, 800 * attempt))
    }
  }
}

/**
 * Sign an existing account in again (its saved sign-in stopped working). Checks the browser sign-in is the
 * same mailbox before replacing anything, so picking the wrong account can't mix two mailboxes.
 */
export async function signInAgain(account: Account, extraScopes: string[] = []): Promise<void> {
  const fresh = await signIn(account, extraScopes)
  const who = await signedInAs(account, fresh.accessToken)
  const email = account.email.toLowerCase()
  if (who.length && !who.includes(email)) {
    throw new Error(`You signed in as ${who[0]}, but this account is ${account.email}. Click Sign in again and choose ${account.email}.`)
  }
  setSecret(account.id, JSON.stringify(fresh))
  for (const key of [...scoped.keys()]) if (key.startsWith(`${account.id} `)) scoped.delete(key)
}

/** The addresses the token belongs to; empty when the provider doesn't say (then there's nothing to compare) */
async function signedInAs(account: Account, token: string): Promise<string[]> {
  const url = account.kind === 'microsoft' ? 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName' : 'https://openidconnect.googleapis.com/v1/userinfo'
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return []
    const me = (await res.json()) as { mail?: string; userPrincipalName?: string; email?: string }
    return [me.mail, me.userPrincipalName, me.email].filter((x): x is string => !!x).map((x) => x.toLowerCase())
  } catch {
    return []
  }
}
