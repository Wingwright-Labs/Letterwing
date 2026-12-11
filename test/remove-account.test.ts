/** Removing an account with lots of mail is quick, leaves other accounts alone, and finishes at start if cut short */
import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import { parseQuery } from '../src/shared/search'

db.openDb(':memory:')
const msg = (id: string, word: string) => ({
  remoteId: id, subject: `${word} ${id}`, from: { name: 'Jo', address: 'jo@x.co.za' }, to: [], date: 1000 + Number(id), preview: '', unread: false, flagged: false,
  hasAttachments: false, messageId: `<${id}@x>`, threadId: `<${id}@x>`
})
const fill = (acc: string, word: string, n: number) => {
  db.saveFolders(acc, [{ id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 }, { id: 'All', name: 'All mail', parentId: null, role: 'other', unread: 0, total: 0 }])
  for (const folder of ['INBOX', 'All'])
    db.applySync(acc, folder, { upserts: Array.from({ length: n / 2 }, (_, i) => msg(String(i), word)), flagUpdates: [], deletes: [], reset: true, state: 'v:1:1:1' })
}
fill('gmail', 'pear', 20_000)
fill('work', 'plum', 6_000)

const t = Date.now()
db.removeAccountData('gmail')
const ms = Date.now() - t
assert.ok(ms < 5_000, `removing 20,000 messages took ${ms} ms`)
assert.equal(db.search(parseQuery('pear'), 10).length, 0, 'its search entries are gone')
assert.equal(db.search(parseQuery('plum'), 10_000).length, 6_000, "the other account's mail is untouched")
assert.equal(db.listFolders('gmail').length, 0)

// A removal cut short: the account is gone from the list, its mail is still here
fill('old', 'fig', 2_000)
assert.deepEqual(db.removeOrphans([]), [], 'an empty account list is never taken as "remove everything"')
assert.deepEqual(db.removeOrphans(['work']), ['old'])
assert.equal(db.search(parseQuery('fig'), 10).length, 0)
assert.equal(db.search(parseQuery('plum'), 10_000).length, 6_000)

console.log(`remove account tests passed (20,000 messages in ${ms} ms)`)
