/**
 * S/MIME: signed and encrypted mail (RFC 8551), without touching any account or server, so it can be tested.
 *
 * node-forge (pure JavaScript, the same on every OS) reads .p12/.pfx files and makes and opens CMS signed and
 * enveloped data. Signatures are checked here with Node's own crypto and X509Certificate (forge can't verify
 * CMS, and can't read EC certificates), against the operating system's trusted authorities where Node offers
 * them, else Node's built-in list.
 */
import { createHash, randomBytes, verify as cryptoVerify, constants, X509Certificate, type KeyObject } from 'node:crypto'
import * as tls from 'node:tls'
import forge from 'node-forge'
import type { SmimeCert, SmimeInfo } from '@shared/types'

/** The account's own certificate and private key (PEM), and the authorities that issued it */
export interface SmimeIdentity {
  key: string
  cert: string
  chain: string[]
}

/** What a certificate is for and until when: shown in Settings */
export type CertSummary = SmimeCert

const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  envelopedData: '1.2.840.113549.1.7.3',
  messageDigest: '1.2.840.113549.1.9.4',
  rsa: '1.2.840.113549.1.1.1',
  pss: '1.2.840.113549.1.1.10'
}
const HASHES: Record<string, string> = {
  '1.3.14.3.2.26': 'sha1',
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
  // Signature algorithms that name their hash
  '1.2.840.113549.1.1.5': 'sha1',
  '1.2.840.113549.1.1.11': 'sha256',
  '1.2.840.113549.1.1.12': 'sha384',
  '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.1': 'sha1',
  '1.2.840.10045.4.3.2': 'sha256',
  '1.2.840.10045.4.3.3': 'sha384',
  '1.2.840.10045.4.3.4': 'sha512'
}

const bin = (b: Buffer) => forge.util.createBuffer(b.toString('binary'))
const fromBin = (s: string) => Buffer.from(s, 'binary')
const derOf = (node: forge.asn1.Asn1) => fromBin(forge.asn1.toDer(node).getBytes())
const children = (node: forge.asn1.Asn1 | undefined) => (Array.isArray(node?.value) ? (node.value as forge.asn1.Asn1[]) : [])
const oidOf = (node: forge.asn1.Asn1 | undefined) => (node ? forge.asn1.derToOid(node.value as string) : '')
/** An OCTET STRING's bytes, joined when it comes in pieces */
const octets = (node: forge.asn1.Asn1): Buffer => (Array.isArray(node.value) ? Buffer.concat(children(node).map(octets)) : fromBin(node.value as string))

// ---------------------------------------------------------------- certificates

export function summarise(pem: string): CertSummary {
  const c = new X509Certificate(pem)
  return { subject: cn(c.subject), emails: emailsOf(c), issuer: cn(c.issuer), notAfter: Date.parse(c.validTo) }
}
const cn = (dn: string) => /(?:^|\n)CN=([^\n]+)/.exec(dn)?.[1] ?? dn.split('\n')[0]
export function emailsOf(c: X509Certificate): string[] {
  const alt = [...(c.subjectAltName ?? '').matchAll(/email:([^,\s]+)/gi)].map((m) => m[1].toLowerCase())
  const subj = [...c.subject.matchAll(/emailAddress=([^\n]+)/gi)].map((m) => m[1].toLowerCase())
  return [...new Set([...alt, ...subj])]
}

/** A .p12 / .pfx file: the certificate with a private key, and any authorities with it. RSA keys only. */
export function readP12(file: Buffer, password: string): SmimeIdentity {
  let p12: forge.pkcs12.Pkcs12Pfx
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bin(file)), false, password)
  } catch (e) {
    const m = (e as Error).message
    throw new Error(/mac|password|integrity|decrypt/i.test(m) ? 'The password is wrong, or the file is damaged.' : `That isn't a certificate file Letterwing can read (${m}).`)
  }
  const keyBags = [...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []), ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? [])]
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []
  if (!keyBags.length) throw new Error('This file has no private key in it. Export the certificate "with the private key" (a .pfx or .p12 file).')
  const key = keyBags.find((b) => b.key)?.key as forge.pki.rsa.PrivateKey | undefined
  if (!key) throw new Error('This certificate uses an elliptic-curve key. Letterwing supports RSA certificates for signed and encrypted mail.')
  const certs = certBags.map((b) => b.cert).filter((c): c is forge.pki.Certificate => !!c)
  const mine = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n))
  if (!mine) throw new Error("The file's certificate doesn't belong to its private key.")
  return {
    key: forge.pki.privateKeyToPem(key),
    cert: forge.pki.certificateToPem(mine),
    chain: certs.filter((c) => c !== mine).map((c) => forge.pki.certificateToPem(c))
  }
}

let roots: X509Certificate[] | null = null
/** Authorities to trust: the OS's own where Node can read them (Windows, macOS, Linux), plus Node's list */
function trusted(): X509Certificate[] {
  if (roots) return roots
  const t = tls as unknown as { getCACertificates?: (kind: string) => string[] }
  const pems = new Set<string>(tls.rootCertificates)
  for (const kind of ['system', 'extra'])
    try {
      for (const p of t.getCACertificates?.(kind) ?? []) pems.add(p)
    } catch {
      // Not offered by this Node
    }
  roots = [...pems].flatMap((p) => {
    try {
      return [new X509Certificate(p)]
    } catch {
      return []
    }
  })
  return roots
}

/** Whether `cert` leads to a trusted authority through `pool`; why not when it doesn't */
function chainProblem(cert: X509Certificate, pool: X509Certificate[], at: number): string | null {
  const valid = (c: X509Certificate) => Date.parse(c.validFrom) <= at && at <= Date.parse(c.validTo)
  if (!valid(cert)) return at > Date.parse(cert.validTo) ? 'its certificate has expired' : "its certificate isn't valid yet"
  let c = cert
  for (let depth = 0; depth < 8; depth++) {
    const root = trusted().find((r) => c.checkIssued(r) && c.verify(r.publicKey))
    if (root || trusted().some((r) => r.fingerprint256 === c.fingerprint256)) return null
    const up = pool.find((p) => p.fingerprint256 !== c.fingerprint256 && c.checkIssued(p) && c.verify(p.publicKey))
    if (!up) return "its certificate isn't from an authority this computer trusts"
    if (!valid(up)) return "an authority in its certificate's chain has expired"
    c = up
  }
  return "its certificate's chain is too long to check"
}

// ---------------------------------------------------------------- verifying

export interface Verified {
  info: NonNullable<SmimeInfo['signed']>
  /** The signed content (the given detached content, or the content carried inside) */
  content: Buffer
  /** The signer's certificate, when the signature is good: kept so mail to them can be encrypted */
  signerPem?: string
}

/** A CMS SignedData, checked: the content's digest, the signature, the certificate chain and the sender's address */
export function verifySignature(der: Buffer, detached: Buffer | null, from: string, at = Date.now()): Verified {
  const info = (ci: forge.asn1.Asn1) => {
    if (oidOf(children(ci)[0]) !== OID.signedData) throw new Error('not signed data')
    return children(children(ci)[1])[0]
  }
  const sd = info(forge.asn1.fromDer(bin(der), false))
  const parts = children(sd)
  const encap = parts[2]
  const inner = children(encap)[1]
  const content = detached ?? (inner ? octets(children(inner)[0]) : Buffer.alloc(0))
  const certs: X509Certificate[] = []
  let signerInfos: forge.asn1.Asn1 | undefined
  for (const p of parts.slice(3)) {
    if (p.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && p.type === 0)
      for (const c of children(p))
        try {
          certs.push(new X509Certificate(derOf(c)))
        } catch {
          // An attribute certificate or something else unreadable: not needed
        }
    else if (p.tagClass === forge.asn1.Class.UNIVERSAL && p.type === forge.asn1.Type.SET) signerInfos = p
  }
  const si = children(signerInfos)[0]
  if (!si) return { info: { status: 'bad', by: '', reason: 'the signature is empty' }, content }
  const f = children(si)
  const sid = f[1]
  const digestAlg = HASHES[oidOf(children(f[2])[0])]
  let i = 3
  const signedAttrs = f[i].tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && f[i].type === 0 ? f[i++] : undefined
  const sigAlg = oidOf(children(f[i++])[0])
  const signature = octets(f[i])
  // Which certificate signed: issuer and serial number, or the key identifier
  const serial = sid.type === forge.asn1.Type.SEQUENCE ? fromBin(children(sid)[1].value as string).toString('hex').replace(/^0+/, '').toUpperCase() : null
  const signer = certs.find((c) => (serial ? c.serialNumber.replace(/^0+/, '').toUpperCase() === serial : true)) ?? certs[0]
  if (!signer) return { info: { status: 'bad', by: '', reason: "the signer's certificate isn't in the message" }, content }
  const by = cn(signer.subject)
  if (!digestAlg) return { info: { status: 'bad', by, reason: 'it uses a hash Letterwing doesn\'t know' }, content }
  let signedBytes: Buffer = content
  if (signedAttrs) {
    const md = children(signedAttrs).find((a) => oidOf(children(a)[0]) === OID.messageDigest)
    const want = md ? octets(children(children(md)[1])[0]) : null
    if (!want || !createHash(digestAlg).update(content).digest().equals(want))
      return { info: { status: 'bad', by, reason: 'the message was changed after it was signed' }, content }
    // The signature covers the attributes, encoded as a SET
    const asSet = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, children(signedAttrs))
    signedBytes = derOf(asSet)
  }
  const key: KeyObject = signer.publicKey
  const ok = (() => {
    try {
      if (sigAlg === OID.pss) return cryptoVerify(digestAlg, signedBytes, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO }, signature)
      return cryptoVerify(HASHES[sigAlg] ?? digestAlg, signedBytes, key, signature)
    } catch {
      return false
    }
  })()
  if (!ok) return { info: { status: 'bad', by, reason: 'the message was changed after it was signed' }, content }
  const signerPem = signer.toString()
  const emails = emailsOf(signer)
  if (from && !emails.includes(from.toLowerCase()))
    return { info: { status: 'warning', by, reason: `its certificate is for ${emails.join(', ') || 'someone else'}, not ${from}` }, content }
  const problem = chainProblem(signer, certs, at)
  if (problem) return { info: { status: 'warning', by, reason: problem, issuer: cn(signer.issuer) }, content, signerPem }
  return { info: { status: 'good', by, issuer: cn(signer.issuer) }, content, signerPem }
}

// ---------------------------------------------------------------- MIME

interface Entity {
  /** Header lines as written (folded lines kept with their field) */
  headers: string[]
  body: Buffer
}

function splitEntity(raw: Buffer): Entity {
  // The first blank line, whichever line ends it uses: some programs (OpenSSL) mix LF and CRLF in one message
  const m = /\r?\n\r?\n/.exec(raw.toString('latin1'))
  const at = m ? m.index : -1
  const sep = m ? m[0].length : 0
  const head = at < 0 ? raw.toString('latin1') : raw.subarray(0, at).toString('latin1')
  const headers: string[] = []
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1] += `\r\n${line}`
    else if (line) headers.push(line)
  }
  return { headers, body: at < 0 ? Buffer.alloc(0) : raw.subarray(at + sep) }
}

const fieldName = (h: string) => h.slice(0, h.indexOf(':')).trim().toLowerCase()
const fieldValue = (h: string) => h.slice(h.indexOf(':') + 1).replace(/\r?\n[ \t]+/g, ' ').trim()
const header = (e: Entity, name: string) => {
  const h = e.headers.find((x) => fieldName(x) === name)
  return h ? fieldValue(h) : ''
}
const param = (value: string, name: string) => new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(value)?.slice(1).find(Boolean) ?? ''
const isContent = (h: string) => fieldName(h).startsWith('content-')
const CRLF = (s: string) => s.replace(/\r?\n/g, '\r\n')

/** The outer message's own headers (From, Subject…) with a new content entity */
function withOuter(outer: Entity, inner: Buffer): Buffer {
  const own = outer.headers.filter((h) => !isContent(h))
  return Buffer.concat([Buffer.from(own.join('\r\n') + '\r\n', 'latin1'), inner])
}

const base64Lines = (b: Buffer) => b.toString('base64').replace(/.{1,76}/g, '$&\r\n')

// ---------------------------------------------------------------- outgoing

/**
 * A finished message, signed (clear-signed, so mail programs without S/MIME still show it) and/or encrypted to
 * the recipients' certificates and the sender's own (so the Sent copy can be read).
 */
export function protect(mime: Buffer, opts: { sign?: SmimeIdentity; encryptTo?: string[] }): Buffer {
  const outer = splitEntity(mime)
  // The content: its Content-* headers and body, with CRLF line ends (what gets signed must match what's sent)
  let entity: Buffer = Buffer.concat([Buffer.from(outer.headers.filter(isContent).join('\r\n') + '\r\n\r\n', 'latin1'), Buffer.from(CRLF(outer.body.toString('latin1')), 'latin1')])
  if (opts.sign) {
    const p7 = forge.pkcs7.createSignedData()
    p7.content = bin(entity)
    const cert = forge.pki.certificateFromPem(opts.sign.cert)
    p7.addCertificate(cert)
    for (const c of opts.sign.chain) p7.addCertificate(c)
    p7.addSigner({
      key: forge.pki.privateKeyFromPem(opts.sign.key),
      certificate: cert,
      digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.messageDigest },
        { type: forge.pki.oids.signingTime, value: new Date() as unknown as string }
      ]
    })
    p7.sign({ detached: true })
    const boundary = `----=_lw_signed_${randomBytes(12).toString('hex')}`
    entity = Buffer.concat([
      Buffer.from(`Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256; boundary="${boundary}"\r\n\r\nThis is a signed message.\r\n\r\n--${boundary}\r\n`, 'latin1'),
      entity,
      Buffer.from(
        `\r\n--${boundary}\r\nContent-Type: application/pkcs7-signature; name="smime.p7s"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="smime.p7s"\r\n\r\n${base64Lines(fromBin(forge.asn1.toDer(p7.toAsn1()).getBytes()))}\r\n--${boundary}--\r\n`,
        'latin1'
      )
    ])
  }
  if (opts.encryptTo?.length) {
    const p7 = forge.pkcs7.createEnvelopedData()
    for (const pem of opts.encryptTo) p7.addRecipient(forge.pki.certificateFromPem(pem))
    p7.content = bin(entity)
    p7.encrypt(undefined, forge.pki.oids['aes256-CBC'])
    entity = Buffer.from(
      'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="smime.p7m"\r\n\r\n' +
        base64Lines(fromBin(forge.asn1.toDer(p7.toAsn1()).getBytes())),
      'latin1'
    )
  }
  return withOuter(outer, entity)
}

// ---------------------------------------------------------------- incoming

export interface Opened {
  /** The message to show: the outer headers with the signed or decrypted content */
  mime: Buffer
  info: SmimeInfo
  /** A good signer's certificate, to keep for encrypting to them */
  signerPem?: string
}

const isPkcs7Mime = (type: string) => /^application\/(x-)?pkcs7-mime\b/i.test(type)
const isSignedMultipart = (type: string) => /^multipart\/signed\b/i.test(type) && /pkcs7-signature/i.test(param(type, 'protocol'))

/** Whether a message is S/MIME at all (cheap: looks at its top Content-Type only) */
export function isSmime(raw: Buffer): boolean {
  const type = header(splitEntity(raw.subarray(0, 64 * 1024)), 'content-type')
  return isPkcs7Mime(type) || isSignedMultipart(type)
}

/** Opens a signed and/or encrypted message; null when it's neither. `identity` is needed to decrypt. */
export function openSmime(raw: Buffer, sender: string | undefined, identity: SmimeIdentity | null, at = Date.now()): Opened | null {
  const outer = splitEntity(raw)
  // The sender's address, from the From header unless given
  const fromHeader = header(outer, 'from')
  const from = sender ?? (/<([^>]+)>/.exec(fromHeader)?.[1] ?? fromHeader).trim()
  const info: SmimeInfo = {}
  let signerPem: string | undefined
  let entity: Buffer = Buffer.concat([Buffer.from(outer.headers.filter(isContent).join('\r\n') + '\r\n\r\n', 'latin1'), outer.body])
  let touched = false
  // Encrypted, then perhaps signed inside (or signed, then encrypted: both orders are allowed)
  for (let layer = 0; layer < 3; layer++) {
    const e = splitEntity(entity)
    const type = header(e, 'content-type')
    if (isSignedMultipart(type)) {
      const boundary = param(type, 'boundary')
      const text = e.body.toString('latin1')
      const marker = `--${boundary}`
      const first = text.indexOf(marker)
      const second = text.indexOf(`\r\n${marker}`, first + marker.length)
      const second2 = second >= 0 ? second : text.indexOf(`\n${marker}`, first + marker.length)
      if (first < 0 || second2 < 0) return null
      const start = text.indexOf('\n', first) + 1
      const signedPart = Buffer.from(text.slice(start, second2), 'latin1')
      const sigStart = text.indexOf('\n', second2 + marker.length + 1) + 1
      const end = text.indexOf(marker, sigStart)
      const sigEntity = splitEntity(Buffer.from(text.slice(sigStart, end < 0 ? undefined : end), 'latin1'))
      const der = Buffer.from(sigEntity.body.toString('latin1').replace(/\s+/g, ''), 'base64')
      try {
        const v = verifySignature(der, Buffer.from(CRLF(signedPart.toString('latin1')), 'latin1'), from, at)
        info.signed = v.info
        signerPem = v.signerPem
      } catch (err) {
        info.signed = { status: 'bad', by: '', reason: `the signature couldn't be read (${(err as Error).message})` }
      }
      entity = signedPart
      touched = true
      continue
    }
    if (!isPkcs7Mime(type)) break
    const der = Buffer.from(e.body.toString('latin1').replace(/\s+/g, ''), 'base64')
    let ci: forge.asn1.Asn1
    try {
      ci = forge.asn1.fromDer(bin(der), false)
    } catch {
      return { mime: raw, info: { ...info, locked: "Letterwing couldn't read this message's encryption." } }
    }
    const kind = oidOf(children(ci)[0])
    if (kind === OID.signedData) {
      // Opaque signed: the content travels inside the signature
      try {
        const v = verifySignature(der, null, from, at)
        info.signed = v.info
        signerPem = v.signerPem
        entity = v.content
      } catch (err) {
        info.signed = { status: 'bad', by: '', reason: `the signature couldn't be read (${(err as Error).message})` }
        return { mime: raw, info }
      }
      touched = true
      continue
    }
    if (kind !== OID.envelopedData) break
    info.encrypted = true
    touched = true
    if (!identity) return { mime: raw, info: { ...info, locked: 'This message is encrypted. To read it, add your certificate in Settings → Accounts (S/MIME certificate).' } }
    try {
      const p7 = forge.pkcs7.messageFromAsn1(ci) as forge.pkcs7.PkcsEnvelopedData & { findRecipient(c: forge.pki.Certificate): unknown; decrypt(r: unknown, k: forge.pki.PrivateKey): void }
      const r = p7.findRecipient(forge.pki.certificateFromPem(identity.cert))
      if (!r) return { mime: raw, info: { ...info, locked: "This message is encrypted for a different certificate than yours, so it can't be opened here." } }
      p7.decrypt(r, forge.pki.privateKeyFromPem(identity.key))
      entity = fromBin((p7.content as forge.util.ByteStringBuffer).getBytes())
    } catch (err) {
      return { mime: raw, info: { ...info, locked: `This encrypted message couldn't be opened (${(err as Error).message}).` } }
    }
  }
  return touched ? { mime: withOuter(outer, entity), info, ...(signerPem ? { signerPem } : {}) } : null
}
