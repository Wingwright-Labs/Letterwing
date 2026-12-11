/**
 * S/MIME: certificate files, signing, encrypting, opening, tampering, and (where OpenSSL is installed)
 * agreement with OpenSSL in both directions, standing in for other mail programs.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import forge from 'node-forge'
import { caCert, person } from './smime-fixtures'
import { simpleParser } from 'mailparser'
import { isSmime, openSmime, protect, readP12, summarise, type SmimeIdentity } from '../src/main/smimeCore'

const retha = readP12(person('Retha Botha', 'retha@example.test', '0a'), 'secret')
const sipho = readP12(person('Sipho Dlamini', 'sipho@example.test', '0b'), 'secret')

// Certificate files
assert.throws(() => readP12(person('X', 'x@example.test', '0c'), 'wrong'), /password is wrong/)
assert.throws(() => readP12(Buffer.from('not a certificate'), 'x'), /isn't a certificate file/)
assert.equal(retha.chain.length, 1, 'the authority came with it')
const s = summarise(retha.cert)
assert.deepEqual(s.emails, ['retha@example.test'])
assert.equal(s.subject, 'Retha Botha')
assert.equal(s.issuer, 'Letterwing Test CA')

const mime = Buffer.from(
  [
    'From: Retha Botha <retha@example.test>',
    'To: Sipho Dlamini <sipho@example.test>',
    'Subject: Quarterly figures',
    'Message-ID: <q1@example.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'The figures are attached =F0=9F=98=8A',
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>The figures are attached</p>',
    '--b1--',
    ''
  ].join('\r\n')
)


// Signed: opens, says who signed, and that the test authority isn't trusted on this computer
const signed = protect(mime, { sign: retha })
assert.ok(isSmime(signed) && !isSmime(mime))
assert.match(signed.toString(), /Subject: Quarterly figures/, 'headers stay readable')
assert.match(signed.toString(), /The figures are attached/, 'clear-signed: readable without S/MIME')
const o1 = openSmime(signed, 'retha@example.test', null)!
assert.equal(o1.info.signed?.by, "Retha Botha")
assert.equal(o1.info.signed?.status, 'warning')
assert.match(o1.info.signed!.reason!, /authority this computer trusts/)
assert.ok(o1.signerPem, "a good signature's certificate is kept for encrypting")
const p1 = await simpleParser(o1.mime)
assert.equal(p1.subject, 'Quarterly figures')
assert.equal(p1.text?.trim(), 'The figures are attached 😊')

// A different sender than the certificate's
assert.match(openSmime(signed, 'someone@else.test', null)!.info.signed!.reason!, /certificate is for retha@example.test/)
// Tampered: one word changed
const tampered = Buffer.from(signed.toString('latin1').replace('The figures are attached', 'The figures are ATTACHED'), 'latin1')
assert.equal(openSmime(tampered, 'retha@example.test', null)!.info.signed?.status, 'bad')
// Lines ending in LF only (some servers rewrite them) still verify
const lf = Buffer.from(signed.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
assert.equal(openSmime(lf, 'retha@example.test', null)!.info.signed?.status, 'warning')
// Not S/MIME at all
assert.equal(openSmime(mime, 'retha@example.test', null), null)

// Encrypted to Sipho and Retha (so her Sent copy opens)
const sealed = protect(mime, { encryptTo: [sipho.cert, retha.cert] })
assert.doesNotMatch(sealed.toString(), /figures are attached/)
assert.match(sealed.toString(), /Subject: Quarterly figures/)
for (const who of [sipho, retha]) {
  const o = openSmime(sealed, 'retha@example.test', who)!
  assert.ok(o.info.encrypted && !o.info.locked)
  assert.equal((await simpleParser(o.mime)).text?.trim(), 'The figures are attached 😊')
}
assert.match(openSmime(sealed, 'retha@example.test', null)!.info.locked!, /add your certificate/)
const stranger: SmimeIdentity = readP12(person('Stranger', 'stranger@example.test', '0d'), 'secret')
assert.match(openSmime(sealed, 'retha@example.test', stranger)!.info.locked!, /different certificate/)

// Signed and encrypted
const both = protect(mime, { sign: retha, encryptTo: [sipho.cert, retha.cert] })
const o3 = openSmime(both, 'retha@example.test', sipho)!
assert.ok(o3.info.encrypted)
assert.equal(o3.info.signed?.by, 'Retha Botha')
assert.notEqual(o3.info.signed?.status, 'bad')
assert.equal((await simpleParser(o3.mime)).subject, 'Quarterly figures')

// Agreement with OpenSSL, when it's installed
const openssl = spawnSync('openssl', ['version'], { encoding: 'utf8' })
if (openssl.status === 0) {
  const dir = mkdtempSync(join(tmpdir(), 'lw-smime-'))
  const f = (name: string, data: string | Buffer) => (writeFileSync(join(dir, name), data), join(dir, name))
  const ssl = (args: string[]) => spawnSync('openssl', args, { encoding: 'buffer' })
  f('ca.pem', forge.pki.certificateToPem(caCert))
  // OpenSSL checks what Letterwing signed and decrypts what it encrypted
  const v = ssl(['smime', '-verify', '-in', f('signed.eml', signed), '-CAfile', join(dir, 'ca.pem'), '-purpose', 'any'])
  assert.equal(v.status, 0, `OpenSSL rejected Letterwing's signature: ${v.stderr}`)
  assert.match(v.stdout.toString(), /figures are attached/)
  const d = ssl(['smime', '-decrypt', '-in', f('sealed.eml', sealed), '-recip', f('sipho.pem', sipho.cert), '-inkey', f('sipho.key', sipho.key)])
  assert.equal(d.status, 0, `OpenSSL couldn't decrypt: ${d.stderr}`)
  assert.match(d.stdout.toString(), /figures are attached/)
  // Letterwing checks what OpenSSL signed (clear and opaque) and opens what it encrypted
  f('body.eml', 'Content-Type: text/plain\r\n\r\nSigned by OpenSSL\r\n')
  for (const extra of [[], ['-nodetach']]) {
    const sg = ssl(['smime', '-sign', '-in', join(dir, 'body.eml'), '-signer', f('retha.pem', retha.cert), '-inkey', f('retha.key', retha.key), '-from', 'retha@example.test', '-subject', 'From OpenSSL', ...extra])
    assert.equal(sg.status, 0, String(sg.stderr))
    // OpenSSL on Windows writes S/MIME in text mode, turning each CRLF into CR CR LF: undo that (mail never travels that way)
    const out = process.platform === 'win32' ? Buffer.from(sg.stdout.toString('latin1').replace(/\r\r\n/g, '\r\n'), 'latin1') : sg.stdout
    const o = openSmime(out, 'retha@example.test', null)!
    assert.equal(o.info.signed?.by, 'Retha Botha', `OpenSSL ${extra.join(' ') || 'clear'}-signed`)
    assert.notEqual(o.info.signed?.status, 'bad', `OpenSSL ${extra.join(' ') || 'clear'}-signed: ${o.info.signed?.reason}`)
    assert.match((await simpleParser(o.mime)).text ?? '', /Signed by OpenSSL/)
  }
  const en = ssl(['smime', '-encrypt', '-aes256', '-in', join(dir, 'body.eml'), '-subject', 'Secret', join(dir, 'sipho.pem')])
  assert.equal(en.status, 0, String(en.stderr))
  const o = openSmime(en.stdout, 'retha@example.test', sipho)!
  assert.ok(o.info.encrypted && !o.info.locked, o.info.locked ?? '')
  assert.match((await simpleParser(o.mime)).text ?? '', /Signed by OpenSSL/)
  console.log('smime: agrees with OpenSSL')
} else console.log('smime: OpenSSL not installed, skipped the cross-check')

console.log('smime tests passed')
