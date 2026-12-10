import assert from 'node:assert/strict'
import { safeStorage } from 'electron'
import type { Account } from '@shared/types'
import { accessToken, adminConsentUrl, NeedsApprovalError, NeedsSignInError } from '../src/main/oauth'
import { saveSettings, setSecret } from '../src/main/store'

// The admin's approval link: their organisation (by domain), exactly the permissions Letterwing asks for
const url = new URL(adminConsentUrl({ kind: 'microsoft', email: 'jo@acme.co.za', clientId: 'test-client' })!)
assert.equal(url.origin + url.pathname, 'https://login.microsoftonline.com/acme.co.za/v2.0/adminconsent', "Microsoft's admin approval page: the sign-in page refuses prompt=admin_consent")
assert.equal(url.searchParams.get('client_id'), 'test-client')
assert.equal(url.searchParams.get('prompt'), null)
assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost/callback', "someone's own app registration: localhost")
saveSettings({ microsoftClientId: 'a7adea7d-e36a-4311-980a-efcea295ec90' })
assert.equal(new URL(adminConsentUrl({ kind: 'microsoft', email: 'jo@acme.co.za' })!).searchParams.get('redirect_uri'), 'https://wingwright-labs.github.io/Letterwing/approved.html', "Letterwing's own app: a page that says it worked")
assert.equal(url.searchParams.get('scope'), 'https://graph.microsoft.com/.default', "every permission on the app registration, the optional rules one included")
assert.equal(adminConsentUrl({ kind: 'google', email: 'jo@gmail.com', clientId: 'x' }), null, 'Google needs no admin approval')

// A saved sign-in the provider refuses (expired, revoked, or from an earlier app ID): "sign in again", not a raw error
Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (v: string) => Buffer.from(v), decryptString: (b: Buffer) => b.toString() })
const acc = { id: 'm1', kind: 'microsoft', name: 'Work', email: 'jo@acme.co.za', auth: 'oauth', clientId: 'new-client' } as Account
let reply: { status: number; body: Record<string, unknown> } = { status: 400, body: {} }
globalThis.fetch = (async () => new Response(JSON.stringify(reply.body), { status: reply.status })) as typeof fetch
const run = async () => {
  try {
    await accessToken(acc)
    return null
  } catch (e) {
    return e
  }
}
const run2 = async (scopes: string[]) => {
  try {
    await accessToken(acc, scopes)
    return null
  } catch (e) {
    return e
  }
}
void (async () => {
  assert.ok((await run()) instanceof NeedsSignInError, 'nothing saved: sign in again')
  setSecret('m1', JSON.stringify({ accessToken: 'old', refreshToken: 'r', expiresAt: 0 }))
  reply = { status: 400, body: { error: 'invalid_grant', error_description: 'AADSTS70000: refresh token was issued to a different client' } }
  const e = await run()
  assert.ok(e instanceof NeedsSignInError)
  assert.match((e as NeedsSignInError).detail, /AADSTS70000/)
  // Optional permission not approved yet is still "ask your admin", not "sign in again"
  reply = { status: 400, body: { error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented' } }
  assert.ok((await run2(['MailboxSettings.ReadWrite'])) instanceof NeedsApprovalError)
  // A server hiccup isn't a reason to sign in again
  reply = { status: 503, body: { error: 'temporarily_unavailable' } }
  const busy = await run()
  assert.ok(busy instanceof Error && !(busy instanceof NeedsSignInError))
  console.log('oauth tests passed')
})()
