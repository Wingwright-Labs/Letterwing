/**
 * Outlook .msg files (MS-OXMSG): a compound file (like old .doc files) holding the message's MAPI properties,
 * one storage per recipient and one per attachment. Only what's needed to open the mail in Outlook (and in
 * other programs that read .msg) is written: who, when, subject, the text and HTML, headers and attachments.
 */
import CFB from 'cfb'
import type { ParsedMail, AddressObject, EmailAddress } from 'mailparser'

// Property types
const PT_LONG = 0x0003
const PT_BOOLEAN = 0x000b
const PT_SYSTIME = 0x0040
const PT_UNICODE = 0x001f
const PT_BINARY = 0x0102

type Value = { type: typeof PT_LONG; v: number } | { type: typeof PT_BOOLEAN; v: boolean } | { type: typeof PT_SYSTIME; v: Date } | { type: typeof PT_UNICODE; v: string } | { type: typeof PT_BINARY; v: Buffer }
type Props = Map<number, Value>

const long = (v: number): Value => ({ type: PT_LONG, v })
const bool = (v: boolean): Value => ({ type: PT_BOOLEAN, v })
const time = (v: Date): Value => ({ type: PT_SYSTIME, v })
const str = (v: string): Value => ({ type: PT_UNICODE, v })
const bin = (v: Buffer): Value => ({ type: PT_BINARY, v })

export interface MsgPerson {
  name: string
  address: string
}

export interface MsgInput {
  subject: string
  from: MsgPerson | null
  to: MsgPerson[]
  cc: MsgPerson[]
  bcc: MsgPerson[]
  date: Date | null
  messageId?: string
  inReplyTo?: string
  references?: string
  /** The message's headers as received */
  headers: string
  text: string
  html: string | null
  importance: 'high' | 'normal' | 'low'
  read: boolean
  attachments: { filename: string; contentType: string; content: Buffer; contentId?: string; inline: boolean }[]
}

const people = (a: AddressObject | AddressObject[] | undefined): MsgPerson[] =>
  (Array.isArray(a) ? a : a ? [a] : [])
    .flatMap((o) => o.value)
    .flatMap(function flat(e: EmailAddress): EmailAddress[] {
      return e.group ? e.group.flatMap(flat) : [e]
    })
    .filter((e) => e.address)
    .map((e) => ({ name: e.name || e.address!, address: e.address! }))

/** What a .msg needs, from a parsed message */
export function msgInputFrom(p: ParsedMail, read: boolean): MsgInput {
  // mailparser files Importance / X-Priority / X-MSMail-Priority under "priority" (high, normal or low)
  const imp = String(p.headers.get('priority') ?? p.headers.get('importance') ?? p.headers.get('x-priority') ?? '').toLowerCase()
  const refs = p.references ? (Array.isArray(p.references) ? p.references.join(' ') : p.references) : undefined
  return {
    subject: p.subject ?? '',
    from: people(p.from)[0] ?? null,
    to: people(p.to),
    cc: people(p.cc),
    bcc: people(p.bcc),
    date: p.date ?? null,
    messageId: p.messageId,
    inReplyTo: p.inReplyTo,
    references: refs,
    headers: p.headerLines.map((h) => h.line).join('\r\n') + '\r\n',
    text: p.text ?? '',
    html: typeof p.html === 'string' ? p.html : null,
    importance: /high|^1|^2/.test(imp) ? 'high' : /low|^4|^5/.test(imp) ? 'low' : 'normal',
    read,
    attachments: p.attachments.map((a, i) => ({
      filename: a.filename ?? `attachment-${i + 1}`,
      contentType: a.contentType,
      content: a.content,
      contentId: a.contentId?.replace(/^<|>$/g, ''),
      inline: a.contentDisposition === 'inline' && !!a.contentId
    }))
  }
}

const fileTime = (d: Date): Buffer => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE((BigInt(d.getTime()) + 11644473600000n) * 10000n)
  return b
}

const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, '0')

/** Writes a property list: fixed values go in the properties stream, the rest in a stream each */
function writeProps(cfb: CFB.CFB$Container, dir: string, props: Props, header: Buffer): void {
  const rows: Buffer[] = [header]
  for (const [id, val] of props) {
    const row = Buffer.alloc(16)
    row.writeUInt32LE(((id << 16) | val.type) >>> 0, 0)
    row.writeUInt32LE(6, 4) // readable | writable
    switch (val.type) {
      case PT_LONG:
        row.writeInt32LE(val.v, 8)
        break
      case PT_BOOLEAN:
        row.writeUInt16LE(val.v ? 1 : 0, 8)
        break
      case PT_SYSTIME:
        fileTime(val.v).copy(row, 8)
        break
      default: {
        const data = val.type === PT_UNICODE ? Buffer.from(val.v, 'utf16le') : val.v
        CFB.utils.cfb_add(cfb, `${dir}__substg1.0_${hex(id, 4)}${hex(val.type, 4)}`, data)
        // Strings count their (unwritten) closing null
        row.writeUInt32LE(data.length + (val.type === PT_UNICODE ? 2 : 0), 8)
      }
    }
    rows.push(row)
  }
  CFB.utils.cfb_add(cfb, `${dir}__properties_version1.0`, Buffer.concat(rows))
}

const display = (list: MsgPerson[]) => list.map((p) => p.name).join('; ')

export function buildMsg(m: MsgInput): Buffer {
  const cfb = CFB.utils.cfb_new()
  CFB.utils.cfb_del(cfb, '/\u0001Sh33tJ5')

  const props: Props = new Map()
  props.set(0x001a, str('IPM.Note')) // message class
  props.set(0x340d, long(0x00040000)) // store support mask: Unicode
  props.set(0x0037, str(m.subject)) // subject
  props.set(0x0e1d, str(m.subject.replace(/^((re|fw|fwd|aw|wg|sv)\s*:\s*)+/i, ''))) // normalised subject
  props.set(0x0e07, long(m.read ? 1 : 0)) // flags: read
  props.set(0x0017, long(m.importance === 'high' ? 2 : m.importance === 'low' ? 0 : 1))
  props.set(0x0e1b, bool(m.attachments.some((a) => !a.inline))) // has attachments
  if (m.date) {
    props.set(0x0039, time(m.date)) // sent
    props.set(0x0e06, time(m.date)) // delivered
  }
  if (m.from)
    for (const [name, type, address, smtp] of [
      [0x0c1a, 0x0c1e, 0x0c1f, 0x5d01], // sender
      [0x0042, 0x0064, 0x0065, 0x5d02] // sent representing
    ]) {
      props.set(name, str(m.from.name))
      props.set(type, str('SMTP'))
      props.set(address, str(m.from.address))
      props.set(smtp, str(m.from.address))
    }
  props.set(0x0e04, str(display(m.to))) // display to
  props.set(0x0e03, str(display(m.cc))) // display cc
  props.set(0x0e02, str(display(m.bcc))) // display bcc
  props.set(0x1000, str(m.text)) // plain text
  if (m.html) {
    props.set(0x1013, bin(Buffer.from(m.html, 'utf8'))) // HTML
    props.set(0x3fde, long(65001)) // ... in UTF-8
  }
  props.set(0x007d, str(m.headers)) // internet headers
  if (m.messageId) props.set(0x1035, str(m.messageId))
  if (m.inReplyTo) props.set(0x1042, str(m.inReplyTo))
  if (m.references) props.set(0x1039, str(m.references))

  const recipients = [...m.to.map((p) => [p, 1] as const), ...m.cc.map((p) => [p, 2] as const), ...m.bcc.map((p) => [p, 3] as const)]
  recipients.forEach(([p, kind], i) => {
    const r: Props = new Map()
    r.set(0x0c15, long(kind)) // to / cc / bcc
    r.set(0x3000, long(i)) // row id
    r.set(0x0ffe, long(6)) // a mail user
    r.set(0x3900, long(0))
    r.set(0x3001, str(p.name))
    r.set(0x3002, str('SMTP'))
    r.set(0x3003, str(p.address))
    r.set(0x39fe, str(p.address))
    writeProps(cfb, `/__recip_version1.0_#${hex(i, 8)}/`, r, Buffer.alloc(8))
  })

  m.attachments.forEach((a, i) => {
    const r: Props = new Map()
    r.set(0x0ffe, long(7)) // an attachment
    r.set(0x0e21, long(i)) // number
    r.set(0x3705, long(1)) // by value
    r.set(0x3701, bin(a.content))
    r.set(0x0e20, long(a.content.length))
    r.set(0x3001, str(a.filename))
    r.set(0x3704, str(a.filename))
    r.set(0x3707, str(a.filename))
    r.set(0x370e, str(a.contentType))
    if (a.contentId) r.set(0x3712, str(a.contentId))
    if (a.inline) {
      r.set(0x7ffe, bool(true)) // hidden: a picture in the text
      r.set(0x3714, long(4)) // referenced by the HTML
    }
    writeProps(cfb, `/__attach_version1.0_#${hex(i, 8)}/`, r, Buffer.alloc(8))
  })

  // Named properties: none, but the storage must be there
  for (const s of ['00020102', '00030102', '00040102']) CFB.utils.cfb_add(cfb, `/__nameid_version1.0/__substg1.0_${s}`, Buffer.alloc(0))

  const header = Buffer.alloc(32)
  header.writeUInt32LE(recipients.length, 8) // next recipient id
  header.writeUInt32LE(m.attachments.length, 12) // next attachment id
  header.writeUInt32LE(recipients.length, 16)
  header.writeUInt32LE(m.attachments.length, 20)
  writeProps(cfb, '/', props, header)

  return Buffer.from(CFB.write(cfb, { type: 'buffer' }) as Uint8Array)
}

// Reading .msg files: opened from disk, or attached to a mail. They become a MIME message (msgToMime), so they're
// shown, forwarded and saved like any other mail.

const PT_STRING8 = 0x001e
const PT_OBJECT = 0x000d

/** A .msg file starts with the compound-file signature */
export const isMsgFile = (data: Buffer): boolean => data.length > 8 && data.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))

/** One storage (the message, a recipient, an attachment, or an attached message) and its properties */
class Storage {
  constructor(
    readonly streams: Map<string, Buffer>,
    readonly dir: string
  ) {}
  private stream(id: number, type: number): Buffer | undefined {
    return this.streams.get(`${this.dir}__substg1.0_${hex(id, 4)}${hex(type, 4)}`)
  }
  str(...ids: number[]): string {
    for (const id of ids) {
      const u = this.stream(id, PT_UNICODE)
      if (u) return u.toString('utf16le').replace(/\0+$/, '')
      const a = this.stream(id, PT_STRING8)
      if (a) return decode8(a).replace(/\0+$/, '')
    }
    return ''
  }
  bin(id: number): Buffer | undefined {
    return this.stream(id, PT_BINARY)
  }
  /** Fixed-size values (numbers, booleans, times) sit in the properties stream, after a header */
  fixed(id: number, headerSize: number): Buffer | undefined {
    const props = this.streams.get(`${this.dir}__properties_version1.0`)
    if (!props) return undefined
    for (let at = headerSize; at + 16 <= props.length; at += 16) if (props.readUInt32LE(at) >>> 16 === id) return props.subarray(at + 8, at + 16)
    return undefined
  }
  /** Sub-storages: recipients, attachments, or an attached message's own */
  children(prefix: string): Storage[] {
    const names = new Set<string>()
    for (const path of this.streams.keys()) {
      if (!path.startsWith(this.dir + prefix)) continue
      names.add(path.slice(this.dir.length).split('/')[0])
    }
    return [...names].sort().map((n) => new Storage(this.streams, `${this.dir}${n}/`))
  }
  has(sub: string): boolean {
    for (const path of this.streams.keys()) if (path.startsWith(this.dir + sub)) return true
    return false
  }
}

/** 8-bit strings: UTF-8 when they are, else Windows-1252 (close enough to Latin-1 for names and subjects) */
function decode8(b: Buffer): string {
  const s = b.toString('utf8')
  return s.includes('\ufffd') ? b.toString('latin1') : s
}

const smtpOnly = (s: string) => (/^[^@\s]+@[^@\s]+$/.test(s) ? s : '')

function readStorage(s: Storage, top: boolean): MsgInput {
  const headerSize = top ? 32 : 24
  const timeAt = (id: number): Date | null => {
    const v = s.fixed(id, headerSize)
    if (!v) return null
    const ms = Number(v.readBigUInt64LE(0) / 10000n) - 11644473600000
    return ms > 0 ? new Date(ms) : null
  }
  const imp = s.fixed(0x0017, headerSize)?.readInt32LE(0)
  const people = (kind: number) =>
    s
      .children('__recip_version1.0_#')
      .filter((r) => (r.fixed(0x0c15, 8)?.readInt32LE(0) ?? 1) === kind)
      .map((r) => {
        const address = smtpOnly(r.str(0x39fe)) || smtpOnly(r.str(0x3003))
        return { name: r.str(0x3001) || address, address }
      })
      .filter((p) => p.address)
  const fromAddress = smtpOnly(s.str(0x5d01)) || smtpOnly(s.str(0x0c1f)) || smtpOnly(s.str(0x5d02)) || smtpOnly(s.str(0x0065))
  const fromName = s.str(0x0c1a, 0x0042) || fromAddress
  const html = s.bin(0x1013)?.toString('utf8') ?? (s.str(0x1013) || null)
  const attachments = s.children('__attach_version1.0_#').flatMap((a) => {
    const name = a.str(0x3707, 0x3704, 0x3001)
    const inline = a.fixed(0x7ffe, 8)?.readUInt16LE(0) === 1
    const contentId = a.str(0x3712) || undefined
    const data = a.bin(0x3701)
    if (data) return [{ filename: name || 'attachment', contentType: a.str(0x370e) || 'application/octet-stream', content: data, contentId, inline }]
    // An attached Outlook message: kept as a mail file of its own (opens in Letterwing too)
    const sub = `__substg1.0_${hex(0x3701, 4)}${hex(PT_OBJECT, 4)}/`
    if (a.has(sub)) {
      const inner = readStorage(new Storage(a.streams, a.dir + sub), false)
      return [{ filename: `${(name || inner.subject || 'message').replace(/\.msg$/i, '')}.eml`, contentType: 'message/rfc822', content: msgMimeSync(inner), inline: false }]
    }
    return []
  })
  return {
    subject: s.str(0x0037),
    from: fromAddress ? { name: fromName, address: fromAddress } : null,
    to: people(1),
    cc: people(2),
    bcc: people(3),
    date: timeAt(0x0039) ?? timeAt(0x0e06),
    messageId: s.str(0x1035) || undefined,
    inReplyTo: s.str(0x1042) || undefined,
    references: s.str(0x1039) || undefined,
    headers: s.str(0x007d),
    text: s.str(0x1000),
    html,
    importance: imp === 2 ? 'high' : imp === 0 ? 'low' : 'normal',
    read: true,
    attachments
  }
}

/** The message in a .msg file. Bodies stored only as RTF (no HTML or text) aren't read: those show as empty. */
export function readMsg(data: Buffer): MsgInput {
  if (!isMsgFile(data)) throw new Error("That isn't an Outlook message file.")
  const cfb = CFB.read(data, { type: 'buffer' })
  const streams = new Map<string, Buffer>()
  cfb.FullPaths.forEach((path, i) => {
    const e = cfb.FileIndex[i]
    // Paths start with the root's own name ("Root Entry/"): keep them from the first slash
    if (e.type === 2 && e.content) streams.set(path.slice(path.indexOf('/')), Buffer.from(e.content as Uint8Array))
  })
  return readStorage(new Storage(streams, '/'), true)
}

/** A plain MIME message from what a .msg held (attached messages inside are built the same way) */
function msgMimeSync(m: MsgInput): Buffer {
  const addr = (p: MsgPerson) => (p.name && p.name !== p.address ? `"${p.name.replace(/["\\]/g, '')}" <${p.address}>` : p.address)
  const boundary = `lw-${Math.random().toString(36).slice(2)}`
  const b64 = (b: Buffer) => b.toString('base64').replace(/.{76}/g, '$&\r\n')
  const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)
  const head = [
    m.from ? `From: ${word(addr(m.from))}` : '',
    m.to.length ? `To: ${word(m.to.map(addr).join(', '))}` : '',
    m.cc.length ? `Cc: ${word(m.cc.map(addr).join(', '))}` : '',
    `Subject: ${word(m.subject)}`,
    m.date ? `Date: ${m.date.toUTCString().replace('GMT', '+0000')}` : '',
    m.messageId ? `Message-ID: ${m.messageId}` : '',
    m.inReplyTo ? `In-Reply-To: ${m.inReplyTo}` : '',
    m.references ? `References: ${m.references}` : '',
    m.importance === 'high' ? 'Importance: high' : m.importance === 'low' ? 'Importance: low' : '',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`
  ].filter(Boolean)
  const parts: string[] = []
  const alt = `${boundary}-alt`
  parts.push(
    `Content-Type: multipart/alternative; boundary="${alt}"\r\n\r\n` +
      `--${alt}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(Buffer.from(m.text, 'utf8'))}\r\n` +
      (m.html ? `--${alt}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(Buffer.from(m.html, 'utf8'))}\r\n` : '') +
      `--${alt}--`
  )
  for (const a of m.attachments) {
    const name = a.filename.replace(/["\\\r\n]/g, '_')
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(a.contentType) ? a.contentType : 'application/octet-stream'
    parts.push(
      `Content-Type: ${type}; name="${word(name)}"\r\n` +
        `Content-Disposition: ${a.inline ? 'inline' : 'attachment'}; filename="${word(name)}"\r\n` +
        (a.contentId ? `Content-ID: <${a.contentId.replace(/[<>\r\n]/g, '')}>\r\n` : '') +
        `Content-Transfer-Encoding: base64\r\n\r\n${b64(a.content)}`
    )
  }
  return Buffer.from(`${head.join('\r\n')}\r\n\r\n${parts.map((p) => `--${boundary}\r\n${p}\r\n`).join('')}--${boundary}--\r\n`, 'utf8')
}

export const msgToMime = (m: MsgInput): Buffer => msgMimeSync(m)
