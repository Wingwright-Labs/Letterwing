import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import * as pending from '../src/main/pending'
import * as activity from '../src/main/activity'
import type { MailConnector } from '../src/main/connectors/types'
import type { MailRule } from '../src/shared/types'
import { DARK_INK, PRESETS, contrast, inkFor, presetColours } from '../src/shared/themes'
import { toAnnounce } from '../src/main/sync'
import { mailFolder, rememberMailFolder, saveSettings } from '../src/main/store'
import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// ---- Mail history: what was done to each message, and by what

db.openDb(':memory:')
const A = 'acct'
db.saveFolders(A, [
  { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 },
  { id: 'Sent', name: 'Sent Items', parentId: null, role: 'sent', unread: 0, total: 0 },
  { id: 'Trash', name: 'Deleted Items', parentId: null, role: 'trash', unread: 0, total: 0 },
  { id: 'Junk', name: 'Junk Email', parentId: null, role: 'junk', unread: 0, total: 0 },
  { id: 'Archive', name: 'Archive', parentId: null, role: 'archive', unread: 0, total: 0 },
  { id: 'Work', name: 'Work', parentId: null, role: 'other', unread: 0, total: 0 },
  { id: 'Shop', name: 'Shopping', parentId: null, role: 'other', unread: 0, total: 0 }
])
const msg = (id: string, over: Record<string, unknown> = {}) => ({
  remoteId: id, subject: `Subject ${id}`, from: { name: 'Jo', address: 'jo@acme.co.za' }, to: [], date: 1000 + Number(id), preview: '',
  unread: true, flagged: false, hasAttachments: false, messageId: `<${id}@x>`, threadId: `<${id}@x>`, ...over
})
const sync = (folder: string, upserts: ReturnType<typeof msg>[]) => db.applySync(A, folder, { upserts, flagUpdates: [], deletes: [], reset: false, state: 's' })
const key = (id: string, folder = 'INBOX') => db.messageKey(A, folder, id)
sync('INBOX', [msg('1'), msg('2'), msg('3'), msg('4', { unread: false })])

const server = { move: async () => {}, remove: async () => {}, setFlags: async () => {}, report: async () => true } as unknown as MailConnector
pending.init({ connector: () => server, known: () => true, changed: () => {}, error: () => {}, arrived: () => {} })

// 1. Your own move: recorded once the server has it, with folder names
{
  pending.defer([key('1')], () => ({ dest: 'Work' }), 0)
  await pending.run()
  const [e] = db.listActivity({})
  assert.equal(e.action, 'move')
  assert.equal(e.cause, 'you')
  assert.equal(e.fromFolder, 'Inbox')
  assert.equal(e.toFolder, 'Work')
  assert.equal(e.messageId, '<1@x>')
  assert.equal(e.subject, 'Subject 1')
  assert.equal(e.sender, 'jo@acme.co.za')
}

// 2. Undone: never recorded
{
  const id = pending.defer([key('2')], () => ({ dest: 'Trash' }))
  pending.undo(id!)
  await pending.run()
  assert.equal(db.listActivity({}).length, 1, 'an undone delete leaves no history')
}

// 3. Archive, delete and junk get their own words
{
  pending.defer([key('2')], () => ({ dest: 'Archive' }), 0)
  pending.defer([key('3')], () => ({ dest: 'Junk', report: 'junk' }), 0)
  await pending.run()
  const [junk, archive] = db.listActivity({})
  assert.equal(archive.action, 'archive')
  assert.equal(junk.action, 'junk')
  assert.equal(junk.toFolder, 'Junk Email')
  assert.equal(activity.moveAction(A, 'Trash'), 'delete')
  assert.equal(activity.moveAction(A, null), 'delete')
  assert.equal(activity.moveAction(A, 'INBOX', 'notJunk'), 'notjunk')
  assert.deepEqual(activity.flagActions({ read: true, flagged: false }), ['read', 'unflag'])
}

// 4. Which server rule filed new mail (worked out afterwards)
const rule = (over: Partial<MailRule>): MailRule => ({
  id: 'r', name: 'Rule', enabled: true, from: [], sentTo: [], subjectContains: [], bodyOrSubjectContains: [], hasAttachments: false,
  moveTo: null, delete: false, markRead: false, other: [], ...over
} as MailRule)
const rules = [
  rule({ name: 'Off', enabled: false, from: ['shop.example'], moveTo: 'Shop' }),
  rule({ name: 'Elsewhere', from: ['shop.example'], moveTo: 'Work' }),
  rule({ name: 'Shop mail', from: ['shop.example'], moveTo: 'Shop' }),
  rule({ name: 'Read receipts', subjectContains: ['Receipt'], markRead: true })
]
{
  sync('Shop', [msg('10', { from: { name: 'Shop', address: 'deals@shop.example' }, subject: 'Sale' }), msg('11', { from: { name: 'Bob', address: 'bob@other.example' }, unread: false })])
  const shop = db.getFolder(A, 'Shop')!
  const came = ['10', '11'].map((id) => db.getMessage(key(id, 'Shop'))!)
  assert.equal(activity.guessRule(rules, shop, came[0])?.name, 'Shop mail', 'the enabled rule that files to this folder and matches')
  assert.equal(activity.guessRule(rules, shop, came[1]), null, 'no rule matches the other one')
  activity.arrivals(shop, came, rules)
  const lines = db.listActivity({ kind: 'rules' })
  assert.equal(lines.length, 2)
  const sale = lines.find((l) => l.subject === 'Sale')!
  assert.equal(sale.action, 'arrived')
  assert.equal(sale.cause, 'server-rule:Shop mail')
  assert.equal(sale.toFolder, 'Shopping')
  assert.equal(sale.fromFolder, null)
  const other = lines.find((l) => l.subject === 'Subject 11')!
  assert.equal(other.cause, 'server', 'no matching rule: filed on the server, rule unknown')
  assert.equal(other.detail, 'arrived already read')
}

// 5. Mail Letterwing moved itself isn't news when it turns up in the folder
{
  const before = db.listActivity({}).length
  sync('Work', [msg('1')])
  activity.arrivals(db.getFolder(A, 'Work')!, [db.getMessage(key('1', 'Work'))!], rules)
  assert.equal(db.listActivity({}).length, before, 'moved by you a moment ago: no "arrived" line')
}

// 6. The Inbox: only mail that arrived already read and that a mark-as-read rule matches
{
  sync('INBOX', [msg('20', { subject: 'Receipt 99', unread: false }), msg('21', { subject: 'Receipt 100' }), msg('22', { unread: false })])
  const inbox = db.getFolder(A, 'INBOX')!
  activity.arrivals(inbox, ['20', '21', '22'].map((id) => db.getMessage(key(id))!), rules)
  const read = db.listActivity({}).filter((l) => l.subject.startsWith('Receipt') || l.subject === 'Subject 22')
  assert.equal(read.length, 1)
  assert.equal(read[0].action, 'read')
  assert.equal(read[0].cause, 'server-rule:Read receipts')
}

// 7. Filters, one message's history, and clearing out old lines
{
  activity.record([{ m: db.getMessage(key('4'))!, action: 'read', cause: 'mute' }])
  assert.deepEqual(db.listActivity({ kind: 'auto' }).map((l) => l.cause), ['mute'])
  assert.ok(db.listActivity({ kind: 'you' }).every((l) => l.cause === 'you'))
  assert.equal(db.listActivity({ kind: 'you' }).length, 3)
  assert.deepEqual(db.listActivity({ text: 'sale' }).map((l) => l.subject), ['Sale'], 'finds by subject')
  assert.equal(db.listActivity({ text: '100%' }).length, 0, '% is a plain character')
  assert.equal(db.listActivity({ text: 'jo@acme' }).length >= 3, true, 'finds by sender')
  const page = db.listActivity({ limit: 2 })
  assert.equal(db.listActivity({ before: page[1].id }).every((l) => l.id < page[1].id), true, 'paging')
  assert.deepEqual(db.activityFor(A, '<1@x>').map((l) => l.action), ['move'], 'one message across folders')
  const stats = db.activityStats(0, null)
  assert.equal(stats.find((s) => s.cause === 'you')?.count, 3)
  assert.equal(db.whereIsMessage(A, '<1@x>'), key('1', 'Work'), 'where it is now')
  db.pruneActivity(Date.now() + 1)
  assert.equal(db.listActivity({}).length, 0, 'older than the kept days: gone')
}
console.log('mail history: passed')

// ---- Show conversation: every mail of the thread, from all folders
{
  const t = { threadId: '<t>' }
  sync('INBOX', [msg('30', t), msg('31', { ...t, messageId: '<dup@x>' })])
  sync('Sent', [msg('32', { ...t, unread: false })])
  sync('Trash', [msg('33', { ...t, messageId: '<dup@x>' }), msg('34', t)])
  sync('Work', [msg('35')])
  const list = db.conversation(key('30'))
  assert.deepEqual(
    list.map((m) => `${m.folderId}:${m.remoteId}`),
    ['INBOX:30', 'INBOX:31', 'Sent:32', 'Trash:34'],
    'oldest first, Sent and Trash too, one copy of a duplicate (not the one in Trash), nothing from other conversations'
  )
  assert.deepEqual(db.conversation(key('nope')), [])
  console.log('show conversation: passed')
}

// ---- The Drafts count: removing a read message lowers the total too; it can be nudged before the server says so
{
  db.saveFolders(A, [{ id: 'Drafts', name: 'Drafts', parentId: null, role: 'drafts', unread: 0, total: 2 }])
  sync('Drafts', [msg('40', { unread: false })])
  db.removeLocal([key('40', 'Drafts')])
  assert.equal(db.getFolder(A, 'Drafts')!.total, 1)
  db.adjustTotal(A, 'Drafts', 1)
  assert.equal(db.getFolder(A, 'Drafts')!.total, 2)
  db.adjustTotal(A, 'Drafts', -5)
  assert.equal(db.getFolder(A, 'Drafts')!.total, 0, 'never below zero')
  console.log('drafts count: passed')
}

// ---- Theme presets: readable text in every one
{
  for (const mode of ['dark', 'light'] as const)
    for (const [name, vars] of Object.entries(PRESETS[mode])) {
      const c = presetColours(mode, vars)
      for (const bg of ['--bg-0', '--bg-1', '--bg-2']) assert.ok(contrast(c['--text'], c[bg]) >= 7, `${mode} ${name}: text on ${bg} is ${contrast(c['--text'], c[bg]).toFixed(2)}`)
      assert.ok(contrast(c['--text-dim'], c['--bg-1']) >= 4.5, `${mode} ${name}: secondary text ${contrast(c['--text-dim'], c['--bg-1']).toFixed(2)}`)
      assert.ok(contrast(c['--accent-ink'], c['--accent']) >= 4.5, `${mode} ${name}: text on the accent ${contrast(c['--accent-ink'], c['--accent']).toFixed(2)}`)
      assert.equal(inkFor(c['--accent'], c['--accent-ink']), c['--accent-ink'], `${mode} ${name}: its own ink is kept`)
      assert.ok(contrast(c['--accent'], c['--bg-1']) >= 3, `${mode} ${name}: accent on panels ${contrast(c['--accent'], c['--bg-1']).toFixed(2)}`)
    }
  assert.equal(Object.keys(PRESETS.dark).length, 5)
  assert.equal(Object.keys(PRESETS.light).length, 5)
  // Themes saved by older versions: white on a light accent gets dark text instead
  assert.equal(inkFor('#6c8cff', '#ffffff'), DARK_INK)
  assert.equal(inkFor('#3ddc84', '#ffffff'), DARK_INK)
  assert.equal(inkFor('#3b5fd9', '#ffffff'), '#ffffff')
  assert.equal(inkFor('#1e9e57'), DARK_INK, 'no ink saved: the one that reads better')
  assert.equal(inkFor('rebeccapurple', '#ffffff'), '#ffffff', 'colours it cannot read are left alone')
  console.log('theme presets: passed')
}

// ---- New-mail alerts: only mail that wasn't here before the sync
{
  const u = (remoteId: string, unread: boolean) => ({ remoteId, unread })
  const ups = [u('new', true), u('answered', true), u('read', false), u('blocked', true)]
  assert.deepEqual(
    toAnnounce(ups, new Set(['answered']), new Set(['blocked'])).map((x) => x.remoteId),
    ['new'],
    'an unread message that only changed on the server (you replied to it) is not announced again'
  )
  console.log('new-mail alerts: passed')
}

// ---- Settings → Save mail in: where saving mail starts
{
  const downloads = app.getPath('downloads')
  saveSettings({ saveMailFolder: '' })
  assert.equal(mailFolder(), downloads, 'not set: Downloads')
  const mine = mkdtempSync(join(tmpdir(), 'lw-save-'))
  saveSettings({ saveMailFolder: mine })
  assert.equal(mailFolder(), mine, 'the chosen folder')
  rmSync(mine, { recursive: true })
  assert.equal(mailFolder(), downloads, 'the chosen folder is gone: Downloads again')
  // Start in the last folder saved to
  const chosen = mkdtempSync(join(tmpdir(), 'lw-chosen-'))
  const last = mkdtempSync(join(tmpdir(), 'lw-last-'))
  saveSettings({ saveMailFolder: chosen, saveMailStart: 'chosen' })
  rememberMailFolder(last)
  assert.equal(mailFolder(), chosen, '"this folder every time" ignores the last one')
  saveSettings({ saveMailStart: 'last' })
  assert.equal(mailFolder(), last, '"the last folder I saved to"')
  saveSettings({ saveMailFolder: '', saveMailStart: 'chosen', blockedSenders: [] })
  saveSettings({ saveMailStart: 'last' })
  assert.equal(mailFolder(), last, 'saving Settings again keeps the last folder')
  rmSync(last, { recursive: true })
  saveSettings({ saveMailFolder: chosen })
  assert.equal(mailFolder(), chosen, 'the last folder is gone: the chosen one')
  rmSync(chosen, { recursive: true })
  assert.equal(mailFolder(), downloads, 'both gone: Downloads')
  saveSettings({ saveMailFolder: '', saveMailStart: 'chosen' })
  console.log('save mail folder tests passed')
}
