/** Saved messages opened in Letterwing (.eml / .msg), attachment previews, and starting with the computer */
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { simpleParser } from 'mailparser'
import { fileAttachment, fileMessage, isMailFileName, mailFilesFromArgs, openMailData } from '../src/main/mailFiles'
import { buildMsg, msgInputFrom } from '../src/main/msgFile'
import { imageType, previewKind } from '../src/shared/preview'
import { autostartEntry, startedHidden } from '../src/main/autostart'
import { inQuietHours } from '../src/shared/sounds'

const eml = Buffer.from(
  [
    'From: "Thandi M" <thandi@example.co.za>',
    'To: jo@example.com',
    'Subject: Site photos',
    'Date: Fri, 11 Dec 2026 14:05:00 +0200',
    'Message-ID: <photos@example.co.za>',
    'List-Unsubscribe: <https://example.co.za/unsub>',
    'Authentication-Results: mx.example.com; dmarc=pass',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b"',
    '',
    '--b',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Photos from Thursday attached.',
    '--b',
    'Content-Type: image/png; name="site.png"',
    'Content-Disposition: attachment; filename="site.png"',
    'Content-Transfer-Encoding: base64',
    '',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    '--b--',
    ''
  ].join('\r\n')
)

// An .eml file opens as a message that is in no mailbox
{
  const key = await openMailData(eml, 'Site photos.eml')
  assert.match(key, /^file:/)
  const f = fileMessage(key)!
  assert.equal(f.summary.subject, 'Site photos')
  assert.equal(f.summary.from?.address, 'thandi@example.co.za')
  assert.equal(f.summary.accountId, '')
  assert.equal(f.summary.date, Date.parse('2026-12-11T12:05:00Z'))
  assert.equal(f.body.fromFile, 'Site photos.eml')
  assert.equal(f.body.unsubscribe, undefined, 'no mailbox to unsubscribe from')
  assert.equal(f.body.security, undefined, "a file's own headers prove nothing")
  assert.match(f.body.text ?? '', /Photos from Thursday/)
  assert.equal(f.body.attachments.length, 1)
  assert.equal(fileAttachment(key, '0').filename, 'site.png')
  assert.equal(fileAttachment(key, '0').content.subarray(1, 4).toString(), 'PNG')
  assert.throws(() => fileAttachment('file:gone', '0'), /no longer open/)
  console.log('opening .eml files: passed')
}

// An Outlook .msg file opens the same way
{
  const p = await simpleParser(eml)
  const key = await openMailData(buildMsg(msgInputFrom(p, true)), 'Site photos.msg')
  const f = fileMessage(key)!
  assert.equal(f.summary.subject, 'Site photos')
  assert.equal(f.summary.from?.name, 'Thandi M')
  assert.equal(f.body.attachments[0].filename, 'site.png')
  await assert.rejects(openMailData(Buffer.from('%PDF-1.7 not mail'), 'x.eml'), /doesn't look like an email/)
  console.log('opening .msg files: passed')
}

// What previews in the app, and what still goes to another app
{
  assert.equal(previewKind('photo.JPG', 'application/octet-stream'), 'image')
  assert.equal(previewKind('scan.pdf', 'application/octet-stream'), 'pdf')
  assert.equal(previewKind('', 'application/pdf'), 'pdf')
  assert.equal(previewKind('fwd.eml', 'application/octet-stream'), 'message')
  assert.equal(previewKind('Meeting notes.msg', 'application/octet-stream'), 'message')
  assert.equal(previewKind('', 'message/rfc822'), 'message')
  assert.equal(previewKind('invoice.exe', 'image/png'), null, 'the name decides')
  assert.equal(previewKind('invoice.png.exe', 'image/png'), null)
  assert.equal(previewKind('photo.heic', 'image/heic'), null, "Chromium can't draw HEIC")
  assert.equal(previewKind('image', 'image/png'), 'image')
  assert.equal(previewKind('report.docx', 'application/pdf'), null)
  assert.equal(imageType('logo.svg', 'application/octet-stream'), 'image/svg+xml')
  console.log('preview kinds: passed')
}

// Files handed over on the command line or by a file manager
{
  // Paths as this computer writes them (C:\\… on Windows, /home/… elsewhere)
  const home = resolve('/home/jo')
  const a = join(home, 'a.eml')
  const b = join(home, 'My Mail', 'b.MSG')
  assert.deepEqual(mailFilesFromArgs(['/opt/Letterwing/letterwing', '--hidden', a, pathToFileURL(b).href, 'mailto:x@y.z', join(home, 'c.pdf')], home), [a, b])
  assert.match(pathToFileURL(b).href, /My%20Mail/)
  assert.deepEqual(mailFilesFromArgs(['letterwing', 'saved/c.eml'], home), [join(home, 'saved', 'c.eml')])
  assert.ok(isMailFileName('x.EML') && !isMailFileName('x.eml.exe'))
  console.log('mail files from the command line: passed')
}

// Starting with the computer: the autostart entry, quoted as the Desktop Entry spec says
{
  assert.match(autostartEntry('/opt/Letterwing/letterwing', true), /^Exec=\/opt\/Letterwing\/letterwing --hidden$/m)
  assert.match(autostartEntry('/opt/Letterwing/letterwing', false), /^Exec=\/opt\/Letterwing\/letterwing$/m)
  assert.match(autostartEntry('/home/jo/Apps/Letterwing 0.1.45.AppImage', true), /^Exec="\/home\/jo\/Apps\/Letterwing 0\.1\.45\.AppImage" --hidden$/m)
  assert.ok(startedHidden(['x', '--hidden']) && !startedHidden(['x']))
  console.log('autostart entry: passed')
}

// Quiet hours (now also for new-mail alerts) across midnight
{
  const q = { quietHours: { on: true, start: 22, end: 7 } }
  assert.ok(inQuietHours(q, new Date(2026, 11, 13, 23, 30)))
  assert.ok(inQuietHours(q, new Date(2026, 11, 13, 6, 59)))
  assert.ok(!inQuietHours(q, new Date(2026, 11, 13, 7, 0)))
  assert.ok(!inQuietHours({ quietHours: { on: false, start: 22, end: 7 } }, new Date(2026, 11, 13, 23, 30)))
  console.log('quiet hours: passed')
}
