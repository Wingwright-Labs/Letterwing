import { parseListUnsubscribe } from '@shared/unsubscribe'
import { checkSecurity } from '../plaintext'
import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageStructureObject, type SearchObject } from 'imapflow'
import type { SearchQuery } from '@shared/search'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import nodemailer from 'nodemailer'
import type { Account, Address, FolderRole, Invite } from '@shared/types'
import { parseInvite } from '../ical'
import { unfold } from '../security'
import type { AttachmentData, CompiledMessage, FolderSync, MailConnector, RemoteSummary } from './types'

type Auth = { pass: string } | { accessToken: string }

/** Inline images up to this size are embedded into the cached body; bigger ones are left as attachments */
const MAX_INLINE = 5 * 1024 * 1024
/** Flags are re-read for this many of the newest known messages on every sync */
const FLAG_WINDOW = 500

/**
 * Any IMAP server: Gmail (OAuth), Microsoft 365 IMAP, Fastmail,
 * iCloud, cPanel/Dovecot hosting, etc. Sends over SMTP with the same login.
 *
 * Folder state is "UIDVALIDITY:highestUID:lowestUID:done", i.e. the UID range
 * we've fetched and whether everything older has been fetched too.
 */
export class ImapConnector implements MailConnector {
  private client: ImapFlow | null = null
  private connecting: Promise<ImapFlow> | null = null

  constructor(
    private account: Account,
    private auth: () => Promise<Auth>
  ) {}

  private async makeClient(extra: { autoIdleDelay?: number } = {}): Promise<ImapFlow> {
    const s = this.account.imap
    if (!s) throw new Error('No IMAP server configured')
    checkSecurity(s, 'Incoming (IMAP)')
    const client = new ImapFlow({
      host: s.host,
      port: s.port,
      secure: s.security === 'tls',
      doSTARTTLS: s.security === 'starttls' ? true : undefined,
      auth: { user: this.account.username || this.account.email, ...(await this.auth()) },
      logger: false,
      emitLogs: false,
      ...extra
    })
    // A dropped connection is not fatal: the next call reconnects.
    client.on('error', () => {})
    try {
      await client.connect()
    } catch (e) {
      throw readableImapError(e, this.account)
    }
    return client
  }

  private async conn(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client
    // Several callers at once share one connection attempt
    this.connecting ??= this.makeClient().then(
      (c) => {
        this.client = c
        this.connecting = null
        return c
      },
      (e) => {
        this.connecting = null
        throw e
      }
    )
    return this.connecting
  }

  async verify(): Promise<void> {
    await this.conn()
  }

  async listFolders() {
    const c = await this.conn()
    const boxes = await c.list({ statusQuery: { messages: true, unseen: true } })
    const usable = boxes.filter((b) => !b.flags.has('\\Noselect') && !b.flags.has('\\NonExistent'))
    // Gmail has no \Archive folder; archiving there means "All Mail"
    const hasArchive = usable.some((b) => b.specialUse === '\\Archive')
    return usable.map((b) => ({
      id: b.path,
      name: b.name,
      parentId: b.parentPath || null,
      role: roleOf(b, hasArchive),
      unread: b.status?.unseen ?? 0,
      total: b.status?.messages ?? 0
    }))
  }

  async syncFolder(folderId: string, state: string | null, limit: number): Promise<FolderSync> {
    const c = await this.conn()
    const lock = await c.getMailboxLock(folderId, { readOnly: true })
    try {
      const box = c.mailbox
      if (!box) throw new Error(`Could not open ${folderId}`)
      const validity = String(box.uidValidity)
      const prev = parseState(state)

      if (!prev || prev.validity !== validity) {
        // First sync (or the server renumbered the folder): the newest `limit` messages, by sequence number
        const upserts: RemoteSummary[] = []
        if (box.exists > 0) for await (const m of c.fetch(`${Math.max(1, box.exists - limit + 1)}:*`, SUMMARY)) upserts.push(summarise(m))
        const uids = upserts.map((u) => Number(u.remoteId))
        const high = uids.length ? Math.max(...uids) : 0
        const low = uids.length ? Math.min(...uids) : 1
        return { upserts, flagUpdates: [], deletes: [], reset: true, state: formatState(validity, high, low, box.exists <= limit) }
      }

      // New mail: anything above the highest UID we have. "n:*" always returns the last message, so filter.
      const upserts: RemoteSummary[] = []
      let high = prev.high
      for await (const m of c.fetch(`${prev.high + 1}:*`, SUMMARY, { uid: true })) {
        if (m.uid <= prev.high) continue
        upserts.push(summarise(m))
        high = Math.max(high, m.uid)
      }

      // Deletions: which of our UID range still exists. Flags: re-read for the newest known messages.
      // (CONDSTORE/QRESYNC would make this incremental; worth adding when someone has a huge folder.)
      const existing = prev.high >= prev.low ? (await c.search({ uid: `${prev.low}:${prev.high}` }, { uid: true })) || [] : []
      const flagUpdates: FolderSync['flagUpdates'] = []
      const recent = existing.slice(-FLAG_WINDOW)
      if (recent.length) {
        for await (const m of c.fetch(recent.join(','), { uid: true, flags: true }, { uid: true }))
          flagUpdates.push({ remoteId: String(m.uid), unread: !m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged'), ...(answeredOf(m.flags) ? { answered: answeredOf(m.flags) } : {}) })
      }
      return {
        upserts,
        flagUpdates,
        deletes: [],
        existing: [...existing.map(String), ...upserts.map((u) => u.remoteId)],
        reset: false,
        state: formatState(validity, high, prev.low, prev.done)
      }
    } finally {
      lock.release()
    }
  }

  async markAnswered(folderId: string, remoteId: string, kind: 'reply' | 'forward') {
    const c = await this.conn()
    const lock = await c.getMailboxLock(folderId)
    try {
      await c.messageFlagsAdd(remoteId, [kind === 'reply' ? '\\Answered' : '$Forwarded'], { uid: true })
    } finally {
      lock.release()
    }
  }

  async search(q: SearchQuery, folderIds: string[] | null, limit: number) {
    const c = await this.conn()
    const gmail = c.capabilities.has('X-GM-EXT-1')
    let folders = folderIds
    if (!folders) {
      const all = await this.listFolders()
      // Gmail keeps every message in All Mail; elsewhere look in every folder except Junk and Deleted
      const allMail = gmail ? all.find((f) => /all mail/i.test(f.id) || f.role === 'archive') : undefined
      folders = (allMail ? [allMail] : all.filter((f) => f.role !== 'junk' && f.role !== 'trash')).map((f) => f.id).slice(0, 30)
    }
    const criteria = gmail ? { gmraw: gmailSearch(q) } : imapSearch(q)
    const found: { folderId: string; message: RemoteSummary }[] = []
    for (const folderId of folders) {
      const lock = await c.getMailboxLock(folderId, { readOnly: true }).catch(() => null)
      if (!lock) continue
      try {
        const uids = ((await c.search(criteria, { uid: true })) || []).slice(-limit)
        if (uids.length) for await (const m of c.fetch(uids.join(','), SUMMARY, { uid: true })) found.push({ folderId, message: summarise(m) })
      } finally {
        lock.release()
      }
    }
    // IMAP can't search for attachments: check what came back
    return found.filter(({ message }) => !q.attachment || message.hasAttachments).sort((a, b) => b.message.date - a.message.date).slice(0, limit)
  }

  trimState(state: string, oldest: { remoteId: string; date: number } | null): string {
    const prev = parseState(state)
    if (!prev) return state
    // Nothing kept: start "older" from the top again; otherwise from the oldest kept message's UID
    const low = oldest ? Number(oldest.remoteId) || prev.low : prev.high + 1
    return formatState(prev.validity, prev.high, Math.max(prev.low, low), false)
  }

  async fetchOlder(folderId: string, state: string, limit: number) {
    const prev = parseState(state)
    if (!prev || prev.done || prev.low <= 1) return { upserts: [], state, done: true }
    const c = await this.conn()
    const lock = await c.getMailboxLock(folderId, { readOnly: true })
    try {
      const older = (await c.search({ uid: `1:${prev.low - 1}` }, { uid: true })) || []
      const batch = older.slice(-limit)
      const upserts: RemoteSummary[] = []
      if (batch.length) for await (const m of c.fetch(batch.join(','), SUMMARY, { uid: true })) upserts.push(summarise(m))
      const done = older.length <= limit
      const low = batch.length ? Math.min(...batch) : prev.low
      return { upserts, state: formatState(prev.validity, prev.high, low, done), done }
    } finally {
      lock.release()
    }
  }

  private async parsed(folderId: string, remoteId: string): Promise<ParsedMail> {
    const c = await this.conn()
    const lock = await c.getMailboxLock(folderId, { readOnly: true })
    try {
      const msg = await c.fetchOne(remoteId, { source: true }, { uid: true })
      if (!msg || !msg.source) throw new Error('Message no longer exists on the server')
      // keepCidLinks: fetchBody embeds inline images itself, so it can cap their size and mark them inline
      return await simpleParser(msg.source, { keepCidLinks: true })
    } finally {
      lock.release()
    }
  }

  async fetchBody(folderId: string, remoteId: string) {
    const p = await this.parsed(folderId, remoteId)
    let html = typeof p.html === 'string' ? p.html : null
    const embedded = new Set<number>()
    // Inline images (cid:) become data: URIs so the sandboxed viewer can show them
    if (html)
      p.attachments.forEach((a, i) => {
        if (!a.cid || a.size > MAX_INLINE) return
        const re = new RegExp(`cid:${a.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi')
        if (!re.test(html!)) return
        html = html!.replace(re, `data:${a.contentType};base64,${a.content.toString('base64')}`)
        embedded.add(i)
      })
    // Meeting invitations, updates and cancellations carry a text/calendar part
    let invite: Invite | undefined
    const calIndex = p.attachments.findIndex((a) => a.contentType === 'text/calendar' || /\.ics$/i.test(a.filename ?? ''))
    if (calIndex >= 0) {
      try {
        invite = parseInvite(p.attachments[calIndex].content.toString('utf8'), this.account.email) ?? undefined
        if (invite) embedded.add(calIndex) // shown as the invite card, not as a file
      } catch {
        // Not a calendar we can read: leave it as a plain attachment
      }
    }
    return {
      ...(invite ? { invite } : {}),
      html,
      text: p.text ?? null,
      cc: flatten(p.cc),
      attachments: p.attachments.map((a, i) => ({
        id: String(i),
        filename: a.filename ?? `attachment-${i + 1}`,
        contentType: a.contentType,
        size: a.size,
        inline: embedded.has(i)
      })),
      hasRemoteContent: !!html && /\b(src|background)\s*=\s*["']?https?:/i.test(html),
      messageId: p.messageId ?? '',
      references: typeof p.references === 'string' ? [p.references] : (p.references ?? []),
      replyTo: flatten(p.replyTo),
      authResults: p.headerLines.filter((h) => h.key === 'authentication-results').map((h) => unfold(h.line.slice(h.line.indexOf(':') + 1))),
      unsubscribe: parseListUnsubscribe(header(p.headerLines, 'list-unsubscribe'), header(p.headerLines, 'list-unsubscribe-post'))
    }
  }

  async fetchAttachment(folderId: string, remoteId: string, attachmentId: string): Promise<AttachmentData> {
    const p = await this.parsed(folderId, remoteId)
    const a = p.attachments[Number(attachmentId)]
    if (!a) throw new Error('Attachment not found')
    return { filename: a.filename ?? `attachment-${Number(attachmentId) + 1}`, contentType: a.contentType, content: a.content }
  }

  private async inFolder<T>(folderId: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = await this.conn()
    const lock = await c.getMailboxLock(folderId)
    try {
      return await fn(c)
    } finally {
      lock.release()
    }
  }

  async setFlags(folderId: string, remoteIds: string[], flags: { read?: boolean; flagged?: boolean }): Promise<void> {
    await this.inFolder(folderId, async (c) => {
      const range = remoteIds.join(',')
      const set = (on: boolean, flag: string) => (on ? c.messageFlagsAdd(range, [flag], { uid: true }) : c.messageFlagsRemove(range, [flag], { uid: true }))
      if (flags.read !== undefined) await set(flags.read, '\\Seen')
      if (flags.flagged !== undefined) await set(flags.flagged, '\\Flagged')
    })
  }

  async move(folderId: string, remoteIds: string[], toFolderId: string): Promise<void> {
    await this.inFolder(folderId, async (c) => {
      if (!(await c.messageMove(remoteIds.join(','), toFolderId, { uid: true }))) throw new Error(`Couldn't move to ${toFolderId}`)
    })
  }

  async remove(folderId: string, remoteIds: string[]): Promise<void> {
    await this.inFolder(folderId, async (c) => {
      await c.messageDelete(remoteIds.join(','), { uid: true })
    })
  }

  async markFolderRead(folderId: string): Promise<void> {
    await this.inFolder(folderId, async (c) => {
      if (c.mailbox && c.mailbox.exists > 0) await c.messageFlagsAdd('1:*', ['\\Seen'])
    })
  }

  async emptyFolder(folderId: string): Promise<void> {
    await this.inFolder(folderId, async (c) => {
      if (c.mailbox && c.mailbox.exists > 0) await c.messageDelete('1:*')
    })
  }

  /** The server's hierarchy separator ("/" or "."), from the folder itself or any folder */
  private async delimiter(c: ImapFlow, near: string | null): Promise<{ delimiter: string; box?: ListResponse }> {
    const boxes = await c.list()
    const box = near ? boxes.find((b) => b.path === near) : undefined
    return { delimiter: box?.delimiter ?? boxes.find((b) => b.delimiter)?.delimiter ?? '/', box }
  }

  private static checkName(name: string, delimiter: string): string {
    const n = name.trim()
    if (!n) throw new Error('Give the folder a name.')
    if (n.includes(delimiter)) throw new Error(`Folder names can't contain "${delimiter}" on this server.`)
    return n
  }

  async createFolder(parentId: string | null, name: string): Promise<void> {
    const c = await this.conn()
    const { delimiter } = await this.delimiter(c, parentId)
    const n = ImapConnector.checkName(name, delimiter)
    await c.mailboxCreate(parentId ? parentId + delimiter + n : n)
  }

  async renameFolder(folderId: string, name: string): Promise<void> {
    const c = await this.conn()
    const { delimiter, box } = await this.delimiter(c, folderId)
    if (!box) throw new Error('That folder no longer exists on the server.')
    const n = ImapConnector.checkName(name, delimiter)
    await c.mailboxRename(folderId, box.parentPath ? box.parentPath + delimiter + n : n)
  }

  async deleteFolder(folderId: string): Promise<void> {
    const c = await this.conn()
    await c.mailboxDelete(folderId)
  }

  async send(message: CompiledMessage, sentFolderId: string | null): Promise<void> {
    const s = this.account.smtp
    if (!s) throw new Error('No SMTP server configured for this account')
    checkSecurity(s, 'Outgoing (SMTP)')
    const auth = await this.auth()
    const user = this.account.username || this.account.email
    const transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.security === 'tls',
      requireTLS: s.security === 'starttls',
      auth: 'accessToken' in auth ? { type: 'OAuth2', user, accessToken: auth.accessToken } : { user, pass: auth.pass }
    })
    const raw = await message.mime()
    try {
      // A delivery report is asked of the servers along the way (DSN); servers that don't offer it just deliver
      const dsn = message.options.deliveryReceipt ? { dsn: { return: 'headers' as const, notify: ['success', 'failure', 'delay'], recipient: message.envelope.from } } : {}
      await transport.sendMail({ envelope: message.envelope, raw, ...dsn })
    } finally {
      transport.close()
    }
    // Gmail and Microsoft file a copy in Sent themselves; everyone else needs us to
    const autoSaves = this.account.kind === 'google' || /(^|\.)(gmail|googlemail|office365|outlook)\.com$/i.test(s.host)
    if (!autoSaves && sentFolderId) {
      const c = await this.conn()
      await c.append(sentFolderId, raw, ['\\Seen']).catch(() => {
        // The message went out; failing to file a copy shouldn't look like a failed send.
      })
    }
  }

  async saveDraft(message: CompiledMessage, draftsFolderId: string | null, replaces: { folderId: string; remoteId: string } | null) {
    if (!draftsFolderId) throw new Error('This account has no Drafts folder')
    const c = await this.conn()
    const res = await c.append(draftsFolderId, await message.mime(), ['\\Draft', '\\Seen'])
    if (replaces) await this.remove(replaces.folderId, [replaces.remoteId]).catch(() => {})
    return res && res.uid ? { folderId: draftsFolderId, remoteId: String(res.uid) } : null
  }

  /** A second connection that sits in IDLE on the inbox, so new mail shows up within seconds */
  watch(inboxId: string, onChange: () => void): () => void {
    let stopped = false
    let client: ImapFlow | null = null
    let delay = 5_000
    const retry = () => {
      if (!stopped) setTimeout(start, delay)
    }
    const start = async (): Promise<void> => {
      if (stopped) return
      try {
        // This connection only waits for news, so go into IDLE almost at once (imapflow's default waits 15 s)
        client = await this.makeClient({ autoIdleDelay: 1000 })
        client.on('exists', onChange)
        client.on('flags', onChange)
        client.on('expunge', onChange)
        client.on('close', retry)
        await client.mailboxOpen(inboxId, { readOnly: true })
        delay = 5_000
        // imapflow enters IDLE by itself once the connection is quiet
      } catch {
        // Offline or auth trouble: back off up to 5 minutes; the normal sync reports the actual error
        delay = Math.min(delay * 2, 300_000)
        retry()
      }
    }
    void start()
    return () => {
      stopped = true
      void client?.logout().catch(() => {})
    }
  }

  async close(): Promise<void> {
    await this.client?.logout().catch(() => {})
    this.client = null
  }
}

/** \\Answered is standard; $Forwarded is the keyword most mail apps set (Thunderbird, Apple Mail, Dovecot setups) */
export function answeredOf(flags: Set<string> | undefined): 'reply' | 'forward' | 'both' | undefined {
  const replied = !!flags?.has('\\Answered')
  const forwarded = !!flags && [...flags].some((f) => f.toLowerCase() === '$forwarded')
  return replied && forwarded ? 'both' : replied ? 'reply' : forwarded ? 'forward' : undefined
}

/** Standard IMAP search. Each condition holds (several of the same kind are chained with NOT NOT, which IMAP reads as AND). */
export function imapSearch(q: SearchQuery): SearchObject {
  const parts: SearchObject[] = [
    ...q.words.map((w) => ({ text: w })),
    ...q.from.map((f) => ({ from: f })),
    ...q.to.map((t) => ({ or: [{ to: t }, { cc: t }] })),
    ...q.subject.map((s) => ({ subject: s }))
  ]
  if (q.unread !== undefined) parts.push({ seen: !q.unread })
  if (q.flagged) parts.push({ flagged: true })
  if (q.after !== undefined) parts.push({ since: new Date(q.after) })
  if (q.before !== undefined) parts.push({ before: new Date(q.before) })
  if (!parts.length) return { all: true }
  return parts.reduceRight<SearchObject | null>((rest, p) => (rest ? { ...p, not: { not: rest } } : p), null)!
}

/** Gmail's own search words, which its IMAP server understands */
export function gmailSearch(q: SearchQuery): string {
  const quote = (s: string) => (/\s/.test(s) ? `"${s.replace(/"/g, '')}"` : s)
  const day = (ms: number) => {
    const d = new Date(ms)
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
  }
  return [
    ...q.words.map(quote),
    ...q.from.map((f) => `from:${quote(f)}`),
    ...q.to.map((t) => `to:${quote(t)}`),
    ...q.subject.map((s) => `subject:${quote(s)}`),
    q.attachment ? 'has:attachment' : '',
    q.unread === true ? 'is:unread' : q.unread === false ? 'is:read' : '',
    q.flagged ? 'is:starred' : '',
    q.after !== undefined ? `after:${day(q.after)}` : '',
    q.before !== undefined ? `before:${day(q.before)}` : ''
  ]
    .filter(Boolean)
    .join(' ')
}

const SUMMARY = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, threadId: true, headers: ['references'] }

function summarise(m: FetchMessageObject): RemoteSummary {
  const e = m.envelope
  const messageId = e?.messageId || `<uid-${m.uid}@letterwing.local>`
  const refs = m.headers ? (m.headers.toString().match(/<[^>]+>/g) ?? []) : []
  return {
    remoteId: String(m.uid),
    subject: e?.subject || '(no subject)',
    from: e?.from?.[0] ? addr(e.from[0]) : null,
    to: (e?.to ?? []).map(addr),
    date: new Date(e?.date ?? m.internalDate ?? Date.now()).getTime(),
    preview: '',
    unread: !m.flags?.has('\\Seen'),
    flagged: !!m.flags?.has('\\Flagged'),
    ...(answeredOf(m.flags) ? { answered: answeredOf(m.flags) } : {}),
    hasAttachments: m.bodyStructure ? hasAttachment(m.bodyStructure) : false,
    messageId,
    // Gmail gives a real thread ID; elsewhere the first message in the References chain identifies the conversation
    threadId: m.threadId ? `gm:${m.threadId}` : (refs[0] ?? e?.inReplyTo ?? messageId)
  }
}

function parseState(state: string | null): { validity: string; high: number; low: number; done: boolean } | null {
  if (!state) return null
  const [validity, high, low, done] = state.split(':')
  if (!validity || high === undefined) return null
  return { validity, high: Number(high) || 0, low: Number(low) || 1, done: done === '1' }
}

const formatState = (validity: string, high: number, low: number, done: boolean): string => `${validity}:${high}:${low}:${done ? 1 : 0}`

function roleOf(b: ListResponse, hasArchive: boolean): FolderRole {
  const use = b.specialUse
  if (b.path.toUpperCase() === 'INBOX' || use === '\\Inbox') return 'inbox'
  const map: Record<string, FolderRole> = { '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'junk', '\\Archive': 'archive' }
  if (use === '\\All' && !hasArchive) return 'archive'
  return (use && map[use]) || 'other'
}

function addr(a: { name?: string; address?: string }): Address {
  return { name: a.name ?? '', address: a.address ?? '' }
}

function flatten(a: AddressObject | AddressObject[] | undefined): Address[] {
  if (!a) return []
  return (Array.isArray(a) ? a : [a]).flatMap((o) => o.value.map((v) => ({ name: v.name, address: v.address ?? '' })))
}

function hasAttachment(s: MessageStructureObject): boolean {
  if (s.disposition === 'attachment') return true
  return (s.childNodes ?? []).some(hasAttachment)
}

/**
 * imapflow's errors often say only "Command failed"; the server's own words (and whether it was the login that
 * failed) are in other fields. Gmail's are clear enough to show, e.g. "Invalid credentials (Failure)".
 */
export function readableImapError(e: unknown, account: Pick<Account, 'auth' | 'kind'>): Error {
  const err = e as Error & { responseText?: string; authenticationFailed?: boolean; serverResponseCode?: string }
  const said = err.responseText?.replace(/^\[[A-Z-]+\]\s*/, '').trim()
  if (err.authenticationFailed || err.serverResponseCode === 'AUTHENTICATIONFAILED') {
    const why = said ? ` (the server said: ${said})` : ''
    return new Error(
      account.auth === 'oauth'
        ? `The mail server refused the sign-in${why}. Click Sign in again, choose this address, and allow every permission on the sign-in page.`
        : `The mail server refused the user name or password${why}. Gmail and some others need an app password here, not your normal one.`
    )
  }
  return said && err.message === 'Command failed' ? new Error(`The mail server said: ${said}`) : err
}

/** One header's value from mailparser's raw header lines */
function header(lines: readonly { key: string; line: string }[], key: string): string | undefined {
  const h = lines.find((x) => x.key === key)
  return h ? unfold(h.line.slice(h.line.indexOf(':') + 1)).trim() : undefined
}
