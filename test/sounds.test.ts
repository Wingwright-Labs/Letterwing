import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chooseSound, inQuietHours, senderMatches, soundLabel, TONES } from '../src/shared/sounds'
import { copyName, soundFilePath } from '../src/main/sounds'
import { getSettings } from '../src/main/store'
import type { Account, Settings } from '../src/shared/types'

// Senders: whole addresses, or domains (with or without @, subdomains too)
assert.ok(senderMatches('Boss@Firm.com', 'boss@firm.com'))
assert.ok(!senderMatches('boss@firm.com', 'other@firm.com'))
assert.ok(senderMatches('@firm.com', 'anyone@firm.com'))
assert.ok(senderMatches('firm.com', 'anyone@mail.firm.com'))
assert.ok(!senderMatches('@firm.com', 'x@notfirm.com'))
assert.ok(!senderMatches('', 'x@firm.com'))

// Quiet hours, including ones past midnight
const q = (on: boolean, start: number, end: number) => ({ quietHours: { on, start, end } })
const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m)
assert.ok(inQuietHours(q(true, 22, 7), at(23)))
assert.ok(inQuietHours(q(true, 22, 7), at(6, 59)))
assert.ok(!inQuietHours(q(true, 22, 7), at(7)))
assert.ok(!inQuietHours(q(true, 22, 7), at(12)))
assert.ok(inQuietHours(q(true, 12.5, 13.5), at(13)))
assert.ok(!inQuietHours(q(false, 22, 7), at(23)))

// Which sound plays: sender, then the account's own, then the general one
const s: Settings = { ...getSettings(), sounds: { newMail: 'tone:chime', reminder: 'system', sent: 'none' }, senderSounds: [{ match: '@client.co.za', sound: 'tone:sparkle' }] }
const work = { id: 'w', sounds: { newMail: 'tone:marimba', sent: '' } } as unknown as Account
const home = { id: 'h' } as Account
assert.equal(chooseSound('newMail', s, home, at(12), 'a@b.com'), 'tone:chime')
assert.equal(chooseSound('newMail', s, work, at(12), 'a@b.com'), 'tone:marimba')
assert.equal(chooseSound('newMail', s, work, at(12), 'jo@client.co.za'), 'tone:sparkle')
assert.equal(chooseSound('sent', s, work, at(12)), 'none') // '' falls through
assert.equal(chooseSound('reminder', s, work, at(12)), 'system')
assert.equal(chooseSound('newMail', { ...s, quietHours: { on: true, start: 22, end: 7 } }, work, at(23), 'jo@client.co.za'), 'none')

// Saved settings without the new sound fields still get them
assert.deepEqual(getSettings().sounds, { newMail: 'system', reminder: 'system', sent: 'none' })

// Added sound files: safe names, and nothing outside the sounds folder
assert.match(copyName('/home/me/My Sounds/Ding!! (v2).MP3'), /^Ding \(v2\)-[0-9a-f]{6}\.mp3$/)
assert.match(copyName('/x/.wav'), /^sound-[0-9a-f]{6}\.wav$/)
assert.equal(soundFilePath('file:Ding-abc123.mp3', '/s'), join('/s', 'Ding-abc123.mp3'))
for (const bad of ['file:../secrets.json', 'file:..', 'file:a/b.mp3', 'file:.hidden.mp3', 'file:x.exe', 'tone:chime', 'system'])
  assert.equal(soundFilePath(bad, '/s'), null, bad)
assert.equal(soundLabel('file:Ding-abc123.mp3'), 'Ding.mp3')
assert.equal(soundLabel('tone:bell'), 'Soft bell')
assert.ok(new Set(TONES.map((t) => t.id)).size === TONES.length)

console.log('sound tests passed')
