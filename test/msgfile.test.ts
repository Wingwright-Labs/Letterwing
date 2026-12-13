/** Outlook .msg files: what Letterwing writes reads back right in an independent .msg reader */
import assert from 'node:assert/strict'
import { simpleParser } from 'mailparser'
import * as reader from '@kenjiuno/msgreader'
import { buildMsg, msgInputFrom, msgToMime, readMsg } from '../src/main/msgFile'

// (A CommonJS package: its class is .default, once or twice over depending on the loader)
const MsgReader = ((reader as any).default?.default ?? (reader as any).default) as typeof reader.default

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const raw = [
  'From: "Retha van Wyk" <retha@example.co.za>',
  'To: Jo Smith <jo@example.com>, "Sam" <sam@example.com>',
  'Cc: boss@example.com',
  'Subject: =?UTF-8?Q?Re:_Quarterly_figures_=F0=9F=98=8A?=',
  'Date: Thu, 10 Dec 2026 09:30:00 +0200',
  'Message-ID: <abc123@example.co.za>',
  'In-Reply-To: <prev@example.com>',
  'Importance: high',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="outer"',
  '',
  '--outer',
  'Content-Type: multipart/related; boundary="rel"',
  '',
  '--rel',
  'Content-Type: multipart/alternative; boundary="alt"',
  '',
  '--alt',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Sure Retha 😊 here are the figures.',
  '--alt',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>Sure Retha 😊 here are the <b>figures</b>.</p><img src="cid:logo@x">',
  '--alt--',
  '--rel',
  'Content-Type: image/png',
  'Content-ID: <logo@x>',
  'Content-Disposition: inline; filename="logo.png"',
  'Content-Transfer-Encoding: base64',
  '',
  pixel.toString('base64'),
  '--rel--',
  '--outer',
  'Content-Type: text/csv; name="figures.csv"',
  'Content-Disposition: attachment; filename="figures.csv"',
  '',
  'quarter,amount',
  'Q4,1200',
  '--outer--',
  ''
].join('\r\n')

const p = await simpleParser(Buffer.from(raw), { keepCidLinks: true })
const file = buildMsg(msgInputFrom(p, true))
assert.equal(file.subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1', 'a compound file')

const msg = new MsgReader(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer)
const d = msg.getFileData() as any
assert.ok(!d.error, d.error)
assert.equal(d.messageClass, 'IPM.Note')
assert.equal(d.subject, 'Re: Quarterly figures 😊')
assert.equal(d.senderName, 'Retha van Wyk')
assert.equal(d.senderSmtpAddress ?? d.senderEmail, 'retha@example.co.za')
assert.match(d.body, /Sure Retha 😊 here are the figures\./)
assert.match(Buffer.from(d.html).toString('utf8'), /<b>figures<\/b>/)
assert.match(d.headers, /Message-ID: <abc123@example\.co\.za>/)
assert.equal(new Date(d.clientSubmitTime).toISOString(), '2026-12-10T07:30:00.000Z')

const recips = d.recipients.map((r: any) => `${r.recipType}:${r.name}<${r.smtpAddress ?? r.email}>`)
assert.deepEqual(recips, ['to:Jo Smith<jo@example.com>', 'to:Sam<sam@example.com>', 'cc:boss@example.com<boss@example.com>'])

assert.equal(d.attachments.length, 2)
const logo = d.attachments.find((a: any) => a.fileName === 'logo.png')
const csv = d.attachments.find((a: any) => a.fileName === 'figures.csv')
assert.equal(logo.pidContentId, 'logo@x')
assert.ok(logo.attachmentHidden, 'the picture in the text is not listed as an attachment')
assert.equal(Buffer.from(msg.getAttachment(csv).content).toString(), 'quarter,amount\r\nQ4,1200')
assert.deepEqual(Buffer.from(msg.getAttachment(logo).content), pixel)

// A message with nothing but text
const plain = await simpleParser(Buffer.from('From: a@b.co\r\nSubject: hi\r\n\r\nhello\r\n'))
const f2 = buildMsg(msgInputFrom(plain, false))
const d2 = new MsgReader(f2.buffer.slice(f2.byteOffset, f2.byteOffset + f2.length) as ArrayBuffer).getFileData() as any
assert.equal(d2.subject, 'hi')
assert.equal(d2.recipients.length, 0)
assert.equal(d2.attachments.length, 0)

console.log('msg file tests passed')

// Reading .msg files back (opened from disk or attached to mail): everything shown comes through
{
  const back = readMsg(file)
  assert.equal(back.subject, 'Re: Quarterly figures 😊')
  assert.deepEqual(back.from, { name: 'Retha van Wyk', address: 'retha@example.co.za' })
  assert.deepEqual(back.to.map((x) => x.address), ['jo@example.com', 'sam@example.com'])
  assert.deepEqual(back.cc.map((x) => x.address), ['boss@example.com'])
  assert.equal(back.date?.toISOString(), '2026-12-10T07:30:00.000Z')
  assert.equal(back.importance, 'high')
  assert.match(back.html ?? '', /<b>figures<\/b>/)
  assert.equal(back.attachments.length, 2)

  // As a MIME message, which is how Letterwing shows it
  const again = await simpleParser(msgToMime(back), { keepCidLinks: true })
  assert.equal(again.subject, 'Re: Quarterly figures 😊')
  assert.equal(again.from?.value[0].name, 'Retha van Wyk')
  assert.match(String(again.html), /<b>figures<\/b>/)
  assert.match(again.text ?? '', /Sure Retha 😊/)
  const csvBack = again.attachments.find((a) => a.filename === 'figures.csv')!
  assert.equal(csvBack.content.toString(), 'quarter,amount\r\nQ4,1200')
  const logoBack = again.attachments.find((a) => a.filename === 'logo.png')!
  assert.equal(logoBack.contentId, '<logo@x>')
  assert.ok(logoBack.content.equals(pixel))

  // A message attached to the .msg comes out as a mail file of its own
  const outer = buildMsg({ ...msgInputFrom(p, true), attachments: [] })
  assert.ok(readMsg(outer).attachments.length === 0)
  assert.throws(() => readMsg(Buffer.from('From: x\r\n\r\nhi')), /isn't an Outlook message/)
  console.log('reading .msg files: passed')
}
