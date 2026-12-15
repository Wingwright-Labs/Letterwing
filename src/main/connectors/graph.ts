import type { RuleCandidate } from '@shared/ruleMatch'
import { parseListUnsubscribe } from '@shared/unsubscribe'
import type { SearchQuery } from '@shared/search'
import type { Account, Address, FolderRole, Invite, SmimeInfo } from '@shared/types'
import { simpleParser, type ParsedMail } from 'mailparser'
import { bodyFromParsed } from './mimeBody'
import { openRaw } from '../smime'
import { poll } from '../pace'
import { unfold } from '../security'
import type { AttachmentData, CompiledMessage, FolderSync, MailConnector, RemoteSummary } from './types'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const GRAPH_ORIGIN = 'https://graph.microsoft.com'
/** Graph rejects request bodies over 4 MB; MIME is base64'd on top, so stay well under */
const MAX_INLINE_MIME = 2.8 * 1024 * 1024
/** Attachments up to 3 MB can be posted directly; bigger ones need an upload session */
const MAX_SIMPLE_ATTACHMENT = 3 * 1024 * 1024
const CHUNK = 3_932_160 // multiple of 320 KiB, as upload sessions require

const SELECT = 'subject,from,toRecipients,receivedDateTime,bodyPreview,isRead,flag,hasAttachments,internetMessageId,conversationId,categories'
/**
 * Outlook's hidden "last action" on a message (PidTagLastVerbExecuted): 102 reply, 103 reply all, 104 forward.
 * It's what draws Outlook's replied / forwarded arrows; Graph only gives it when asked for by name.
 */
const VERB_ID = 'Integer 0x1081'
const VERB = `$expand=singleValueExtendedProperties($filter=id eq '${VERB_ID}')`

type GMessage = {
  id: string
  subject?: string
  from?: { emailAddress: { name: string; address: string } }
  toRecipients?: { emailAddress: { name: string; address: string } }[]
  receivedDateTime?: string
  bodyPreview?: string
  isRead?: boolean
  flag?: { flagStatus: string }
  hasAttachments?: boolean
  internetMessageId?: string
  conversationId?: string
  parentFolderId?: string
  singleValueExtendedProperties?: { id: string; value: string }[]
  categories?: string[]
  '@removed'?: unknown
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * Microsoft's search language (KQL) for the words and people in a query, or null when there are none (then a filter
 * does the job: Microsoft's $search can't be combined with $filter, and needs at least one search term).
 */
export function graphSearch(q: SearchQuery): string | null {
  const quote = (s: string) => `"${s.replace(/["\\]/g, ' ').trim()}"`
  const text = [...q.words.map(quote), ...q.from.map((f) => `from:${quote(f)}`), ...q.to.map((t) => `to:${quote(t)}`), ...q.subject.map((s) => `subject:${quote(s)}`)]
  if (!text.length) return null
  if (q.attachment) text.push('hasattachments:true')
  if (q.after !== undefined) text.push(`received>=${day(q.after)}`)
  if (q.before !== undefined) text.push(`received<${day(q.before)}`)
  return text.join(' AND ')
}

/** The same query as an OData filter, for queries with no words or people */
export function graphFilter(q: SearchQuery): string {
  const parts: string[] = []
  if (q.attachment) parts.push('hasAttachments eq true')
  if (q.unread !== undefined) parts.push(`isRead eq ${!q.unread}`)
  if (q.flagged) parts.push("flag/flagStatus eq 'flagged'")
  if (q.after !== undefined) parts.push(`receivedDateTime ge ${new Date(q.after).toISOString()}`)
  if (q.before !== undefined) parts.push(`receivedDateTime lt ${new Date(q.before).toISOString()}`)
  return parts.join(' and ')
}

/** Folder state: the delta link (or the next page of an unfinished delta), and how far back we've fetched */
interface GState {
  delta: string
  oldest: number
  done: boolean
}

/**
 * Microsoft 365 / Exchange Online / personal Microsoft accounts via Microsoft Graph. The first
 * sync takes the newest messages; after that a delta query, limited to that
 * window and newer, brings down only changes. Older mail is paged in on demand.
 */
export class GraphConnector implements MailConnector {
  constructor(
    private account: Account,
    private token: () => Promise<string>
  ) {}

  /** Whose mail: your own, or a shared or delegated mailbox opened with your sign-in */
  private get me(): string {
    return this.account.sharedVia ? `/users/${encodeURIComponent(this.account.email)}` : '/me'
  }

  /**
   * Where mail is sent from. A shared mailbox sends as itself (its own Sent Items keep the copy), or, with
   * "on behalf of", from your mailbox with the shared address as From: Exchange adds "on behalf of" and the
   * copy is in your Sent Items. Which one works depends on the permission the mailbox's admin gave you.
   */
  private get out(): string {
    return this.account.sharedVia && this.account.sendAs === 'behalf' ? '/me' : this.me
  }

  /**
   * `safe`: the request may be sent twice (a POST that only reads, like a $batch of GETs). Other POSTs
   * (send, move, reply) aren't repeated after a network drop: the first may have reached the server.
   */
  async request(url: string, init: RequestInit = {}, opts: { safe?: boolean } = {}): Promise<Response> {
    const repeatable = opts.safe || (init.method ?? 'GET').toUpperCase() !== 'POST'
    const target = url.startsWith('http') ? url : GRAPH + url
    // Paging and delta links come from the server's answers: the sign-in token only ever goes to Microsoft Graph
    if (new URL(target).origin !== GRAPH_ORIGIN) throw new Error(`Refusing to send the Microsoft 365 sign-in to ${new URL(target).host}`)
    for (let attempt = 0, drops = 0; ; attempt++) {
      const token = await this.token()
      let res: Response
      try {
        res = await fetch(target, {
          ...init,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers }
        })
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e
        // The connection dropped (mobile data, Wi-Fi hand-over): try again a couple of times before saying so
        if (repeatable && ++drops < 3) {
          await new Promise((r) => setTimeout(r, 1000 * drops))
          attempt--
          continue
        }
        throw networkError(e)
      }
      // Graph throttles with 429/503 and says how long to wait
      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        await new Promise((r) => setTimeout(r, Number(res.headers.get('Retry-After') ?? 2) * 1000))
        continue
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } }
        throw new GraphError(res.status, body.error?.code ?? '', `Microsoft Graph: ${body.error?.message ?? res.statusText} (${res.status})`)
      }
      return res
    }
  }

  async call<T>(url: string, init: RequestInit = {}, opts: { safe?: boolean } = {}): Promise<T> {
    const res = await this.request(url, init, opts)
    return res.status === 204 || res.status === 202 ? (undefined as T) : ((await res.json()) as T)
  }

  async verify(): Promise<void> {
    // A shared mailbox: that its Inbox can be opened with this sign-in
    await this.call(this.account.sharedVia ? `${this.me}/mailFolders/inbox?$select=id` : '/me?$select=mail')
  }

  async listFolders() {
    type F = { id: string; displayName: string; unreadItemCount: number; totalItemCount: number; childFolderCount: number }
    const out: { id: string; name: string; parentId: string | null; role: FolderRole; unread: number; total: number }[] = []
    // Well-known folders, so we can tag roles (Graph doesn't put the role on the folder itself)
    const roles = new Map<string, FolderRole>()
    const known = [['inbox', 'inbox'], ['sentitems', 'sent'], ['drafts', 'drafts'], ['deleteditems', 'trash'], ['junkemail', 'junk'], ['archive', 'archive']] as const
    // One at a time: Graph allows only a few requests per mailbox at once, and six together (on top of a
    // sync) made most of them fail, so Inbox/Sent/... came back as plain folders. A failed lookup leaves the
    // folder untagged here; saveFolders keeps the role it already had.
    for (const [wk, role] of known) {
      const f = await this.call<{ id: string }>(`${this.me}/mailFolders/${wk}?$select=id`).catch(() => null)
      if (f) roles.set(f.id, role)
    }
    const walk = async (url: string, parentId: string | null): Promise<void> => {
      let next: string | undefined = url
      while (next) {
        const page: { value: F[]; '@odata.nextLink'?: string } = await this.call(next)
        for (const f of page.value) {
          out.push({ id: f.id, name: f.displayName, parentId, role: roles.get(f.id) ?? 'other', unread: f.unreadItemCount, total: f.totalItemCount })
          if (f.childFolderCount > 0) await walk(`${this.me}/mailFolders/${f.id}/childFolders?$top=100`, f.id)
        }
        next = page['@odata.nextLink']
      }
    }
    await walk(`${this.me}/mailFolders?$top=100`, null)
    return out
  }

  async syncFolder(folderId: string, state: string | null, limit: number): Promise<FolderSync> {
    const prev = parseState(state)
    if (!prev) {
      // First sync: newest `limit` messages, then open a delta over that window to track changes from here on
      const page = await this.call<{ value: GMessage[]; '@odata.nextLink'?: string }>(
        `${this.me}/mailFolders/${folderId}/messages?$select=${SELECT}&${VERB}&$orderby=receivedDateTime desc&$top=${limit}`
      )
      const upserts = page.value.map(summarise)
      const oldest = upserts.length ? Math.min(...upserts.map((u) => u.date)) : Date.now()
      const delta = await this.finishDelta(this.deltaStart(folderId, oldest), [], [], false)
      return { upserts, flagUpdates: [], deletes: [], reset: true, state: JSON.stringify({ delta: delta.link, oldest, done: !page['@odata.nextLink'] }) }
    }
    const upserts: RemoteSummary[] = []
    const deletes: string[] = []
    try {
      const { link } = await this.finishDelta(prev.delta, upserts, deletes)
      return { upserts, flagUpdates: [], deletes, reset: false, state: JSON.stringify({ ...prev, delta: link }) }
    } catch (e) {
      // An expired delta token means start over
      if (e instanceof GraphError && (e.status === 410 || /SyncState|resync/i.test(e.code))) return this.syncFolder(folderId, null, limit)
      throw e
    }
  }

  /** Outlook's follow-up flag with a due date (it shows "Follow up. Due …"), or cleared with null */
  async setFollowUp(remoteId: string, due: number | null): Promise<void> {
    const utc = (ms: number) => ({ dateTime: new Date(ms).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })
    const flag = due ? { flagStatus: 'flagged', startDateTime: utc(Math.min(Date.now(), due)), dueDateTime: utc(due) } : { flagStatus: 'notFlagged' }
    await this.call(`${this.me}/messages/${remoteId}`, { method: 'PATCH', body: JSON.stringify({ flag }) })
  }

  /** Outlook categories on a message (replaces the list) */
  async setCategories(remoteId: string, categories: string[]): Promise<void> {
    await this.call(`${this.me}/messages/${remoteId}`, { method: 'PATCH', body: JSON.stringify({ categories }) })
  }

  /** Every message in the mailbox that has a category: the ones older than a sync knows about included */
  async categorised(): Promise<{ found: Map<string, string[]>; complete: boolean }> {
    const out = new Map<string, string[]>()
    let next: string | undefined = `${this.me}/messages?$filter=categories/any(c:c ne '')&$select=id,categories&$top=500`
    for (let pages = 0; next && pages < 40; pages++) {
      const page: { value: { id: string; categories: string[] }[]; '@odata.nextLink'?: string } = await this.call(next)
      for (const m of page.value) out.set(m.id, m.categories)
      next = page['@odata.nextLink']
    }
    return { found: out, complete: !next }
  }

  /** Set Outlook's "last action" so Outlook (and Letterwing on other computers) show the arrow too */
  async markAnswered(_folderId: string, remoteId: string, kind: 'reply' | 'forward') {
    await this.call(`${this.me}/messages/${remoteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        singleValueExtendedProperties: [
          { id: VERB_ID, value: kind === 'reply' ? '102' : '104' },
          // PidTagLastVerbExecutionTime, and PidTagIconIndex (261 replied, 262 forwarded) for the icon in Outlook's list
          { id: 'SystemTime 0x1082', value: new Date().toISOString() },
          { id: 'Integer 0x1080', value: kind === 'reply' ? '261' : '262' }
        ]
      })
    })
  }

  async search(q: SearchQuery, folderIds: string[] | null, limit: number) {
    const kql = graphSearch(q)
    const where = folderIds?.length === 1 ? `${this.me}/mailFolders/${encodeURIComponent(folderIds[0])}/messages` : `${this.me}/messages`
    const select = `$select=${SELECT},parentFolderId&${VERB}&$top=${Math.min(limit, 250)}`
    let url: string
    if (kql) url = `${where}?$search=${encodeURIComponent(`"${kql.replace(/"/g, '\\"')}"`)}&${select}`
    else {
      const filter = graphFilter(q)
      if (!filter) return []
      url = `${where}?$filter=${encodeURIComponent(filter)}&$orderby=receivedDateTime desc&${select}`
    }
    const page = await this.call<{ value: GMessage[] }>(url)
    const inFolders = folderIds ? new Set(folderIds) : null
    return page.value
      .filter((m) => m.parentFolderId && (!inFolders || inFolders.has(m.parentFolderId)))
      .map((m) => ({ folderId: m.parentFolderId!, message: summarise(m) }))
      .filter(({ message: m }) => (q.unread === undefined || m.unread === q.unread) && (!q.flagged || m.flagged))
  }

  private deltaStart(folderId: string, oldest: number): string {
    return `${this.me}/mailFolders/${folderId}/messages/delta?$select=${SELECT}&$filter=receivedDateTime+ge+${new Date(oldest).toISOString()}`
  }

  /**
   * Follow a delta chain to its delta link, collecting changes. Graph sometimes reports a message with only
   * the properties that changed (a new message may arrive as just its read state; reading it on a phone
   * sends just isRead). Those are fetched in full, so a partial entry never blanks out a subject or sender.
   */
  private async finishDelta(url: string, upserts: RemoteSummary[], deletes: string[], withVerbs = true): Promise<{ link: string }> {
    let next: string | undefined = url
    const partial: string[] = []
    let link: string | undefined
    while (next) {
      const page: { value: GMessage[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string } = await this.call(next, {
        headers: { Prefer: 'odata.maxpagesize=100' }
      })
      for (const m of page.value) {
        if (m['@removed']) deletes.push(m.id)
        // Delta can't include the replied / forwarded property, so changed messages are read again with it
        else if (isComplete(m) && !withVerbs) upserts.push(summarise(m))
        else partial.push(m.id)
      }
      link = page['@odata.deltaLink']
      if (link) break
      next = page['@odata.nextLink']
    }
    if (!link) throw new Error('Microsoft Graph ended a delta query without a delta link')
    const known = new Set(upserts.map((u) => u.remoteId))
    const { found, gone } = await this.fetchSummaries([...new Set(partial)].filter((id) => !known.has(id)))
    upserts.push(...found)
    deletes.push(...gone)
    return { link }
  }

  /** Full summaries for these message IDs, 20 per $batch. Messages deleted in the meantime come back in `gone`. */
  private async fetchSummaries(ids: string[]): Promise<{ found: RemoteSummary[]; gone: string[] }> {
    const found: RemoteSummary[] = []
    const gone: string[] = []
    for (let i = 0; i < ids.length; i += 20) {
      const chunk = ids.slice(i, i + 20)
      let pending = chunk
      for (let attempt = 0; pending.length && attempt < 4; attempt++) {
        const out = await this.call<{ responses: { id: string; status: number; body?: GMessage }[] }>('/$batch', {
          method: 'POST',
          body: JSON.stringify({ requests: pending.map((id) => ({ id, method: 'GET', url: `${this.me}/messages/${id}?$select=${SELECT}&${VERB}` })) })
        }, { safe: true }) // only GETs inside: fine to send again
        const retry: string[] = []
        for (const r of out.responses) {
          if (r.status === 200 && r.body) found.push(summarise(r.body))
          else if (r.status === 404) gone.push(r.id)
          else if (r.status === 429 || r.status >= 500) retry.push(r.id)
          else throw new GraphError(r.status, '', `Microsoft Graph: couldn't read a new message (${r.status})`)
        }
        if (retry.length) await new Promise((res) => setTimeout(res, 2000))
        pending = retry
      }
      if (pending.length) throw new GraphError(429, '', 'Microsoft Graph is busy; new mail will appear on the next check')
    }
    return { found, gone }
  }

  trimState(state: string, oldest: { remoteId: string; date: number } | null, since: number): string {
    const prev = parseState(state)
    return prev ? JSON.stringify({ ...prev, oldest: oldest?.date ?? since, done: false }) : state
  }

  async fetchOlder(folderId: string, state: string, limit: number) {
    const prev = parseState(state)
    if (!prev || prev.done) return { upserts: [], state, done: true }
    const page = await this.call<{ value: GMessage[]; '@odata.nextLink'?: string }>(
      `${this.me}/mailFolders/${folderId}/messages?$select=${SELECT}&${VERB}&$filter=receivedDateTime lt ${new Date(prev.oldest).toISOString()}&$orderby=receivedDateTime desc&$top=${limit}`
    )
    const upserts = page.value.map(summarise)
    const oldest = upserts.length ? Math.min(...upserts.map((u) => u.date)) : prev.oldest
    const done = !page['@odata.nextLink']
    return { upserts, state: JSON.stringify({ ...prev, oldest, done }), done }
  }

  async fetchBody(_folderId: string, remoteId: string) {
    type B = {
      '@odata.type'?: string
      body: { contentType: 'html' | 'text'; content: string }
      ccRecipients: { emailAddress: { name: string; address: string } }[]
      replyTo: { emailAddress: { name: string; address: string } }[]
      internetMessageId?: string
      internetMessageHeaders?: { name: string; value: string }[]
      attachments?: { id: string; name: string; contentType: string; size: number; isInline: boolean }[]
    }
    const m = await this.call<B>(
      `${this.me}/messages/${remoteId}?$select=body,ccRecipients,replyTo,internetMessageId,internetMessageHeaders&$expand=attachments($select=id,name,contentType,size,isInline)`
    )
    // Signed or encrypted (S/MIME): Graph can't show those properly, so read the message as sent
    if ((m.attachments ?? []).some((a) => /pkcs7|^multipart\/signed/i.test(a.contentType ?? '') || /^smime\.p7[ms]$/i.test(a.name))) {
      const { p, smime } = await this.rawParsed(remoteId)
      if (smime) {
        const b = bodyFromParsed(p, this.account.email, smime)
        // Attachments come out of the message itself, not Graph's list
        return { ...b, attachments: b.attachments.map((a) => ({ ...a, id: `mime:${a.id}` })) }
      }
    }
    let html = m.body.contentType === 'html' ? m.body.content : null
    const embedded = new Set<string>()
    // Inline images (cid:) become data: URIs so the sandboxed viewer can show them
    if (html && /cid:/i.test(html)) {
      const inline = await this.call<{ value: { id: string; contentId?: string; contentType: string; contentBytes?: string }[] }>(
        `${this.me}/messages/${remoteId}/attachments?$filter=isInline eq true`
      ).catch(() => ({ value: [] }))
      for (const a of inline.value) {
        if (!a.contentId || !a.contentBytes) continue
        const re = new RegExp(`cid:${a.contentId.replace(/[<>]/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi')
        if (!re.test(html)) continue
        html = html.replace(re, `data:${a.contentType};base64,${a.contentBytes}`)
        embedded.add(a.id)
      }
    }
    const refs = m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === 'references')?.value.match(/<[^>]+>/g) ?? []
    const invite = m['@odata.type']?.includes('eventMessage') ? await this.invite(remoteId).catch(() => undefined) : undefined
    return {
      ...(invite ? { invite } : {}),
      html,
      text: m.body.contentType === 'text' ? m.body.content : null,
      cc: m.ccRecipients.map(toAddr),
      attachments: (m.attachments ?? []).map((a) => ({
        id: a.id,
        filename: a.name,
        contentType: a.contentType,
        size: a.size,
        inline: embedded.has(a.id) || (a.isInline && !!html && !/cid:/i.test(html))
      })),
      hasRemoteContent: !!html && /\b(src|background)\s*=\s*["']?https?:/i.test(html),
      messageId: m.internetMessageId ?? '',
      references: refs,
      replyTo: (m.replyTo ?? []).map(toAddr),
      authResults: (m.internetMessageHeaders ?? []).filter((h) => h.name.toLowerCase() === 'authentication-results').map((h) => unfold(h.value)),
      unsubscribe: parseListUnsubscribe(
        m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === 'list-unsubscribe')?.value,
        m.internetMessageHeaders?.find((h) => h.name.toLowerCase() === 'list-unsubscribe-post')?.value
      )
    }
  }

  /** A meeting request/cancellation and the event it put in the calendar */
  private async invite(remoteId: string): Promise<Invite | undefined> {
    type T = { dateTime: string; timeZone: string }
    type E = {
      meetingMessageType?: string
      event?: {
        id: string
        iCalUId: string
        subject?: string
        start: T
        end: T
        isAllDay: boolean
        location?: { displayName?: string }
        organizer?: { emailAddress: { name: string; address: string } }
        responseStatus?: { response: string }
        type: string
        seriesMasterId?: string
      }
    }
    const m = await this.call<E>(
      `${this.me}/messages/${remoteId}?$select=meetingMessageType&$expand=microsoft.graph.eventMessage/event($select=id,iCalUId,subject,start,end,isAllDay,location,organizer,responseStatus,type,seriesMasterId)`,
      { headers: { Prefer: 'outlook.timezone="UTC"' } }
    )
    const e = m.event
    if (!e) return undefined
    const time = (t: T) => {
      if (e.isAllDay) {
        const [y, mo, d] = t.dateTime.slice(0, 10).split('-').map(Number)
        return new Date(y, mo - 1, d).getTime()
      }
      return Date.parse(t.dateTime.endsWith('Z') ? t.dateTime : t.dateTime + 'Z')
    }
    const method: Record<string, Invite['method']> = { meetingRequest: 'REQUEST', meetingCancelled: 'CANCEL', meetingAccepted: 'REPLY', meetingTenativelyAccepted: 'REPLY', meetingDeclined: 'REPLY' }
    const status: Record<string, Invite['myStatus']> = { accepted: 'accepted', tentativelyAccepted: 'tentative', declined: 'declined', notResponded: 'needsAction', organizer: 'organizer' }
    return {
      method: method[m.meetingMessageType ?? ''] ?? 'OTHER',
      uid: e.iCalUId,
      title: e.subject || '(no title)',
      start: time(e.start),
      end: time(e.end),
      allDay: e.isAllDay,
      location: e.location?.displayName ?? '',
      organizer: e.organizer ? { name: e.organizer.emailAddress.name, address: e.organizer.emailAddress.address } : null,
      myStatus: status[e.responseStatus?.response ?? ''] ?? 'none',
      recurring: e.type !== 'singleInstance',
      // Answer the series when the invite is for one
      eventId: e.seriesMasterId ?? e.id
    }
  }

  /** The message as sent (MIME), opened if it's S/MIME */
  async fetchRaw(_folderId: string, remoteId: string): Promise<Buffer> {
    const res = await this.request(`${this.me}/messages/${remoteId}/$value`)
    return Buffer.from(await res.arrayBuffer())
  }

  private async rawParsed(remoteId: string): Promise<{ p: ParsedMail; smime?: SmimeInfo }> {
    const opened = openRaw(await this.fetchRaw('', remoteId), this.account.id)
    return { p: await simpleParser(opened.mime, { keepCidLinks: true }), ...(opened.info ? { smime: opened.info } : {}) }
  }

  async fetchAttachment(_folderId: string, remoteId: string, attachmentId: string): Promise<AttachmentData> {
    if (attachmentId.startsWith('mime:')) {
      const { p } = await this.rawParsed(remoteId)
      const a = p.attachments[Number(attachmentId.slice(5))]
      if (!a) throw new Error('Attachment not found')
      return { filename: a.filename ?? 'attachment', contentType: a.contentType, content: a.content }
    }
    const meta = await this.call<{ name: string; contentType: string }>(`${this.me}/messages/${remoteId}/attachments/${attachmentId}?$select=name,contentType`)
    const res = await this.request(`${this.me}/messages/${remoteId}/attachments/${attachmentId}/$value`)
    return { filename: meta.name, contentType: meta.contentType, content: Buffer.from(await res.arrayBuffer()) }
  }

  /**
   * Run many small requests through Graph's $batch endpoint, 20 at a time. Items that get
   * throttled are retried after the wait Graph asks for; any other failure is thrown.
   */
  private async batch(requests: { method: string; url: string; body?: unknown }[]): Promise<void> {
    type Res = { id: string; status: number; headers?: Record<string, string>; body?: { error?: { message?: string } } }
    let pending = requests.map((r, i) => ({ ...r, id: String(i) }))
    for (let attempt = 0; pending.length; attempt++) {
      const retry: typeof pending = []
      let wait = 0
      for (let i = 0; i < pending.length; i += 20) {
        const chunk = pending.slice(i, i + 20)
        const out = await this.call<{ responses: Res[] }>('/$batch', {
          method: 'POST',
          body: JSON.stringify({
            requests: chunk.map((r) => ({ id: r.id, method: r.method, url: r.url, ...(r.body ? { body: r.body, headers: { 'Content-Type': 'application/json' } } : {}) }))
          })
        })
        for (const res of out.responses) {
          if (res.status < 300 || res.status === 404) continue // 404: already gone, which is what we wanted for deletes and moves
          const req = chunk.find((r) => r.id === res.id)!
          if ((res.status === 429 || res.status === 503 || res.status === 504) && attempt < 5) {
            retry.push(req)
            wait = Math.max(wait, Number(res.headers?.['Retry-After'] ?? res.headers?.['retry-after'] ?? 2))
            continue
          }
          throw new GraphError(res.status, '', `Microsoft Graph: ${res.body?.error?.message ?? 'request failed'} (${res.status})`)
        }
      }
      if (retry.length) await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000))
      pending = retry
    }
  }

  async setFlags(_folderId: string, remoteIds: string[], flags: { read?: boolean; flagged?: boolean }): Promise<void> {
    const patch: Record<string, unknown> = {}
    if (flags.read !== undefined) patch.isRead = flags.read
    if (flags.flagged !== undefined) patch.flag = { flagStatus: flags.flagged ? 'flagged' : 'notFlagged' }
    await this.batch(remoteIds.map((id) => ({ method: 'PATCH', url: `${this.me}/messages/${id}`, body: patch })))
  }

  async move(_folderId: string, remoteIds: string[], toFolderId: string): Promise<void> {
    await this.batch(remoteIds.map((id) => ({ method: 'POST', url: `${this.me}/messages/${id}/move`, body: { destinationId: toFolderId } })))
  }

  async remove(_folderId: string, remoteIds: string[]): Promise<void> {
    await this.batch(remoteIds.map((id) => ({ method: 'DELETE', url: `${this.me}/messages/${id}` })))
  }

  /** Where reportMessage works for this mailbox: '' (v1.0) or the beta endpoint; undefined until it has worked once */
  private reportBase: string | null | undefined

  /**
   * Microsoft's own "Report junk / phishing / not junk": trains their filter for this mailbox and moves
   * the message. Tried on v1.0, then beta; if neither has it, returns false and the caller just moves.
   */
  async report(_folderId: string, remoteIds: string[], action: 'junk' | 'notJunk' | 'phish'): Promise<boolean> {
    // "Not junk" has a documented action of its own: back to the Inbox, and the sender off the blocked list
    if (action === 'notJunk') {
      await Promise.all(remoteIds.map((id) => this.call(`${this.me}/messages/${id}/markAsNotJunk`, { method: 'POST', body: JSON.stringify({ moveToInbox: true }) })))
      return true
    }
    const body = JSON.stringify({ isMessageMoveRequested: true, reportAction: action })
    const send = (base: string, id: string) => this.call(`${base}${this.me}/messages/${id}/reportMessage`, { method: 'POST', body })
    const missing = (e: unknown) => e instanceof GraphError && [400, 404, 405, 501].includes(e.status)
    let ids = remoteIds
    if (this.reportBase === undefined) {
      // Probe with the first message: whichever endpoint takes it is the one to use
      for (const base of ['', 'https://graph.microsoft.com/beta']) {
        try {
          await send(base, ids[0])
          this.reportBase = base
          break
        } catch (e) {
          if (!missing(e)) throw e
        }
      }
      // Not available (or that message was refused): just move this time, try again next time
      if (this.reportBase === undefined || this.reportBase === null) return false
      ids = ids.slice(1)
    }
    const base = this.reportBase
    if (base === null) return false
    await Promise.all(ids.map((id) => send(base, id)))
    return true
  }

  /** Block this message's sender in Microsoft 365 itself (its blocked senders list, which works everywhere) and move it to Junk */
  async blockSender(_folderId: string, remoteId: string): Promise<void> {
    await this.call(`${this.me}/messages/${remoteId}/markAsJunk`, { method: 'POST', body: JSON.stringify({ moveToJunk: true }) })
  }

  /** IDs of every message in a folder matching a filter, following all pages */
  private async allIds(folderId: string, filter?: string): Promise<string[]> {
    const ids: string[] = []
    let url: string | undefined = `${this.me}/mailFolders/${folderId}/messages?$select=id&$top=500${filter ? `&$filter=${encodeURIComponent(filter)}` : ''}`
    while (url) {
      const page: { value: { id: string }[]; '@odata.nextLink'?: string } = await this.call(url)
      ids.push(...page.value.map((m) => m.id))
      url = page['@odata.nextLink']
    }
    return ids
  }

  /**
   * Every message in a folder with what a mail rule looks at, for running a rule on mail already there.
   * The body (as plain text) only when the rule needs it, since it makes each page much bigger.
   */
  async ruleCandidates(folderId: string, withBody: boolean, withSize = false): Promise<RuleCandidate[]> {
    type GAddr = { emailAddress?: { address?: string; name?: string } }
    type G = {
      id: string
      internetMessageId?: string
      subject?: string
      from?: GAddr
      toRecipients?: GAddr[]
      ccRecipients?: GAddr[]
      hasAttachments?: boolean
      isRead?: boolean
      body?: { content?: string }
      importance?: string
      categories?: string[]
      singleValueExtendedProperties?: { id: string; value: string }[]
    }
    const addr = (a?: GAddr) => ({ address: a?.emailAddress?.address ?? '', name: a?.emailAddress?.name ?? '' })
    const select = `id,internetMessageId,subject,from,toRecipients,ccRecipients,hasAttachments,isRead,importance,categories${withBody ? ',body' : ''}`
    // Graph has no size field: the message's size is the MAPI property PR_MESSAGE_SIZE (0x0E08), asked for only when needed
    const size = withSize ? `&$expand=singleValueExtendedProperties($filter=id eq 'Integer 0x0E08')` : ''
    const out: RuleCandidate[] = []
    let url: string | undefined = `${this.me}/mailFolders/${folderId}/messages?$select=${select}&$top=${withBody ? 50 : 200}${size}`
    while (url) {
      const page: { value: G[]; '@odata.nextLink'?: string } = await this.call(url, withBody ? { headers: { Prefer: 'outlook.body-content-type="text"' } } : {})
      for (const m of page.value)
        out.push({
          id: m.id,
          messageId: m.internetMessageId ?? '',
          subject: m.subject ?? '',
          from: addr(m.from),
          to: [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map(addr),
          hasAttachments: !!m.hasAttachments,
          isRead: !!m.isRead,
          body: m.body?.content ?? '',
          importance: m.importance === 'high' || m.importance === 'low' ? m.importance : 'normal',
          size: Number(m.singleValueExtendedProperties?.[0]?.value ?? 0) || 0,
          categories: m.categories ?? []
        })
      url = page['@odata.nextLink']
    }
    return out
  }

  /**
   * What a server rule does to new mail, done to these messages: copy, then change (read, categories, importance),
   * then move
   */
  async applyRule(
    ids: { read: string[]; move: string[] },
    toFolderId: string | null,
    extra: { copy?: { ids: string[]; to: string }; patch?: { id: string; body: Record<string, unknown> }[] } = {}
  ): Promise<void> {
    const copy = extra.copy
    if (copy?.ids.length) await this.batch(copy.ids.map((id) => ({ method: 'POST', url: `${this.me}/messages/${id}/copy`, body: { destinationId: copy.to } })))
    const patches = new Map<string, Record<string, unknown>>()
    for (const id of ids.read) patches.set(id, { isRead: true })
    for (const p of extra.patch ?? []) patches.set(p.id, { ...patches.get(p.id), ...p.body })
    if (patches.size) await this.batch([...patches].map(([id, body]) => ({ method: 'PATCH', url: `${this.me}/messages/${id}`, body })))
    if (toFolderId && ids.move.length) await this.move('', ids.move, toFolderId)
  }

  async markFolderRead(folderId: string): Promise<void> {
    await this.setFlags(folderId, await this.allIds(folderId, 'isRead eq false'), { read: true })
  }

  async emptyFolder(folderId: string): Promise<void> {
    // permanentDelete skips Recoverable Items, so an emptied Deleted Items really is empty
    await this.batch((await this.allIds(folderId)).map((id) => ({ method: 'POST', url: `${this.me}/messages/${id}/permanentDelete` })))
  }

  async createFolder(parentId: string | null, name: string): Promise<void> {
    const n = name.trim()
    if (!n) throw new Error('Give the folder a name.')
    await this.call(parentId ? `${this.me}/mailFolders/${parentId}/childFolders` : `${this.me}/mailFolders`, { method: 'POST', body: JSON.stringify({ displayName: n }) })
  }

  async renameFolder(folderId: string, name: string): Promise<void> {
    const n = name.trim()
    if (!n) throw new Error('Give the folder a name.')
    await this.call(`${this.me}/mailFolders/${folderId}`, { method: 'PATCH', body: JSON.stringify({ displayName: n }) })
  }

  async moveFolder(folderId: string, parentId: string | null): Promise<void> {
    await this.call(`${this.me}/mailFolders/${folderId}/move`, { method: 'POST', body: JSON.stringify({ destinationId: parentId ?? 'msgfolderroot' }) })
  }

  async deleteFolder(folderId: string): Promise<void> {
    // Like the web client: the folder goes to Deleted Items with its contents
    await this.call(`${this.me}/mailFolders/${folderId}`, { method: 'DELETE' })
  }

  /** Create a message in Drafts from MIME, uploading big attachments separately. Returns its ID. */
  private async createFromMime(message: CompiledMessage): Promise<string> {
    const total = message.attachments.reduce((n, a) => n + a.content.length, 0)
    const small = total < MAX_INLINE_MIME
    const mime = small ? await message.mime() : await message.mimeWithoutAttachments()
    const created = await this.call<{ id: string }>(`${this.out}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: mime.toString('base64')
    })
    if (!small) for (const a of message.attachments) await this.upload(created.id, a)
    return created.id
  }

  private async upload(messageId: string, a: AttachmentData): Promise<void> {
    if (a.content.length <= MAX_SIMPLE_ATTACHMENT) {
      await this.call(`${this.out}/messages/${messageId}/attachments`, {
        method: 'POST',
        body: JSON.stringify({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.filename, contentType: a.contentType, contentBytes: a.content.toString('base64') })
      })
      return
    }
    const session = await this.call<{ uploadUrl: string }>(`${this.out}/messages/${messageId}/attachments/createUploadSession`, {
      method: 'POST',
      body: JSON.stringify({ AttachmentItem: { attachmentType: 'file', name: a.filename, size: a.content.length, contentType: a.contentType } })
    })
    for (let start = 0; start < a.content.length; start += CHUNK) {
      const chunk = a.content.subarray(start, start + CHUNK)
      // The upload URL is pre-authorised; sending the Graph token to it is rejected
      const res = await fetch(session.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${a.content.length}`, 'Content-Length': String(chunk.length) },
        body: new Uint8Array(chunk)
      })
      if (!res.ok) throw new Error(`Uploading ${a.filename} failed (${res.status})`)
    }
  }

  async send(message: CompiledMessage): Promise<void> {
    if (message.sealed) {
      // Signed or encrypted: sent exactly as made, in one request (Exchange files the Sent copy itself)
      const mime = await message.mime()
      if (mime.length > MAX_INLINE_MIME)
        throw new Error('Signed or encrypted messages can be up to about 3 MB with Microsoft 365. Make the attachments smaller, or send without signing or encryption.')
      await this.call(`${this.out}/sendMail`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: mime.toString('base64') })
      return
    }
    const total = message.attachments.reduce((n, a) => n + a.content.length, 0)
    const { important, readReceipt, deliveryReceipt } = message.options
    if (important || readReceipt || deliveryReceipt) {
      // Set as the message's own properties, which Exchange always honours (MIME headers it may not)
      const id = await this.createFromMime(message)
      const patch = { ...(important ? { importance: 'high' } : {}), isReadReceiptRequested: readReceipt, isDeliveryReceiptRequested: deliveryReceipt }
      await this.call(`${this.out}/messages/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
      await this.call(`${this.out}/messages/${id}/send`, { method: 'POST' })
      return
    }
    if (total < MAX_INLINE_MIME) {
      // One request; Exchange files the copy in Sent Items itself
      await this.call(`${this.out}/sendMail`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: (await message.mime()).toString('base64') })
      return
    }
    const id = await this.createFromMime(message)
    await this.call(`${this.out}/messages/${id}/send`, { method: 'POST' })
  }

  async saveDraft(message: CompiledMessage, draftsFolderId: string | null, replaces: { folderId: string; remoteId: string } | null) {
    const id = await this.createFromMime(message)
    if (replaces) await this.remove(replaces.folderId, [replaces.remoteId]).catch(() => {})
    return { folderId: draftsFolderId ?? 'drafts', remoteId: id }
  }

  /** Graph push needs a public webhook, which a desktop app doesn't have; a delta poll every minute is cheap instead */
  /** Graph can't push to a desktop app, so check often: see pace.ts */
  watch(_inboxId: string, onChange: () => void): () => void {
    return poll(onChange)
  }

  async close(): Promise<void> {}
}

/** Why a request never got an answer, in plain words. Node's fetch only says "fetch failed"; the reason is in error.cause. */
const NET_REASONS: Record<string, string> = {
  ENOTFOUND: 'no internet, or the name lookup failed',
  EAI_AGAIN: 'no internet, or the name lookup failed',
  ENETUNREACH: 'no network',
  EHOSTUNREACH: 'no network',
  ETIMEDOUT: 'the connection timed out',
  UND_ERR_CONNECT_TIMEOUT: 'the connection timed out',
  UND_ERR_HEADERS_TIMEOUT: 'the server took too long to answer',
  ECONNRESET: 'the connection dropped',
  UND_ERR_SOCKET: 'the connection dropped',
  ECONNREFUSED: 'the connection was refused'
}

export function networkError(e: unknown, service = 'Microsoft 365'): Error {
  const cause = (e as { cause?: { code?: string; message?: string } }).cause
  const why = NET_REASONS[cause?.code ?? ''] ?? cause?.message ?? (e as Error).message
  return new Error(`Couldn't reach ${service} (${why}). Check your internet connection; Letterwing tries again on the next check.`)
}

export class GraphError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message)
  }
}

function parseState(state: string | null): GState | null {
  if (!state) return null
  try {
    const s = JSON.parse(state) as GState
    return s.delta ? s : null
  } catch {
    return null // a state from an older Letterwing build: resync
  }
}

/** A delta entry carries every selected property only when it's a full record; partial ones lack the received time */
function isComplete(m: GMessage): boolean {
  return typeof m.receivedDateTime === 'string'
}

function answeredOf(m: GMessage): RemoteSummary['answered'] {
  const verb = m.singleValueExtendedProperties?.find((p) => p.id.toLowerCase() === VERB_ID.toLowerCase())?.value
  return verb === '102' || verb === '103' ? 'reply' : verb === '104' ? 'forward' : undefined
}

function summarise(m: GMessage): RemoteSummary {
  return {
    ...(answeredOf(m) ? { answered: answeredOf(m) } : {}),
    ...(m.categories ? { categories: m.categories } : {}),
    remoteId: m.id,
    subject: m.subject || '(no subject)',
    from: m.from ? toAddr(m.from) : null,
    to: (m.toRecipients ?? []).map(toAddr),
    date: m.receivedDateTime ? Date.parse(m.receivedDateTime) : Date.now(),
    preview: m.bodyPreview ?? '',
    unread: m.isRead === false,
    flagged: m.flag?.flagStatus === 'flagged',
    hasAttachments: !!m.hasAttachments,
    messageId: m.internetMessageId || `<${m.id}@graph>`,
    threadId: m.conversationId ? `conv:${m.conversationId}` : m.id
  }
}

function toAddr(r: { emailAddress: { name: string; address: string } }): Address {
  return { name: r.emailAddress?.name ?? '', address: r.emailAddress?.address ?? '' }
}
