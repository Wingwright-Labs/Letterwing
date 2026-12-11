/**
 * Keeping mail on this computer for a chosen period: what counts as too old, removing it, and each connector
 * then knowing where its folder now starts. Also the Outlook-style folder order.
 */
import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import { keepSince, type Account, type Folder } from '../src/shared/types'
import { ImapConnector } from '../src/main/connectors/imap'
import { GraphConnector } from '../src/main/connectors/graph'
import { sortFolders } from '../src/renderer/src/folderTree'

// keepSince
const now = Date.parse('2026-12-11T10:00:00Z')
assert.equal(keepSince('recent', now), null)
assert.equal(keepSince('all', now), 0)
assert.equal(new Date(keepSince('3m', now)!).getMonth(), 8, 'three months back: September')
assert.equal(new Date(keepSince('1y', now)!).getFullYear(), 2025)

// pruning
db.openDb(':memory:')
const A = 'acct'
db.saveFolders(A, [
  { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 },
  { id: 'Drafts', name: 'Drafts', parentId: null, role: 'drafts', unread: 0, total: 0 }
])
const msg = (id: string, date: number, flagged = false) => ({
  remoteId: id, subject: `m${id}`, from: { name: 'Jo', address: 'jo@x.co.za' }, to: [], date, preview: '', unread: false, flagged,
  hasAttachments: false, messageId: `<${id}@x>`, threadId: `<${id}@x>`
})
db.applySync(A, 'INBOX', { upserts: [msg('10', 100), msg('11', 200, true), msg('12', 900), msg('13', 1000)], flagUpdates: [], deletes: [], reset: true, state: 'v:13:10:1' })
db.applySync(A, 'Drafts', { upserts: [msg('1', 50)], flagUpdates: [], deletes: [], reset: true, state: 'v:1:1:1' })
const hit = db.pruneOlderThan(500)
assert.deepEqual(hit.map((h) => h.folderId), ['INBOX'], 'drafts are never removed')
assert.deepEqual(db.listMessages(A, 'INBOX', 10).map((m) => m.remoteId).sort(), ['11', '12', '13'], 'old mail gone, flagged kept')
assert.deepEqual(hit[0].oldest, { remoteId: '11', date: 200 })
assert.equal(db.listMessages(A, 'Drafts', 10).length, 1)
assert.equal(db.cacheCounts().messages, 4)

// Full messages to download for offline reading: newest first, not ones already here, not Drafts older than the cut
db.cacheBody({ key: db.messageKey(A, 'INBOX', '13'), html: '<p>x</p>', text: 'x', cc: [], attachments: [], hasRemoteContent: false, messageId: '', references: [], replyTo: [] })
assert.deepEqual(db.missingBodies(150, 10).map((m) => m.remoteId), ['12', '11'])
assert.deepEqual(db.missingBodies(950, 10), [], 'only since the date')
assert.equal(db.cacheCounts().bodies, 1)

// Categories: kept when a summary doesn't say (IMAP), replaced when it does, found by server id
{
  const k = db.messageKey(A, 'INBOX', '12')
  db.setCategories(k, ['Red category'])
  db.applySync(A, 'INBOX', { upserts: [msg('12', 900)], flagUpdates: [], deletes: [], reset: false, state: 'v:13:11:0' })
  assert.deepEqual(db.getMessage(k)!.categories, ['Red category'], 'a summary without categories keeps them')
  db.applySync(A, 'INBOX', { upserts: [{ ...msg('12', 900), categories: [] }], flagUpdates: [], deletes: [], reset: false, state: 'v:13:11:0' })
  assert.equal(db.getMessage(k)!.categories, undefined, 'none on the server: none here')
  assert.equal(db.setCategoriesByRemote(A, new Map([['13', ['Blue']]]), false), 1)
  assert.deepEqual(db.getMessage(db.messageKey(A, 'INBOX', '13'))!.categories, ['Blue'])
  assert.deepEqual(db.usedCategories(A), ['Blue'])
  assert.equal(db.setCategoriesByRemote(A, new Map(), true), 1, 'a complete list clears what was removed elsewhere')
  assert.deepEqual(db.usedCategories(A), [])
}

// Snooze and follow-up reminders: due ones in order, found again by Message-ID after a move
{
  db.addReminder({ id: 'r1', kind: 'snooze', accountId: A, folderId: 'INBOX', messageId: '<12@x>', subject: 'm12', due: 2000, backTo: 'Drafts' })
  db.addReminder({ id: 'r2', kind: 'followup', accountId: A, folderId: 'INBOX', messageId: '<13@x>', subject: 'm13', due: 1000, backTo: null })
  assert.deepEqual(db.dueReminders(1500).map((r) => r.id), ['r2'])
  assert.deepEqual(db.dueReminders(5000).map((r) => r.id), ['r2', 'r1'])
  assert.equal(db.dueReminders(5000)[1].backTo, 'Drafts')
  assert.equal(db.findByMessageId(A, 'INBOX', '<12@x>')?.remoteId, '12')
  assert.equal(db.findByMessageId(A, null, '<13@x>')?.remoteId, '13')
  assert.equal(db.findByMessageId(A, 'Drafts', '<12@x>'), null)
  assert.deepEqual(db.remindersFor(A, '<13@x>').map((r) => r.kind), ['followup'])
  db.removeReminder('r1')
  db.removeReminder('r2')
  assert.deepEqual(db.dueReminders(Infinity), [])
}

// each connector: where the folder now starts, and "older" can be fetched again
const account = { id: A, kind: 'imap', name: 'X', email: 'me@x.co.za', label: 'X', color: '#000', auth: 'password' } as Account
const imap = new ImapConnector(account, async () => ({ pass: 'pw' }))
assert.equal(imap.trimState('v:13:10:1', { remoteId: '12', date: 900 }), 'v:13:12:0')
assert.equal(imap.trimState('v:13:10:1', null), 'v:13:14:0', 'nothing kept: older starts from the top')
const graph = new GraphConnector({ ...account, kind: 'microsoft' }, async () => 't')
const g = JSON.parse(graph.trimState(JSON.stringify({ delta: 'd', oldest: 100, done: true }), { remoteId: 'x', date: 900 }, 500))
assert.deepEqual(g, { delta: 'd', oldest: 900, done: false })

// Folder order like Outlook: Inbox, your folders A-Z, then the other special folders; your own order wins
const f = (id: string, role: Folder['role'], parentId: string | null = null): Folder => ({ accountId: A, id, name: id, parentId, role, unread: 0, total: 0 })
const folders = [f('Sent', 'sent'), f('Trash', 'trash'), f('Zebra', 'other'), f('Inbox', 'inbox'), f('Alpha', 'other'), f('Sub', 'other', 'Inbox'), f('Drafts', 'drafts'), f('Junk', 'junk')]
const names = (l: { folder: Folder }[]) => l.map((x) => x.folder.id)
assert.deepEqual(names(sortFolders(folders)), ['Inbox', 'Sub', 'Alpha', 'Zebra', 'Drafts', 'Sent', 'Junk', 'Trash'])
const order: Record<string, number> = { Zebra: 0, Alpha: 1 }
assert.deepEqual(names(sortFolders(folders, (x) => order[x.id])), ['Zebra', 'Alpha', 'Inbox', 'Sub', 'Drafts', 'Sent', 'Junk', 'Trash'])
assert.equal(sortFolders(folders).find((x) => x.folder.id === 'Sub')?.parent, 'Inbox')

console.log('keep tests passed')
