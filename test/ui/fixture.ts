/**
 * A made-up mailbox for the screen tests: one IMAP account (pointed at a port where nothing listens, so it
 * never reaches a server), 300 messages over two years, and a few bodies. Usage: fixture <profile folder>
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as db from '../../src/main/db'
import type { Account, MessageBody } from '../../src/shared/types'

const dir = process.argv[2]
const A = 'ui-test'
const account: Account = {
  id: A, kind: 'imap', name: 'Test', email: 'me@example.test', label: 'TST', color: '#3b82f6', auth: 'password',
  imap: { host: '127.0.0.1', port: 9, security: 'none' }, smtp: { host: '127.0.0.1', port: 9, security: 'none' }
}
writeFileSync(join(dir, 'accounts.json'), JSON.stringify([account]))
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', keepMail: 'recent', offlineDays: 0, seenVersion: '9.9.9', notifications: false, syncInterval: 60 }))

db.openDb(join(dir, 'mail.db'))
db.saveFolders(A, [
  { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 },
  { id: 'Projects', name: 'Projects', parentId: null, role: 'other', unread: 0, total: 0 },
  { id: 'Sent', name: 'Sent', parentId: null, role: 'sent', unread: 0, total: 0 },
  { id: 'Trash', name: 'Deleted Items', parentId: null, role: 'trash', unread: 0, total: 0 },
  { id: 'Drafts', name: 'Drafts', parentId: null, role: 'drafts', unread: 0, total: 3 },
])
const now = Date.now()
const people = ['Retha Botha', 'Sipho Dlamini', 'Anna Smit', 'Johan Venter', 'Lerato Mokoena']
const msg = (i: number) => {
  const who = people[i % people.length]
  return {
    remoteId: String(1000 - i), subject: i === 0 ? 'Sure Retha 😊' : `Test message ${i}`, from: { name: who, address: `${who.split(' ')[0].toLowerCase()}@example.test` },
    to: [{ name: 'Me', address: 'me@example.test' }], date: now - i * 3.5 * 3600_000, preview: `Preview of message ${i}`,
    unread: i % 4 === 0, flagged: i % 9 === 0, hasAttachments: false, messageId: `<m${i}@example.test>`, threadId: `<m${i}@example.test>`
  }
}
db.applySync(A, 'INBOX', { upserts: Array.from({ length: 300 }, (_, i) => msg(i)), flagUpdates: [], deletes: [], reset: true, state: 'v:1000:701:1' })
// A conversation: my reply to message 1, in Sent (newer than message 1, older than message 0)
db.applySync(A, 'Sent', {
  upserts: [
    { remoteId: '5001', subject: 'Re: Test message 1', from: { name: 'Me', address: 'me@example.test' }, to: [{ name: 'Sipho Dlamini', address: 'sipho@example.test' }], date: now - 2 * 3600_000, preview: 'My reply to message 1', unread: false, flagged: false, hasAttachments: false, messageId: '<r1@example.test>', threadId: '<m1@example.test>' },
    { remoteId: '5000', subject: 'Re: Test message 1', from: { name: 'Me', address: 'me@example.test' }, to: [{ name: 'Sipho Dlamini', address: 'sipho@example.test' }], date: now - 30 * 3600_000, preview: 'An earlier reply to message 1', unread: false, flagged: false, hasAttachments: false, messageId: '<r0@example.test>', threadId: '<m1@example.test>' }
  ],
  flagUpdates: [], deletes: [], reset: true, state: 'v:5001:5001:1'
})
// A calendar in red, to see "Colour events by: Mailbox" turn it the account's blue
db.saveCalendars(A, [{ id: 'cal1', name: 'Work calendar', color: '#e5484d', readOnly: false, isDefault: true }])
for (const i of [0, 1, 2]) {
  const body: MessageBody = {
    key: db.messageKey(A, 'INBOX', String(1000 - i)),
    // A designed email (its own colours), so dark mode flips it, with an emoji that must keep its colours
    html:
      i === 0
        ? '<div style="color:#000;background:#fff">Sure Retha 😊 👍🏽</div>'
        : i === 2
          ? // Outlook's way: paragraph spacing in a <style> block, which a quote can't keep as it is
            '<html><head><style><!-- p.MsoNormal, li.MsoNormal, div.MsoNormal {margin:0cm; font-size:11.0pt;} @media (max-width: 600px) { p.MsoNormal {margin:2em} } --></style></head><body><p class="MsoNormal">Body of message 2</p><p class="MsoNormal">Second line</p><p class="MsoNormal" style="margin-top:9pt">Spaced on purpose</p></body></html>'
          : `<p>Body of message ${i}</p>`,
    text: null, cc: [], attachments: [], hasRemoteContent: false, messageId: `<m${i}@example.test>`, references: [], replyTo: [],
    // Message 2 came signed (S/MIME), by a certificate this computer doesn't trust
    ...(i === 2 ? { smime: { signed: { status: 'warning' as const, by: 'Anna Smit', reason: "its certificate isn't from an authority this computer trusts" } } } : {})
  }
  db.cacheBody(body)
}
// Mail history: a few things that happened, by different causes (message 1's conversation among them)
const line = (minutesAgo: number, i: number, action: string, cause: string, fromFolder: string | null, toFolder: string | null, detail?: string) => ({
  at: now - minutesAgo * 60_000, accountId: A, messageId: `<m${i}@example.test>`, subject: `Test message ${i}`, sender: 'sipho@example.test',
  action: action as 'move', fromFolder, toFolder, cause, ...(detail ? { detail } : {})
})
db.addActivity([
  line(300, 1, 'arrived', 'server-rule:Team mail', null, 'Inbox', 'arrived already read'),
  line(200, 1, 'flag', 'you', 'Inbox', null),
  line(150, 6, 'move', 'rule:Newsletters', 'Inbox', 'Projects', 'marked read'),
  line(120, 11, 'read', 'mute', 'Inbox', null, 'new mail in a muted conversation'),
  line(60, 16, 'junk', 'blocked', 'Inbox', 'Deleted Items')
])
console.log('fixture ready')
