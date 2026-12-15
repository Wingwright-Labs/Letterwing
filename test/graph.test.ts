/**
 * GraphConnector against a fake Graph (global fetch replaced): partial delta entries must be fetched
 * in full, never stored as blank messages.
 */
import assert from 'node:assert/strict'
import type { Account } from '../src/shared/types'
import { GraphConnector } from '../src/main/connectors/graph'

const full = (id: string, subject: string) => ({
  id, subject, from: { emailAddress: { name: 'MrVeee', address: 'mr@veee.test' } }, toRecipients: [],
  receivedDateTime: '2026-11-16T09:09:00Z', bodyPreview: 'Testing more', isRead: false, flag: { flagStatus: 'notFlagged' },
  hasAttachments: false, internetMessageId: `<${id}@veee.test>`, conversationId: 'c1'
})
const calls: string[] = []
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? 'GET'} ${url}`)
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  if (url.includes('/messages/delta') || url.includes('deltatoken')) {
    // A new message arrives as only its read state, another one in full, one deleted
    return json({ value: [{ id: 'new1', isRead: false }, full('ok1', 'Complete'), { id: 'del1', '@removed': { reason: 'deleted' } }, { id: 'gone1', isRead: true }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?deltatoken=2' })
  }
  if (url.endsWith('/$batch')) {
    const { requests } = JSON.parse(String(init!.body)) as { requests: { id: string; url: string }[] }
    // ok1 came complete, but is read again for Outlook's replied / forwarded marker (delta can't include it)
    return json({
      responses: requests.map((r) =>
        r.id === 'gone1'
          ? { id: r.id, status: 404 }
          : { id: r.id, status: 200, body: r.id === 'ok1' ? { ...full(r.id, 'Complete'), singleValueExtendedProperties: [{ id: 'Integer 0x1081', value: '102' }] } : full(r.id, 'Hello from Gmail') }
      )
    })
  }
  return json({ value: [] })
}) as typeof fetch

const account = { id: 'm', kind: 'microsoft', name: 'Work', email: 'me@work.test', label: 'W', color: '#000', auth: 'oauth' } as Account
const c = new GraphConnector(account, async () => 'token')
const state = JSON.stringify({ delta: 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?deltatoken=1', oldest: 0, done: false })
const r = await c.syncFolder('inbox', state, 50)

const byId = new Map(r.upserts.map((u) => [u.remoteId, u]))
assert.equal(byId.get('new1')?.subject, 'Hello from Gmail', 'partial entry fetched in full')
assert.equal(byId.get('new1')?.from?.name, 'MrVeee')
assert.equal(byId.get('new1')?.date, Date.parse('2026-11-16T09:09:00Z'), 'real received time, not "now"')
assert.equal(byId.get('ok1')?.subject, 'Complete')
assert.equal(byId.get('ok1')?.answered, 'reply', "Outlook's replied marker")
assert.equal(byId.get('new1')?.answered, undefined)
assert.ok(calls.some((x) => x.includes('$batch')), 'changed messages read with the marker')
assert.ok(!byId.has('gone1'), 'a message deleted before we could fetch it is not stored')
assert.deepEqual(r.deletes.sort(), ['del1', 'gone1'])
assert.ok(r.upserts.every((u) => u.subject !== '(no subject)' && u.from), 'nothing blank')
assert.equal(calls.filter((x) => x.includes('$batch')).length, 1, 'one batch for the partial entries')
assert.equal(JSON.parse(r.state).delta, 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?deltatoken=2')
// Report junk: v1.0 lacks reportMessage here, beta has it -> reported through beta, no plain move needed
{
  const seen: string[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push(`${init?.method} ${url}`)
    if (url.includes('/v1.0/me/messages/') && url.endsWith('/reportMessage'))
      return new Response(JSON.stringify({ error: { code: 'BadRequest', message: "Resource not found for the segment 'reportMessage'." } }), { status: 400 })
    if (url.includes('/beta/me/messages/') && url.endsWith('/reportMessage')) return new Response(null, { status: 202 })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  const r = new GraphConnector(account, async () => 'token')
  assert.equal(await r.report('inbox', ['m1', 'm2'], 'junk'), true)
  assert.deepEqual(seen, [
    'POST https://graph.microsoft.com/v1.0/me/messages/m1/reportMessage',
    'POST https://graph.microsoft.com/beta/me/messages/m1/reportMessage',
    'POST https://graph.microsoft.com/beta/me/messages/m2/reportMessage'
  ], 'probes once, then uses what worked')

  // Not junk: Microsoft's documented action (back to the Inbox, sender unblocked)
  const nj: string[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    nj.push(`${init?.method} ${url} ${init?.body}`)
    return new Response(null, { status: 202 })
  }) as typeof fetch
  assert.equal(await new GraphConnector(account, async () => 'token').report('junk', ['m9'], 'notJunk'), true)
  assert.deepEqual(nj, ['POST https://graph.microsoft.com/v1.0/me/messages/m9/markAsNotJunk {"moveToInbox":true}'])

  // Nowhere to report: says so, so the caller just moves the messages
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 404 })) as unknown as typeof fetch
  assert.equal(await new GraphConnector(account, async () => 'token').report('inbox', ['m1'], 'phish'), false)
}
// A link in a server answer pointing anywhere but Microsoft Graph never gets the sign-in token
const before = calls.length
await assert.rejects(c.call('https://evil.test/steal'), /Refusing to send the Microsoft 365 sign-in to evil\.test/)
assert.equal(calls.length, before, 'no request was made')
// ---- A shared mailbox: its own address in every URL; sending as it, or from you on its behalf
const mime = { mime: async () => Buffer.from('From: support@work.test\r\n\r\nHi'), mimeWithoutAttachments: async () => Buffer.from(''), attachments: [], envelope: { from: 'support@work.test', to: ['x@y.test'] }, options: { important: false, readReceipt: false, deliveryReceipt: false } }
const shared = { ...account, id: 's', email: 'support@work.test', sharedVia: 'm' } as Account
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  calls.push(`${init?.method ?? 'GET'} ${url}`)
  return init?.method === 'POST' ? new Response(null, { status: 202 }) : new Response(JSON.stringify({ value: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch
calls.length = 0
await new GraphConnector(shared, async () => 'token').listFolders()
assert.ok(calls.length && calls.every((x) => x.includes('/users/support%40work.test/')), `shared folders from the shared mailbox: ${calls.join(', ')}`)
calls.length = 0
await new GraphConnector(shared, async () => 'token').send(mime)
assert.deepEqual(calls, ['POST https://graph.microsoft.com/v1.0/users/support%40work.test/sendMail'], 'send as: from the mailbox itself')
calls.length = 0
await new GraphConnector({ ...shared, sendAs: 'behalf' }, async () => 'token').send(mime)
assert.deepEqual(calls, ['POST https://graph.microsoft.com/v1.0/me/sendMail'], 'on behalf: from your own mailbox')
calls.length = 0
await new GraphConnector(account, async () => 'token').send(mime)
assert.deepEqual(calls, ['POST https://graph.microsoft.com/v1.0/me/sendMail'], 'your own mailbox as before')

console.log('graph tests passed')
