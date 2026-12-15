// @tz Africa/Johannesburg
import assert from 'node:assert/strict'
import * as db from '../src/main/db'
import { addTo, countReceived, countSent, emptySentLog, emptyTally, flightLog } from '../src/shared/surprises'
import { isNewer } from '../src/main/updateAsset'
import { readSettingsFile, settingsFile } from '../src/main/settingsFile'
import { DEFAULT_SETTINGS } from '../src/shared/defaults'
import { sectionDefaults } from '../src/renderer/src/components/settings/reset'
import { sendLaterChoices } from '../src/renderer/src/sendLater'
import type { Account } from '../src/shared/types'

// ---- Flight log: received mail and each mailbox's own numbers
const now = new Date(2026, 11, 15, 12, 0)
const day = (d: number, h = 10) => new Date(2026, 11, d, h, 0)
let log = emptySentLog(now)
log = countReceived(log, 'a', [day(15), day(15, 11), day(14)], now)
log = countReceived(log, 'b', [day(15)], now)
log = countReceived(log, 'a', [], now)
assert.equal(log.received.n, 4)
assert.deepEqual(log.received.busiest, { day: '2026-12-15', n: 3 })
assert.equal(log.boxes.a.received.n, 3)
assert.equal(log.boxes.b.received.n, 1)
log = countSent(log, now, 'b').state
log = countSent(log, now).state
assert.equal(log.sent, 2, 'every send counts towards all mail')
assert.equal(log.boxes.b.sent.n, 1, 'only sends with a mailbox count for it')
const fl = flightLog(log, now)
assert.equal(fl.received.total, 4)
assert.equal(fl.received.thisMonth, 4)
assert.equal(fl.received.last30.length, 30)
assert.equal(fl.received.last30[29], 3, 'today is last')
assert.equal(fl.received.last30[28], 1)
const a = fl.boxes.find((b) => b.accountId === 'a')!
assert.equal(a.received.total, 3)
assert.equal(a.sent.total, 0)
// Mail dated in the future counts today; mail older than 400 days isn't in the days, but is in the total
const t = addTo(emptyTally(), [new Date(2027, 0, 1), new Date(2025, 0, 1)], now)
assert.equal(t.n, 2)
assert.deepEqual(Object.keys(t.days), ['2026-12-15'])
console.log('flight log: passed')

// ---- Each message counted once, wherever it's filed
db.openDb(':memory:')
assert.deepEqual(db.counted('a', ['<1@x>', '<2@x>', '<1@x>'], 1000), ['<1@x>', '<2@x>'])
assert.deepEqual(db.counted('a', ['<1@x>', '<3@x>'], 2000), ['<3@x>'], 'moved or synced again: not counted twice')
assert.deepEqual(db.counted('b', ['<1@x>'], 2000), ['<1@x>'], 'another mailbox counts its own copy')
assert.deepEqual(db.counted('a', ['<1@x>'], 2000 + db.KEEP_COUNTED + 1), ['<1@x>'], 'marks are let go after a while')
db.removeAccountData('b')
assert.deepEqual(db.counted('b', ['<1@x>'], 3000), ['<1@x>'], 'removing a mailbox forgets its marks')
console.log('counted once: passed')

// ---- Update versions: releases are newer than their betas
assert.equal(isNewer('0.1.57', '0.1.56'), true)
assert.equal(isNewer('0.1.57-beta.1', '0.1.56'), true)
assert.equal(isNewer('0.1.57', '0.1.57-beta.2'), true, 'the release is newer than its betas')
assert.equal(isNewer('0.1.57-beta.2', '0.1.57'), false)
assert.equal(isNewer('0.1.57-beta.10', '0.1.57-beta.9'), true)
assert.equal(isNewer('0.1.57-beta.1', '0.1.57-beta.1'), false)
assert.equal(isNewer('0.1.56', '0.1.57-beta.1'), false, 'off the beta: an older release is not offered')
assert.equal(isNewer('0.2.0', '0.1.99'), true)
console.log('update versions: passed')

// ---- Settings file: everything but secrets; read back only what Letterwing knows
const accounts = [
  { id: 'x1', kind: 'microsoft', name: 'Work', email: 'Jo@Work.example', label: 'W', color: '#111', auth: 'oauth', signature: '<b>Jo</b>', tenant: 't' },
  { id: 'x2', kind: 'imap', name: 'Home', email: 'jo@home.example', label: 'H', color: '#222', auth: 'password', username: 'jo' }
] as Account[]
const settings = { ...DEFAULT_SETTINGS, theme: 'dark' as const, googleClientSecret: 'shh', seenVersion: '0.1.55', undoSeconds: 15 }
const file = settingsFile(settings, accounts, '0.1.56', now)
const text = JSON.stringify(file)
assert.ok(!text.includes('shh'), 'the client secret is left out')
assert.ok(!text.includes('seenVersion'))
assert.ok(!text.includes('"auth"') && !text.includes('"username"') && !text.includes('"tenant"'), 'nothing about signing in')
assert.equal(file.settings.theme, 'dark')
assert.equal(file.accounts[0].signature, '<b>Jo</b>')
const back = readSettingsFile(text, [{ ...accounts[0], id: 'y1', email: 'jo@work.example' }])
assert.equal(back.settings.theme, 'dark')
assert.equal(back.settings.undoSeconds, 15)
assert.deepEqual(back.accounts, [{ id: 'y1', patch: { name: 'Work', label: 'W', color: '#111', signature: '<b>Jo</b>' } }], 'matched by address, any case')
const odd = readSettingsFile(JSON.stringify({ app: 'Letterwing', kind: 'settings', settings: { theme: 'dark', zoom: 'big', templates: 'x', surprises: { on: false, off: [] }, googleClientSecret: 'x', nonsense: 1 } }), [])
assert.deepEqual(odd.settings, { theme: 'dark', surprises: { on: false, off: [] } }, 'wrong kinds, secrets and unknown settings are dropped')
assert.throws(() => readSettingsFile('{"hello":1}', []), /isn't a Letterwing settings file/)
assert.throws(() => readSettingsFile('not json', []), /isn't a Letterwing settings file/)
console.log('settings file: passed')

// ---- Reset a section: only what differs, only that section's settings
assert.equal(sectionDefaults('general', DEFAULT_SETTINGS), null, 'already as it comes')
assert.deepEqual(sectionDefaults('general', { ...DEFAULT_SETTINGS, undoSeconds: 20, theme: 'dark' }), { undoSeconds: 7 })
assert.equal(sectionDefaults('accounts', DEFAULT_SETTINGS), null, 'no reset for accounts')
assert.equal(sectionDefaults('storage', { ...DEFAULT_SETTINGS, blockedSenders: ['x@y.z'], encryptMail: true }), null, 'blocked senders and encryption are never reset')
console.log('reset section: passed')

// ---- Quick times follow the chosen morning and afternoon
const mon = new Date(2026, 11, 14, 9, 0)
const c = sendLaterChoices(mon, { morning: 7, afternoon: 15 })
assert.equal(new Date(c.find((x) => x.id === 'evening')!.at).getHours(), 15)
assert.equal(new Date(c.find((x) => x.id === 'tomorrow')!.at).getHours(), 7)
assert.equal(sendLaterChoices(new Date(2026, 11, 14, 14, 30), { morning: 7, afternoon: 15 }).some((x) => x.id === 'evening'), false, 'too late for this afternoon')
console.log('quick times: passed')
