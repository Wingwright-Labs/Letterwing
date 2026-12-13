import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import * as pending from '../src/main/pending'
import type { MailConnector } from '../src/main/connectors/types'
import { mentionsAttachment } from '../src/shared/attachHint'
import { log, readLogs, scrub } from '../src/main/log'

// Moves, deletes and flag changes on their way to the server: undo window, offline retry, refusals

db.openDb(':memory:')
const A = 'acct'
db.saveFolders(A, [
  { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 2, total: 3 },
  { id: 'Trash', name: 'Deleted Items', parentId: null, role: 'trash', unread: 0, total: 0 },
  { id: 'Junk', name: 'Junk', parentId: null, role: 'junk', unread: 0, total: 0 },
  { id: 'Work', name: 'Work', parentId: null, role: 'other', unread: 0, total: 0 }
])
const msg = (id: string, unread = true) => ({
  remoteId: id, subject: `Subject ${id}`, from: { name: 'Jo', address: 'jo@acme.co.za' }, to: [], date: 1000 + Number(id), preview: '',
  unread, flagged: false, hasAttachments: false, messageId: `<${id}@x>`, threadId: `<${id}@x>`
})
const sync = (folder: string, s: Partial<Parameters<typeof db.applySync>[2]>) =>
  db.applySync(A, folder, { upserts: [], flagUpdates: [], deletes: [], reset: false, state: 's', ...s })
sync('INBOX', { upserts: [msg('1'), msg('2'), msg('3', false)], reset: true })
const key = (id: string, folder = 'INBOX') => db.messageKey(A, folder, id)
const inbox = () => db.listMessages(A, 'INBOX', 10).map((m) => m.remoteId).sort()

// A fake server: records calls; `mode` decides what happens
const calls: string[] = []
let mode: 'ok' | 'offline' | 'refuse' = 'ok'
const offlineError = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })
const act = async (what: string) => {
  if (mode === 'offline') throw offlineError()
  if (mode === 'refuse') throw Object.assign(new Error('Item not found (404)'), { status: 404 })
  calls.push(what)
}
const server = {
  move: (f: string, ids: string[], to: string) => act(`move ${f} ${ids.join(',')} → ${to}`),
  remove: (f: string, ids: string[]) => act(`remove ${f} ${ids.join(',')}`),
  setFlags: (f: string, ids: string[], flags: object) => act(`flags ${f} ${ids.join(',')} ${JSON.stringify(flags)}`),
  report: async (f: string, ids: string[], action: string) => {
    await act(`report ${action} ${f} ${ids.join(',')}`)
    return true
  }
} as unknown as MailConnector
const errors: string[] = []
const arrived: string[] = []
pending.init({ connector: () => server, known: (id) => id === A, changed: () => {}, error: (t) => errors.push(t), arrived: (_a, f) => arrived.push(f) })

// 1. Undo inside the window: the server never hears of it, the message is back
{
  const id = pending.defer([key('1')], () => ({ dest: 'Trash' }))
  assert.ok(id)
  assert.deepEqual(inbox(), ['2', '3'], 'gone from the list at once')
  assert.ok(pending.undo(id!))
  assert.deepEqual(inbox(), ['1', '2', '3'], 'back after Undo')
  await pending.run()
  assert.deepEqual(calls, [], 'server untouched')
  assert.equal(pending.count(), 0)
  assert.equal(db.getFolder(A, 'INBOX')!.unread, 2, 'unread count restored')
}

// 2. After the window: the server is told; Undo is then too late
{
  const id = pending.defer([key('1')], () => ({ dest: 'Work' }), 0)
  await pending.run()
  assert.deepEqual(calls, ['move INBOX 1 → Work'])
  assert.deepEqual(arrived, ['Work'], 'the destination syncs')
  assert.equal(pending.undo(id!), false, 'too late')
  assert.deepEqual(inbox(), ['2', '3'])
  calls.length = 0
}

// 3. A sync while it waits doesn't bring the message back
{
  const id = pending.defer([key('2')], () => ({ dest: 'Trash' }))
  sync('INBOX', { upserts: [msg('2'), msg('3', false)] })
  assert.deepEqual(inbox(), ['3'], 'still hidden after a sync')
  pending.undo(id!)
  assert.deepEqual(inbox(), ['2', '3'])
}

// 4. Offline: waits, survives a restart, goes when the connection is back
{
  mode = 'offline'
  pending.defer([key('2')], () => ({ dest: 'Trash' }), 0)
  await pending.run()
  assert.equal(pending.count(), 1, 'kept while offline')
  assert.deepEqual(inbox(), ['3'], 'stays deleted here, not put back')
  assert.ok(pending.summary().lastError?.includes('fetch failed'))
  // Restart
  pending.reload()
  assert.equal(pending.count(), 1, 'survives a restart')
  sync('INBOX', { upserts: [msg('2'), msg('3', false)] })
  assert.deepEqual(inbox(), ['3'], 'hidden again after the restart')
  mode = 'ok'
  await pending.retry()
  assert.deepEqual(calls, ['move INBOX 2 → Trash'])
  assert.equal(pending.count(), 0)
  calls.length = 0
}

// 5. Refused (not a connection problem): put back, and the reason shown
{
  sync('INBOX', { upserts: [msg('4')] })
  mode = 'refuse'
  pending.defer([key('4')], () => ({ dest: 'Work' }), 0)
  await pending.run()
  assert.deepEqual(inbox(), ['3', '4'], 'put back')
  assert.equal(pending.count(), 0)
  assert.match(errors[0], /Couldn't move a message: Item not found \(404\)\. It's back where it was\./)
  mode = 'ok'
}

// 6. Junk reports go to the provider's filter
{
  pending.defer([key('4')], () => ({ dest: 'Junk', report: 'junk' }), 0)
  await pending.run()
  assert.deepEqual(calls, ['report junk INBOX 4'])
  calls.length = 0
}

// 7. A plan that throws changes nothing; 'skip' and same-folder plans do nothing
{
  assert.throws(() => pending.defer([key('3')], () => {
    throw new Error('no Archive folder')
  }), /no Archive/)
  assert.deepEqual(inbox(), ['3'])
  assert.equal(pending.defer([key('3')], () => 'skip'), null)
  assert.equal(pending.defer([key('3')], () => ({ dest: 'INBOX' })), null)
}

// 8. Flags offline: kept as set, a sync doesn't undo them, sent when back; a newer change replaces a queued one
{
  const before = new Map([[key('3'), db.getMessage(key('3'))]])
  pending.queueFlags({ accountId: A, folderId: 'INBOX', keys: [key('3')], remoteIds: ['3'] }, { flagged: true }, before, offlineError())
  db.setLocalFlags([key('3')], { flagged: true })
  sync('INBOX', { flagUpdates: [{ remoteId: '3', unread: false, flagged: false }] })
  assert.equal(db.getMessage(key('3'))!.flagged, true, 'a sync keeps the flag set here')
  await pending.retry()
  assert.deepEqual(calls, ['flags INBOX 3 {"flagged":true}'])
  calls.length = 0
  sync('INBOX', { flagUpdates: [{ remoteId: '3', unread: false, flagged: false }] })
  assert.equal(db.getMessage(key('3'))!.flagged, false, 'released once sent')

  pending.queueFlags({ accountId: A, folderId: 'INBOX', keys: [key('3')], remoteIds: ['3'] }, { flagged: true }, before, offlineError())
  pending.supersedeFlags([key('3')], { flagged: false })
  assert.equal(pending.count(), 0, 'the newer change replaced the queued one')
}

// 9. Order kept per account: a later change doesn't overtake one still waiting
{
  mode = 'offline'
  pending.defer([key('3')], () => ({ dest: 'Work' }), 0)
  await pending.run()
  mode = 'ok'
  sync('Work', { upserts: [msg('9')] })
  pending.defer([db.messageKey(A, 'Work', '9')], () => ({ dest: 'Trash' }), 0)
  await pending.run()
  assert.deepEqual(calls, [], 'the second waits behind the first (still in its back-off)')
  await pending.retry()
  assert.deepEqual(calls, ['move INBOX 3 → Work', 'move Work 9 → Trash'], 'in order')
  calls.length = 0
}

// 10. Changes of a removed account are dropped
{
  sync('INBOX', { upserts: [msg('5')] })
  pending.defer([key('5')], () => ({ dest: 'Trash' }), 0)
  pending.init({ connector: () => server, known: () => false, changed: () => {}, error: (t) => errors.push(t), arrived: () => {} })
  await pending.run()
  assert.equal(pending.count(), 0)
  assert.deepEqual(calls, [])
}
pending.stop()

// "Send without an attachment?"
assert.ok(mentionsAttachment('Please see the attached invoice.'))
assert.ok(mentionsAttachment('I have attached the quote'))
assert.ok(mentionsAttachment('Attachment: report'))
assert.ok(mentionsAttachment('Find the file below'))
assert.ok(mentionsAttachment('Die faktuur is aangeheg.'))
assert.ok(mentionsAttachment('Enclosed is the\nsigned form'))
assert.ok(!mentionsAttachment('Thanks, see you tomorrow.'))
assert.ok(!mentionsAttachment('The attacker was blocked.'))
assert.ok(!mentionsAttachment(''))

// The log: no tokens, passwords or full addresses
assert.equal(scrub('Authorization: Bearer eyJabc.def.ghi'), 'Authorization: Bearer [hidden]')
assert.equal(scrub('refresh_token=0.AbCdEf&x=1'), 'refresh_token=[hidden]&x=1')
assert.equal(scrub('{"password":"hunter2"}'), '{"password":"[hidden]"}')
assert.equal(scrub('550 christopher@go2cloud.co.za: no such user'), '550 c***@go2cloud.co.za: no such user')
assert.match(scrub('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig'), /\[token\]/)
log.warn('[test] refused for jo.bloggs@acme.co.za with Bearer abc.def')
const text = readLogs()
assert.match(text, /WARN  \[test\] refused for j\*\*\*@acme\.co\.za with Bearer \[hidden\]/)
assert.match(text, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d\d:\d\d /m, 'local time with its offset')
assert.ok(!text.includes('jo.bloggs'))

console.log('pending tests passed')
