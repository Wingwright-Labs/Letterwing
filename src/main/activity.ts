import type { ActivityAction, Folder, MailRule, MessageSummary } from '@shared/types'
import { ruleMatches } from '@shared/ruleMatch'
import * as db from './db'
import { getSettings } from './store'
import { log } from './log'

/**
 * Mail history: what was done to each message, and by what. Kept only in the local database, next to the
 * cached mail, for Settings → Mail history and "History of this message". Never in the log files.
 */

/** What a line needs to know about the message */
export type Msg = Pick<MessageSummary, 'accountId' | 'folderId' | 'key' | 'messageId' | 'subject'> & { from: { address: string } | null }

export interface Happening {
  m: Msg
  action: ActivityAction
  /** Folder ids. `from` defaults to the folder the message was in; null for mail that just arrived */
  from?: string | null
  to?: string | null
  cause: string
  detail?: string
}

/** Messages Letterwing itself put in a folder lately: their arrival there is no news (by account and Message-ID) */
const placed = new Map<string, number>()
const PLACED_MS = 30 * 60_000
const ref = (m: Msg) => m.messageId || m.key

let lastPrune = 0

export function record(list: Happening[]): void {
  if (!list.length) return
  try {
    const now = Date.now()
    const name = (accountId: string, id: string | null | undefined) => (id ? (db.getFolder(accountId, id)?.name ?? null) : null)
    db.addActivity(
      list.map((h) => {
        if (h.to) placed.set(`${h.m.accountId}\u0000${ref(h.m)}`, now)
        return {
          at: now,
          accountId: h.m.accountId,
          messageId: ref(h.m),
          subject: h.m.subject,
          sender: h.m.from?.address ?? '',
          action: h.action,
          fromFolder: name(h.m.accountId, h.from === undefined ? h.m.folderId : h.from),
          toFolder: name(h.m.accountId, h.to),
          cause: h.cause,
          ...(h.detail ? { detail: h.detail } : {})
        }
      })
    )
    if (now - lastPrune > 3_600_000) {
      lastPrune = now
      db.pruneActivity(now - Math.max(1, getSettings().historyDays || 90) * 86_400_000)
      for (const [k, at] of placed) if (now - at > PLACED_MS) placed.delete(k)
    }
  } catch (e) {
    log.warn('[history] not recorded:', e)
  }
}

/** Letterwing moved this message lately (by hand, Run now, a blocked sender...): it didn't arrive by itself */
export function placedByUs(m: Msg): boolean {
  const at = placed.get(`${m.accountId}\u0000${ref(m)}`)
  return at !== undefined && Date.now() - at < PLACED_MS
}

/** What a move to this folder is called: archived, deleted, junk, or a plain move */
export function moveAction(accountId: string, to: string | null, report?: 'junk' | 'notJunk' | 'phish'): ActivityAction {
  if (report === 'phish') return 'phishing'
  if (report === 'junk') return 'junk'
  if (report === 'notJunk') return 'notjunk'
  if (to === null) return 'delete'
  const role = db.getFolder(accountId, to)?.role
  return role === 'archive' ? 'archive' : role === 'trash' ? 'delete' : role === 'junk' ? 'junk' : 'move'
}

/** The read and flag changes in one flags change */
export function flagActions(flags: { read?: boolean; flagged?: boolean }): ActivityAction[] {
  return [...(flags.read === undefined ? [] : [flags.read ? 'read' : 'unread']), ...(flags.flagged === undefined ? [] : [flags.flagged ? 'flag' : 'unflag'])] as ActivityAction[]
}

/**
 * Which Microsoft 365 rule most likely put this message here. Rules run on Microsoft's servers, so this is
 * worked out afterwards: the first enabled rule that sends mail to this folder (or, for the Inbox, marks it
 * read without moving it) and whose conditions the message meets, as far as they're known here.
 */
export function guessRule(rules: MailRule[], folder: Pick<Folder, 'id' | 'role'>, m: Pick<MessageSummary, 'from' | 'subject' | 'preview' | 'hasAttachments'>): MailRule | null {
  return (
    rules.find((r) => {
      if (!r.enabled) return false
      const sendsHere =
        folder.role === 'inbox' ? r.markRead && !r.moveTo && !r.delete : r.moveTo === folder.id || r.copyTo === folder.id || (r.delete && folder.role === 'trash')
      return sendsHere && ruleMatches(r, m)
    }) ?? null
  )
}

/**
 * New mail that turned up in a folder without Letterwing putting it there: filed by a server rule (or another
 * app). In the Inbox, only mail that arrived already read and that a mark-as-read rule matches.
 */
export function arrivals(folder: Folder, messages: MessageSummary[], rules: MailRule[]): void {
  const list = messages.filter((m) => !placedByUs(m))
  const out: Happening[] = []
  for (const m of list) {
    const rule = guessRule(rules, folder, m)
    if (folder.role === 'inbox') {
      if (!m.unread && rule) out.push({ m, action: 'read', from: null, cause: `server-rule:${rule.name}`, detail: 'arrived already read' })
      continue
    }
    out.push({
      m,
      action: 'arrived',
      from: null,
      to: folder.id,
      cause: rule ? `server-rule:${rule.name}` : 'server',
      ...(!m.unread ? { detail: 'arrived already read' } : {})
    })
  }
  record(out)
}
