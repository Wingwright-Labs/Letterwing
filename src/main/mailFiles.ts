import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { simpleParser } from 'mailparser'
import type { Attachment, MessageBody, MessageSummary } from '@shared/types'
import type { AttachmentData } from './connectors/types'
import { bodyFromParsed, flatten } from './connectors/mimeBody'
import { isSmime, openSmime } from './smimeCore'
import { identityFor } from './smime'
import { isMsgFile, msgToMime, readMsg } from './msgFile'
import * as store from './store'

/**
 * Saved messages opened in Letterwing: .eml and Outlook .msg files from disk (double-click, the command line,
 * Ctrl+O, dropped on the window) and mail attached to mail. They live here, in memory, under a "file:" key while
 * their window is open, and are never added to a mailbox.
 */

const MAX_BYTES = 150 * 1024 * 1024

interface Opened {
  summary: MessageSummary
  body: MessageBody
  files: AttachmentData[]
}
const opened = new Map<string, Opened>()
/** Kept while Letterwing runs (a forward written from one still needs its attachments), the newest this many */
const KEEP = 30

export const isFileKey = (key: string): boolean => key.startsWith('file:')
export const fileMessage = (key: string): Opened | null => opened.get(key) ?? null

/** What a file name says it is, for the command line and dropped files */
export const isMailFileName = (name: string): boolean => /\.(eml|msg)$/i.test(name)

/**
 * Saved messages named on the command line: "letterwing message.eml", or how a file manager hands one over
 * (a path, or a file:// URL from the desktop file's %U)
 */
export function mailFilesFromArgs(argv: string[], cwd = process.cwd()): string[] {
  return argv
    .slice(1)
    .map((a) => {
      if (a.startsWith('-')) return ''
      if (/^file:\/\//i.test(a))
        try {
          return fileURLToPath(a)
        } catch {
          return ''
        }
      return isAbsolute(a) ? a : resolve(cwd, a)
    })
    .filter((p) => p && isMailFileName(p))
}

export async function openMailFilePath(path: string): Promise<string> {
  const st = await stat(path)
  if (!st.isFile()) throw new Error(`"${basename(path)}" isn't a file.`)
  if (st.size > MAX_BYTES) throw new Error(`"${basename(path)}" is too big to open (over 150 MB).`)
  return openMailData(await readFile(path), basename(path))
}

/** Reads a message file's contents (an .eml, or an Outlook .msg) and returns the key to show it by */
export async function openMailData(data: Buffer, name: string): Promise<string> {
  let mime = isMsgFile(data) ? msgToMime(readMsg(data)) : data
  if (!/^[\x09\x0a\x0d\x20-\x7e]*:/.test(mime.subarray(0, 200).toString('latin1').split(/\r?\n/)[0] ?? ''))
    throw new Error(`"${name}" doesn't look like an email message.`)
  // Signed or encrypted (S/MIME): checked, and opened with your own certificate if it was sent to you
  let smime: MessageBody['smime']
  if (isSmime(mime)) {
    const identities = store.getAccounts().map((a) => identityFor(a.id))
    for (const id of [...identities.filter((i) => i !== null), null]) {
      const o = openSmime(mime, undefined, id)
      if (!o) continue
      smime = o.info
      if (!o.info.locked) {
        mime = o.mime
        break
      }
    }
  }
  const p = await simpleParser(mime, { keepCidLinks: true })
  const key = `file:${randomUUID()}`
  const parsed = bodyFromParsed(p, '', smime)
  // Nothing to answer an invitation or unsubscribe with: an invitation's calendar file stays a plain attachment
  const attachments: Attachment[] = parsed.attachments.map((a) => (parsed.invite && a.contentType === 'text/calendar' ? { ...a, inline: false } : a))
  const body: MessageBody = { ...parsed, key, attachments, invite: undefined, unsubscribe: undefined, fromFile: name }
  const from = flatten(p.from)[0] ?? null
  const summary: MessageSummary = {
    key,
    accountId: '',
    folderId: '',
    remoteId: '',
    subject: p.subject ?? '',
    from,
    to: flatten(p.to),
    date: p.date?.getTime() ?? Date.now(),
    preview: (p.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    unread: false,
    flagged: false,
    hasAttachments: attachments.some((a) => !a.inline),
    messageId: p.messageId ?? '',
    threadId: key
  }
  const files: AttachmentData[] = p.attachments.map((a, i) => ({ filename: a.filename ?? `attachment-${i + 1}`, contentType: a.contentType, content: a.content }))
  opened.set(key, { summary, body, files })
  for (const old of [...opened.keys()].slice(0, Math.max(0, opened.size - KEEP))) opened.delete(old)
  return key
}

export function fileAttachment(key: string, attachmentId: string): AttachmentData {
  const f = opened.get(key)?.files[Number(attachmentId)]
  if (!f) throw new Error('That file is no longer open.')
  return f
}
