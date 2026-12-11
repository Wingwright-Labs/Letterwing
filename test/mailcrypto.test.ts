/** Encrypt mail on this computer: sealed text, no key, the wrong key, and converting stored mail both ways */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import * as db from '../src/main/db'
import type { MessageBody } from '../src/shared/types'
import { parseQuery } from '../src/shared/search'

const key = randomBytes(32)
// Sealing
const sealed = db.seal('Sure Retha 😊', key)
assert.ok(sealed.startsWith('enc1:') && !sealed.includes('Retha'))
assert.equal(db.unseal(sealed, key), 'Sure Retha 😊')
assert.equal(db.unseal(sealed, null), null, 'no key: unreadable, not an error')
assert.equal(db.unseal(sealed, randomBytes(32)), null, 'the wrong key')
assert.equal(db.unseal(sealed.slice(0, -4) + 'AAAA', key), null, 'damaged')
assert.equal(db.unseal('{"plain":1}', key), '{"plain":1}', 'readable text passes through')
assert.notEqual(db.seal('x', key), db.seal('x', key), 'a fresh IV each time')

db.openDb(':memory:')
const A = 'acct'
db.saveFolders(A, [{ id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 }])
const msg = (id: string) => ({
  remoteId: id, subject: `Subject ${id}`, from: { name: 'Jo', address: 'jo@x.co.za' }, to: [], date: 1000, preview: '', unread: false, flagged: false,
  hasAttachments: false, messageId: `<${id}@x>`, threadId: `<${id}@x>`
})
db.applySync(A, 'INBOX', { upserts: [msg('1'), msg('2')], flagUpdates: [], deletes: [], reset: true, state: 'v:2:1:1' })
const body = (id: string, text: string): MessageBody => ({
  key: db.messageKey(A, 'INBOX', id), html: null, text, cc: [], attachments: [], hasRemoteContent: false, messageId: `<${id}@x>`, references: [], replyTo: []
})
const raw = (id: string) => db.rawBodyForTest(db.messageKey(A, 'INBOX', id))
const found = (word: string) => db.search(parseQuery(word), 10).map((m) => m.remoteId)

// Off: stored readable and searchable
db.cacheBody(body('1', 'pineapple invoice'))
assert.ok(raw('1')!.includes('pineapple'))
assert.deepEqual(found('pineapple'), ['1'])

// On: new text sealed and not indexed; existing text converted
db.setBodyEncryption(true, key)
db.cacheBody(body('2', 'mango report'))
assert.ok(raw('2')!.startsWith('enc1:') && !raw('2')!.includes('mango'))
assert.equal(db.getCachedBody(db.messageKey(A, 'INBOX', '2'))!.text, 'mango report')
assert.deepEqual(found('mango'), [])
while (db.convertBodies(1) > 0);
assert.ok(raw('1')!.startsWith('enc1:'), 'converted')
assert.deepEqual(found('pineapple'), [], 'taken out of the search index')
assert.equal(db.getCachedBody(db.messageKey(A, 'INBOX', '1'))!.text, 'pineapple invoice')

// Keyring locked: sealed text reads as not downloaded; nothing new is stored readable
db.setBodyEncryption(true, null)
assert.equal(db.getCachedBody(db.messageKey(A, 'INBOX', '1')), null)
db.cacheBody(body('1', 'should not be kept'))
db.setBodyEncryption(true, key)
assert.equal(db.getCachedBody(db.messageKey(A, 'INBOX', '1'))!.text, 'pineapple invoice', 'left as it was')

// Off again: opened and searchable again
db.setBodyEncryption(false, key)
while (db.convertBodies() > 0);
assert.ok(raw('1')!.includes('pineapple') && raw('2')!.includes('mango'))
assert.deepEqual(found('mango'), ['2'])

// Off, but the key is gone: sealed text is dropped, to be downloaded again
db.setBodyEncryption(true, key)
while (db.convertBodies() > 0);
db.setBodyEncryption(false, null)
while (db.convertBodies() > 0);
assert.equal(raw('1'), null)

console.log('mail encryption tests passed')
