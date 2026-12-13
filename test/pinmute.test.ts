import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import { signatureFor, signaturePatch, signaturesOf } from '../src/shared/signatures'
import type { Account } from '../src/shared/types'

// ---- Pinned messages and muted conversations (Letterwing's own, kept in the local database)
db.openDb(':memory:')
const A = 'acct'
db.saveFolders(A, [
  { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 },
  { id: 'Work', name: 'Work', parentId: null, role: 'other', unread: 0, total: 0 }
])
const msg = (id: string, date: number, thread = `<${id}@x>`) => ({
  remoteId: id, subject: `S${id}`, from: { name: 'Jo', address: 'jo@example.com' }, to: [], date, preview: '',
  unread: true, flagged: false, hasAttachments: false, messageId: `<${id}@x>`, threadId: thread
})
const sync = (folder: string, upserts: ReturnType<typeof msg>[]) => db.applySync(A, folder, { upserts, flagUpdates: [], deletes: [], reset: false, state: 's' })
sync('INBOX', [msg('1', 1000), msg('2', 2000), msg('3', 3000), msg('4', 4000, '<t>'), msg('5', 5000, '<t>')])
const ids = (l: { remoteId: string }[]) => l.map((m) => m.remoteId)
const key = (id: string, folder = 'INBOX') => db.messageKey(A, folder, id)

assert.deepEqual(ids(db.listMessages(A, 'INBOX', 10)), ['5', '4', '3', '2', '1'])
db.setPinned([key('1')], true)
const list = db.listMessages(A, 'INBOX', 10)
assert.deepEqual(ids(list), ['1', '5', '4', '3', '2'], 'pinned first')
assert.equal(list[0].pinned, true)
assert.equal(list[1].pinned, undefined)
assert.deepEqual(ids(db.listMessages(A, 'INBOX', 2)), ['1', '5', '4'], 'pinned on top of a full page')
assert.deepEqual(ids(db.listMessages(A, 'INBOX', 10, { date: 4000, key: key('4') })), ['3', '2'], 'later pages leave pinned mail out')
assert.deepEqual(ids(db.listMessages(null, '*inbox', 10)), ['1', '5', '4', '3', '2'], 'all inboxes too')
assert.equal(db.getMessage(key('1'))!.pinned, true)

// The pin follows the message to another folder (same Message-ID)
db.applySync(A, 'INBOX', { upserts: [], flagUpdates: [], deletes: ['1'], reset: false, state: 's' })
sync('Work', [msg('1', 1000)])
assert.equal(db.getMessage(key('1', 'Work'))!.pinned, true, 'still pinned after a move')

// Conversation view: a conversation with a pinned message is pinned; unpinning it unpins all of it
db.setPinned([key('4')], true)
assert.deepEqual(ids(db.listMessages(A, 'INBOX', 10, undefined, true)), ['5', '3', '2'], 'the conversation (newest: 5) is on top')
assert.equal(db.listMessages(A, 'INBOX', 10, undefined, true)[0].pinned, true)
db.setPinned([key('5')], false)
assert.deepEqual(ids(db.listMessages(A, 'INBOX', 10, undefined, true)), ['5', '3', '2'])
assert.equal(db.listMessages(A, 'INBOX', 10, undefined, true)[0].pinned, undefined, 'unpinning the conversation unpinned 4 as well')

// Muting marks every message of the conversation, including ones that arrive later
db.setMuted([key('4')], true)
assert.equal(db.getMessage(key('5'))!.muted, true)
assert.equal(db.getMessage(key('3'))!.muted, undefined)
assert.equal(db.isMuted(A, '<t>'), true)
sync('INBOX', [msg('6', 6000, '<t>')])
assert.equal(db.getMessage(key('6'))!.muted, true, 'new mail in a muted conversation is muted')
db.setMuted([key('6')], false)
assert.equal(db.isMuted(A, '<t>'), false)
db.removeAccountData(A)
db.saveFolders(A, [{ id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 }])
sync('INBOX', [msg('1', 1000)])
assert.equal(db.getMessage(key('1'))!.pinned, undefined, 'removing an account forgets its pins')
console.log('pin and mute: passed')

// ---- Named signatures: accounts from before 0.1.46 read as a list of one or two
const base = { id: 'a', kind: 'imap', name: 'A', email: 'a@example.com', label: 'A', color: '#000', auth: 'password' } as unknown as Account
assert.deepEqual(signaturesOf(base), { list: [], forNew: '', forReplies: '' }, 'no signature')
const one = { ...base, signature: '<b>Jo</b>', signatureOnReplies: true }
assert.deepEqual(signaturesOf(one), { list: [{ id: 'main', name: 'Signature', html: '<b>Jo</b>' }], forNew: 'main', forReplies: 'main' })
assert.equal(signatureFor({ ...one, signatureOnReplies: false }, 'reply'), undefined, 'no signature on replies')
const two = { ...one, replySignature: 'Jo (short)' }
assert.equal(signaturesOf(two).list.length, 2)
assert.equal(signatureFor(two, 'reply'), 'Jo (short)')
assert.equal(signatureFor(two, 'new'), '<b>Jo</b>')
// Saving the new way keeps the old fields in step, for older versions
const sigs = [
  { id: 's1', name: 'Full', html: 'Full sig' },
  { id: 's2', name: 'Short', html: 'Short sig' }
]
const patch = signaturePatch(sigs, 's1', 's2')
assert.deepEqual(patch, { signatures: sigs, signatureForNew: 's1', signatureForReplies: 's2', signature: 'Full sig', signatureOnReplies: true, replySignature: 'Short sig' })
const saved = { ...two, ...patch }
assert.equal(signatureFor(saved, 'new'), 'Full sig')
assert.equal(signatureFor(saved, 'reply'), 'Short sig')
assert.deepEqual(signaturePatch(sigs, '', 's1'), { signatures: sigs, signatureForNew: '', signatureForReplies: 's1', signature: '', signatureOnReplies: true, replySignature: 'Full sig' })
assert.equal(signaturePatch(sigs, 's1', 's1').replySignature, undefined, 'the same one: no separate reply signature')
// A choice whose signature was deleted means none
assert.equal(signatureFor({ ...saved, signatures: [sigs[1]] }, 'new'), undefined)
console.log('named signatures: passed')
