import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { detectMimeType } from 'nodemailer/lib/mime-funcs'
import { prefKey, type Account, type MessageBody, type MessageSummary, type Outgoing, type OutgoingAttachment } from '@shared/types'
import { attachablePath } from './attachments'
import { compile } from './compose'
import type { AttachmentData } from './connectors/types'
import * as activity from './activity'
import * as db from './db'
import { fileAttachment, isFileKey } from './mailFiles'
import { isConnectionError } from './outbox'
import * as pending from './pending'
import * as store from './store'
import * as sync from './sync'
import { assessMessage } from './security'
import { type SearchQuery } from '@shared/search'
import { here, send } from './windows'
import { dropServerDraft } from './background'
import { protectOutgoing } from './smime'
import { log } from './log'

/** Doing things to mail: flags, moves, attachments, sending, folders and where a search looks */

export function account(id: string): Account {
  const a = store.getAccounts().find((x) => x.id === id)
  if (!a) throw new Error('Account not found')
  return a
}

export async function withFlags(keys: string[], flags: { read?: boolean; flagged?: boolean }, cause = 'you'): Promise<void> {
  // Show it straight away; put it back if the server says no. (A later sync can't fix it: the delta only
  // brings messages that changed on the server, and this one didn't, so a failed "read" stayed read here
  // while the server kept counting it unread.)
  const before = new Map(keys.map((k) => [k, db.getMessage(k)] as const))
  db.setLocalFlags(keys, flags)
  // A change still waiting for a connection mustn't arrive after this one and undo it
  pending.supersedeFlags(keys, flags)
  send('mail:changed', {})
  const failed: unknown[] = []
  await Promise.all(
    groupByFolder(keys).map(async (g) => {
      try {
        await sync.connector(account(g.accountId)).setFlags(g.folderId, g.remoteIds, flags)
        // Mail history: only what actually changed
        activity.record(
          g.keys.flatMap((k) => before.get(k) ?? []).flatMap((m) => [
            ...(flags.read !== undefined && m.unread === flags.read ? [{ m, action: flags.read ? ('read' as const) : ('unread' as const), cause }] : []),
            ...(flags.flagged !== undefined && m.flagged !== flags.flagged ? [{ m, action: flags.flagged ? ('flag' as const) : ('unflag' as const), cause }] : [])
          ])
        )
      } catch (e) {
        // No connection: it waits and is sent when the connection is back (src/main/pending.ts)
        if (isConnectionError(e)) return pending.queueFlags(g, flags, before, e)
        failed.push(e)
        for (const k of g.keys) {
          const was = before.get(k)
          if (was) db.setLocalFlags([k], { read: flags.read === undefined ? undefined : !was.unread, flagged: flags.flagged === undefined ? undefined : was.flagged })
        }
      }
    })
  )
  if (failed.length) {
    send('mail:changed', {})
    throw failed[0]
  }
}

export function groupByFolder(keys: string[]): { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }[] {
  const groups = new Map<string, { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }>()
  for (const k of keys) {
    const m = db.getMessage(k)
    if (!m) continue
    const id = `${m.accountId}\u0000${m.folderId}`
    const g = groups.get(id) ?? { accountId: m.accountId, folderId: m.folderId, keys: [], remoteIds: [] }
    g.keys.push(k)
    g.remoteIds.push(m.remoteId)
    groups.set(id, g)
  }
  return [...groups.values()]
}

/**
 * Junk, not junk, phishing: reported to the provider's filter where it has one (Microsoft 365), which
 * also moves them; otherwise moved (on Gmail, moving into or out of Spam is itself the report).
 */
export async function reportOrMove(keys: string[], action: 'junk' | 'notJunk' | 'phish', cause = 'you'): Promise<void> {
  for (const g of groupByFolder(keys)) {
    const acc = account(g.accountId)
    const dest = db.folderByRole(acc.id, action === 'notJunk' ? 'inbox' : 'junk')
    if (!dest) throw new Error(`${acc.name} has no ${action === 'notJunk' ? 'Inbox' : 'Junk'} folder.`)
    if (dest.id === g.folderId) continue
    const removed = db.removeLocal(g.keys)
    send('mail:changed', {})
    try {
      const c = sync.connector(acc)
      const reported = c.report ? await c.report(g.folderId, g.remoteIds, action) : false
      if (!reported) await c.move(g.folderId, g.remoteIds, dest.id)
    } catch (e) {
      db.restoreLocal(removed)
      send('mail:changed', {})
      throw e
    }
    activity.record(removed.map((r) => ({ m: r.message, action: activity.moveAction(acc.id, dest.id, action), to: dest.id, cause })))
    if (db.getFolderState(acc.id, dest.id) !== null) void sync.syncAccount(acc, dest.id)
  }
}

/** Where junk, not junk and phishing reports send a folder's messages (for pending.defer; see reportOrMove) */
export function reportPlan(action: 'junk' | 'notJunk' | 'phish') {
  return (accountId: string, folderId: string): pending.Plan | 'skip' => {
    const acc = account(accountId)
    const dest = db.folderByRole(acc.id, action === 'notJunk' ? 'inbox' : 'junk')
    if (!dest) throw new Error(`${acc.name} has no ${action === 'notJunk' ? 'Inbox' : 'Junk'} folder.`)
    return dest.id === folderId ? 'skip' : { dest: dest.id, report: action }
  }
}

/**
 * Move or delete: take the messages out of the list immediately, then tell the server.
 * If the server refuses, put them back and report the error.
 */
export async function relocate(keys: string[], target: (accountId: string, fromFolderId: string) => string | null, cause = 'you', detail?: string): Promise<void> {
  const groups = groupByFolder(keys)
  for (const g of groups) {
    const acc = account(g.accountId)
    const dest = target(g.accountId, g.folderId)
    if (dest === g.folderId) continue
    const removed = db.removeLocal(g.keys)
    send('mail:changed', {})
    try {
      const c = sync.connector(acc)
      if (dest === null) await c.remove(g.folderId, g.remoteIds)
      else await c.move(g.folderId, g.remoteIds, dest)
    } catch (e) {
      db.restoreLocal(removed)
      send('mail:changed', {})
      throw e
    }
    activity.record(removed.map((r) => ({ m: r.message, action: activity.moveAction(acc.id, dest), to: dest, cause, ...(detail ? { detail } : {}) })))
    // Show it in the destination if that folder is synced
    if (dest && db.getFolderState(acc.id, dest) !== null) void sync.syncAccount(acc, dest)
  }
}

export let tempRoot: string | null = null
/** Opened and forwarded attachments live in temp files only while Letterwing runs */
export function removeTempFiles(): void {
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true })
}
export async function tempFile(filename: string, content: Buffer): Promise<string> {
  tempRoot ??= await mkdtemp(join(app.getPath('temp'), 'letterwing-'))
  const dir = await mkdtemp(join(tempRoot, 'a-'))
  const path = join(dir, safeName(filename))
  await writeFile(path, content, { mode: 0o600 })
  return path
}

export const safeName = (name: string): string => basename(name).replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').slice(0, 200) || 'attachment'

export async function fetchAttachment(key: string, attachmentId: string): Promise<AttachmentData> {
  if (isFileKey(key)) return fileAttachment(key, attachmentId)
  const m = db.getMessage(key)
  if (!m) throw new Error('That message is no longer here')
  return sync.connector(account(m.accountId)).fetchAttachment(m.folderId, m.remoteId, attachmentId)
}

export async function fromPath(path: string): Promise<OutgoingAttachment> {
  const real = await attachablePath(path, app.getPath('userData'))
  const st = await stat(real)
  return { id: randomUUID(), filename: basename(path), contentType: detectMimeType(path) || 'application/octet-stream', size: st.size, source: { kind: 'file', path: real } }
}

/**
 * Attachments taken from another message (forwards, reopened drafts) are copied to temp files
 * first, so the draft keeps working after the original moves or the old draft copy is replaced.
 */
export async function materialise(out: Outgoing): Promise<Outgoing> {
  const attachments = await Promise.all(
    out.attachments.map(async (a): Promise<OutgoingAttachment> => {
      if (a.source.kind === 'file') return a
      const data = await fetchAttachment(a.source.key, a.source.attachmentId)
      return { ...a, size: data.content.length, source: { kind: 'file', path: await tempFile(a.filename, data.content) } }
    })
  )
  return { ...out, attachments }
}

export async function compiled(out: Outgoing, forDraft: boolean) {
  const acc = account(out.accountId)
  const msg = await compile(
      acc,
      out,
      async (a) => {
        if (a.source.kind !== 'file') throw new Error('Attachment was not prepared')
        // Temp copies of forwarded attachments live outside Letterwing's data; anything else is checked like a new attachment
        return { filename: a.filename, contentType: a.contentType, content: await readFile(await attachablePath(a.source.path, app.getPath('userData'))) }
      },
      { forDraft }
  )
  // S/MIME: drafts stay as they are; a message being sent is signed and/or encrypted once, here
  if (forDraft || (!out.sign && !out.encrypt)) return { acc, msg }
  const sealed = protectOutgoing(await msg.mime(), acc, out)
  const whole = async () => sealed
  return { acc, msg: { ...msg, mime: whole, mimeWithoutAttachments: whole, attachments: [], sealed: true } }
}

/** The phishing check, worked out fresh each time (cheap, and improves as the rules do) */
export function withSecurity(body: MessageBody, m: MessageSummary | null): MessageBody {
  // Your own sent mail and drafts have nothing to check
  const role = m ? db.getFolder(m.accountId, m.folderId)?.role : undefined
  if (!m || role === 'sent' || role === 'drafts') return body
  return { ...body, security: assessMessage(body.authResults ?? [], m.from) }
}

/** Actually send: compile, hand to the account's server, then tidy up the draft and refresh Sent */
export async function deliver(message: Outgoing): Promise<void> {
  const out = await materialise(message)
  const { acc, msg } = await compiled(out, false)
  await sync.connector(acc).send(msg, db.folderByRole(acc.id, 'sent')?.id ?? null)
  db.addContacts([...out.to, ...out.cc, ...out.bcc])
  await dropServerDraft(out)
  if (out.answering) void markAnswered(out.answering.key, out.answering.kind)
  const sent = db.folderByRole(acc.id, 'sent')
  if (sent) setTimeout(() => void sync.syncAccount(acc, sent.id), 2000)
}

/** After a reply or forward goes out: the arrow on the original, here at once and on the server for other apps */
export async function markAnswered(key: string, kind: 'reply' | 'forward'): Promise<void> {
  const m = db.getMessage(key)
  if (!m) return
  db.setAnswered(key, kind)
  send('mail:changed', { accountId: m.accountId, folderId: m.folderId })
  const acc = store.getAccounts().find((a) => a.id === m.accountId)
  await (acc && sync.connector(acc).markAnswered?.(m.folderId, m.remoteId, kind))?.catch((e: Error) => log.warn('[answered]', e.message))
}

/** Re-read an account's folder list after creating, renaming or deleting a folder */
export async function refreshFolders(acc: Account): Promise<void> {
  db.saveFolders(acc.id, await sync.connector(acc).listFolders())
  send('mail:changed', { accountId: acc.id })
}

/**
 * Favourites and colours follow a folder when it changes ID (IMAP renames change the path, and the paths of its
 * subfolders), and go when it's deleted. `rename` maps an old folder ID to its new one.
 */
export function movePrefs(accountId: string, rename: (folderId: string) => string | null): void {
  const prefs = store.getSettings().folderPrefs
  const prefix = prefKey(accountId, '')
  let changed = false
  const next: typeof prefs = {}
  for (const [k, v] of Object.entries(prefs)) {
    if (!k.startsWith(prefix)) {
      next[k] = v
      continue
    }
    const to = rename(k.slice(prefix.length))
    if (to !== k.slice(prefix.length)) changed = true
    if (to !== null) next[prefKey(accountId, to)] = v
  }
  if (changed) store.saveSettings({ folderPrefs: next })
}

export function editableFolder(accountId: string, folderId: string) {
  const f = db.getFolder(accountId, folderId)
  if (!f) throw new Error('That folder no longer exists.')
  if (f.role !== 'other') throw new Error(`${f.name} is a special folder and can't be renamed or deleted.`)
  return f
}

/**
 * Where a search looks: the folder it was started in (scope), and the mailbox: / in: words, turned into account ids
 * and folders. Null when they match nothing.
 */
export function searchWhere(q: SearchQuery, scope: { accountId: string; folderId: string } | null): { q: SearchQuery; accountIds: string[] | null; folders: string[] | null } | null {
  let accountIds: string[] | null = null
  if (q.mailbox) {
    const m = q.mailbox.toLowerCase()
    accountIds = store
      .getAccounts()
      .filter((a) => a.label.toLowerCase() === m || a.name.toLowerCase().includes(m) || a.email.toLowerCase().includes(m))
      .map((a) => a.id)
    if (!accountIds.length) return null
  }
  let folders: string[] | null = null
  if (scope) {
    if (accountIds && !accountIds.includes(scope.accountId)) return null
    accountIds = [scope.accountId]
    folders = [`${scope.accountId}\u0000${scope.folderId}`]
  } else if (q.folder) {
    const f = q.folder.toLowerCase()
    folders = store
      .getAccounts()
      .filter((a) => !accountIds || accountIds.includes(a.id))
      .flatMap((a) => db.listFolders(a.id).filter((x) => x.name.toLowerCase() === f || x.role === f || x.name.toLowerCase().includes(f)).map((x) => `${a.id}\u0000${x.id}`))
    if (!folders.length) return null
  }
  return { q, accountIds, folders }
}
