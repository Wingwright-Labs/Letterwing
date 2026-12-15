import { keepSince, type Account, type FolderRole, type MessageSummary, type SyncStatus } from '@shared/types'
import { countReceived as countReceivedIn } from '@shared/surprises'
import { connectorFor } from './connectors'
import type { MailConnector } from './connectors/types'
import * as db from './db'
import { NeedsSignInError } from './oauth'
import { isBlocked } from '@shared/blocking'
import * as store from './store'
import { getAccounts, getSettings } from './store'
import { alertFolders, knownRules } from './rules'
import { log } from './log'
import * as activity from './activity'

/** New mail in a muted conversation: read here and on the server (if the server says no, it stays unread there) */
async function markMutedRead(c: MailConnector, folderId: string, messages: MessageSummary[]): Promise<void> {
  db.setLocalFlags(
    messages.map((m) => m.key),
    { read: true }
  )
  try {
    await c.setFlags(
      folderId,
      messages.map((m) => m.remoteId),
      { read: true }
    )
    activity.record(messages.map((m) => ({ m, action: 'read' as const, cause: 'mute', detail: 'new mail in a muted conversation' })))
  } catch (e) {
    log.warn(`Couldn't mark muted mail as read: ${(e as Error).message}`)
  }
}

/** Messages pulled per folder on a first sync, and per "load older" step */
export const BATCH = 200
/** Folders synced on every pass; the rest sync when opened */
const ALWAYS = new Set(['inbox', 'sent', 'drafts'])

const connectors = new Map<string, MailConnector>()
const watchers = new Map<string, () => void>()
const running = new Map<string, Promise<void>>()

type Notify = (channel: 'sync:status' | 'mail:changed', payload: unknown) => void
let notify: Notify = () => {}
/** Called with messages that just arrived in an inbox (not on first sync) */
let onNewMail: (account: Account, messages: MessageSummary[]) => void = () => {}
/** Called with mail that just arrived in a folder a rule with an alert moves mail to */
let onRuleMail: (account: Account, folderId: string, messages: MessageSummary[]) => void = () => {}
let timer: NodeJS.Timeout | null = null

export function init(send: Notify, newMail: typeof onNewMail, ruleMail: typeof onRuleMail): void {
  notify = send
  onNewMail = newMail
  onRuleMail = ruleMail
}

/**
 * Inbox mail to announce: unread, and not here before this sync. The server also sends back mail that only
 * changed (answered, flagged, categorised): replying to an unread message mustn't announce it again.
 */
export function toAnnounce<T extends { remoteId: string; unread: boolean }>(upserts: T[], knewBefore: Set<string>, blocked: Set<string>): T[] {
  return upserts.filter((u) => u.unread && !knewBefore.has(u.remoteId) && !blocked.has(u.remoteId))
}

/** Folders whose new mail isn't mail received, for the Flight log */
const NOT_RECEIVED = new Set<FolderRole>(['junk', 'trash', 'sent', 'drafts'])
/** Older mail turning up in a folder was moved there, not received (it was counted when it came) */
const COUNT_AGE = 30 * 86_400_000

function countReceived(accountId: string, upserts: { remoteId: string; messageId?: string; date: number }[]): void {
  const now = Date.now()
  const recent = upserts.filter((u) => u.date > now - COUNT_AGE)
  if (!recent.length) return
  const byMid = new Map(recent.map((u) => [u.messageId || `remote:${u.remoteId}`, u]))
  const fresh = db.counted(accountId, [...byMid.keys()], now)
  if (!fresh.length) return
  store.saveSurpriseState(countReceivedIn(store.surpriseState(), accountId, fresh.map((mid) => new Date(byMid.get(mid)!.date)), new Date(now)))
}

/** Mail this recent counts as just arrived, for rule alerts (older mail moved there by hand doesn't alert) */
const RULE_ALERT_AGE = 2 * 3_600_000
/** New mail this recent in a folder is recorded in Mail history (older mail turning up there was moved, not filed) */
const HISTORY_AGE = 86_400_000

export function connector(account: Account): MailConnector {
  let c = connectors.get(account.id)
  if (!c) connectors.set(account.id, (c = connectorFor(account)))
  return c
}

export async function dropConnector(accountId: string): Promise<void> {
  lastStatus.delete(accountId)
  watchers.get(accountId)?.()
  watchers.delete(accountId)
  await connectors.get(accountId)?.close()
  connectors.delete(accountId)
}

/** Last status per account, so a window that opens after startup's first sync still sees errors */
const lastStatus = new Map<string, SyncStatus>()

function status(s: Omit<SyncStatus, 'at'>): void {
  const full = { ...s, at: Date.now() }
  lastStatus.set(s.accountId, full)
  notify('sync:status', full)
}

/** When each account last synced without an error (Diagnostics) */
const lastGood = new Map<string, number>()
export const lastGoodSync = (accountId: string): number | null => lastGood.get(accountId) ?? null

export function statuses(): SyncStatus[] {
  return [...lastStatus.values()]
}

/** Start push (IMAP IDLE) or polling for an account's inbox, once its folders are known */
function ensureWatcher(account: Account): void {
  if (watchers.has(account.id)) return
  const inbox = db.folderByRole(account.id, 'inbox')
  if (!inbox) return
  let pending: NodeJS.Timeout | null = null
  const stop = connector(account).watch(inbox.id, () => {
    // Servers send several events per arrival; one sync covers them all
    if (pending) clearTimeout(pending)
    // (IMAP sends a burst of events per arrival within milliseconds)
    pending = setTimeout(() => {
      void syncAccount(account, inbox.id, true).then(async () => {
        // Folders rules move mail to with an alert: checked as often, so the alert comes when the mail does
        for (const id of alertFolders(account.id)) if (db.getFolder(account.id, id)) await syncAccount(account, id, true)
      })
    }, 400)
  })
  watchers.set(account.id, stop)
}

/**
 * Move inbox mail from blocked senders to Junk. Gmail and IMAP have no server rules we can set, so
 * Letterwing does it as mail arrives (while it's running). Returns the remote IDs it moved.
 */
async function moveBlocked(account: Account, c: MailConnector, inboxId: string, upserts: { remoteId: string; from: { address: string } | null }[]): Promise<Set<string>> {
  const list = getSettings().blockedSenders
  const hits = upserts.filter((u) => isBlocked(u.from?.address, list)).map((u) => u.remoteId)
  const junk = db.folderByRole(account.id, 'junk')
  if (!hits.length || !junk) return new Set()
  try {
    await c.move(inboxId, hits, junk.id)
    const removed = db.removeLocal(hits.map((id) => db.messageKey(account.id, inboxId, id)))
    activity.record(removed.map((r) => ({ m: r.message, action: 'junk' as const, to: junk.id, cause: 'blocked' })))
    return new Set(hits)
  } catch {
    return new Set() // stays in the inbox; tried again when it next comes through
  }
}

/**
 * Sync one account (or one folder of it). Concurrent calls for the same target share the running sync.
 * `quiet` is for the frequent new-mail checks: no "syncing" status (so the UI doesn't flicker every few
 * seconds), only errors and the recovery from one.
 */
export function syncAccount(account: Account, onlyFolder?: string, quiet = false): Promise<void> {
  const key = account.id + (onlyFolder ?? '')
  const existing = running.get(key)
  if (existing) return existing
  const p = (async () => {
    if (!quiet) status({ accountId: account.id, state: 'syncing' })
    try {
      const c = connector(account)
      // Other folders already synced once also sync when the server's counts for them change (a rule
      // filed new mail there), so their new mail shows up, not just a higher unread badge
      const changed = new Set<string>()
      if (!onlyFolder || !db.getFolder(account.id, onlyFolder)) {
        const seen = new Map(db.listFolders(account.id).map((f) => [f.id, `${f.unread}/${f.total}`]))
        db.saveFolders(account.id, await c.listFolders())
        for (const f of db.listFolders(account.id)) if (seen.get(f.id) !== `${f.unread}/${f.total}` && db.getFolderState(account.id, f.id) !== null) changed.add(f.id)
        notify('mail:changed', { accountId: account.id })
      }
      const folders = db.listFolders(account.id).filter((f) => (onlyFolder ? f.id === onlyFolder : ALWAYS.has(f.role) || changed.has(f.id)))
      for (const f of folders) {
        const before = db.getFolderState(account.id, f.id)
        const result = await c.syncFolder(f.id, before, BATCH)
        // A folder a rule alerts for: which of these messages are new here (before they're stored)
        const alerting = f.role !== 'inbox' && before !== null && !result.reset && alertFolders(account.id).includes(f.id)
        const arrived = alerting ? result.upserts.filter((u) => !db.getMessage(db.messageKey(account.id, f.id, u.remoteId)) && u.date > Date.now() - RULE_ALERT_AGE) : []
        // Mail history: new mail Letterwing didn't put here (a server rule filed it, or another app moved it)
        const watched = before !== null && !result.reset && f.role !== 'sent' && f.role !== 'drafts' && !/^outbox$/i.test(f.name)
        const newHere = watched ? result.upserts.filter((u) => u.date > Date.now() - HISTORY_AGE && !db.getMessage(db.messageKey(account.id, f.id, u.remoteId))).map((u) => u.remoteId) : []
        const knewBefore = new Set(f.role === 'inbox' ? result.upserts.filter((u) => db.getMessage(db.messageKey(account.id, f.id, u.remoteId))).map((u) => u.remoteId) : [])
        db.applySync(account.id, f.id, result)
        if (arrived.length) {
          const fresh = arrived.map((u) => db.getMessage(db.messageKey(account.id, f.id, u.remoteId))).filter((m): m is MessageSummary => m !== null && !m.muted)
          if (fresh.length) onRuleMail(account, f.id, fresh)
        }
        // Blocked senders: straight to Junk, before anyone is told about it
        let blocked = new Set<string>()
        if (f.role === 'inbox') blocked = await moveBlocked(account, c, f.id, result.upserts)
        // Flight log: mail received, each message once wherever it's filed (blocked senders' mail goes to Junk,
        // which doesn't count); not on a folder's first sync
        if (before !== null && !result.reset && !NOT_RECEIVED.has(f.role) && !/^outbox$/i.test(f.name)) countReceived(account.id, result.upserts.filter((u) => !blocked.has(u.remoteId)))
        if (f.role === 'inbox' && before !== null && !result.reset) {
          const fresh = toAnnounce(result.upserts, knewBefore, blocked).map((u) => db.getMessage(db.messageKey(account.id, f.id, u.remoteId))).filter((m) => m !== null)
          // Muted conversations: their new mail arrives read, and nobody is told
          const muted = fresh.filter((m): m is MessageSummary => !!m && !!m.muted && m.unread)
          if (muted.length) await markMutedRead(c, f.id, muted)
          const loud = fresh.filter((m): m is MessageSummary => !!m && !m.muted)
          if (loud.length) onNewMail(account, loud)
        }
        if (newHere.length) {
          const came = newHere.map((id) => db.getMessage(db.messageKey(account.id, f.id, id))).filter((m): m is MessageSummary => m !== null)
          // In the Inbox only mail that arrived already read is news (a mark-as-read rule)
          const worth = f.role === 'inbox' ? came.filter((m) => !m.unread) : came
          if (worth.length) activity.arrivals(f, worth, await knownRules(account))
        }
        if (result.upserts.length || result.deletes.length || result.flagUpdates.length || result.existing) notify('mail:changed', { accountId: account.id, folderId: f.id })
      }
      ensureWatcher(account)
      lastGood.set(account.id, Date.now())
      if (!quiet || lastStatus.get(account.id)?.state !== 'idle') status({ accountId: account.id, state: 'idle' })
    } catch (e) {
      // A broken connection gets rebuilt on the next attempt
      await dropConnector(account.id)
      log.warn(`[sync] ${account.name} (${account.kind})${onlyFolder ? ' one folder' : ''}:`, e)
      status({ accountId: account.id, state: 'error', message: (e as Error).message, needsSignIn: e instanceof NeedsSignInError })
    } finally {
      running.delete(key)
    }
  })()
  running.set(key, p)
  return p
}

const opened = new Map<string, number>()
/**
 * A folder was opened: bring it up to date. Folders outside the always-synced set only get new mail
 * this way (or when their counts change), so every open checks, at most every 10 s per folder.
 */
export function syncOpened(account: Account, folderId: string): void {
  const key = account.id + folderId
  if (Date.now() - (opened.get(key) ?? 0) < 10_000) return
  opened.set(key, Date.now())
  void syncAccount(account, folderId, db.getFolderState(account.id, folderId) !== null)
}

/** Page older mail in from the server. Returns false when the folder has nothing older. */
export async function loadOlder(account: Account, folderId: string): Promise<boolean> {
  const state = db.getFolderState(account.id, folderId)
  if (state === null) {
    await syncAccount(account, folderId)
    return true
  }
  const r = await connector(account).fetchOlder(folderId, state, BATCH)
  db.applyOlder(account.id, folderId, r.upserts, r.state)
  if (r.upserts.length) notify('mail:changed', { accountId: account.id, folderId })
  return !r.done || r.upserts.length > 0
}

export async function syncAll(): Promise<void> {
  await Promise.all(getAccounts().map((a) => syncAccount(a)))
}

const afterCycle: (() => void)[] = []
/** Something to run after each scheduled sync (the calendar refresh, the Outbox) */
export function onCycle(fn: () => void): void {
  afterCycle.push(fn)
}

export function schedule(minutes: number): void {
  if (timer) clearInterval(timer)
  timer = setInterval(() => void syncAll().then(() => afterCycle.forEach((fn) => fn())), Math.max(1, minutes) * 60_000)
}

// ---------------------------------------------------------------- keeping mail on this computer

/** Folders already holding everything back to the chosen date (or the start of the folder), this run */
const filled = new Set<string>()
let filling: Promise<void> | null = null
let lastPrune = 0

export const isFilling = (): boolean => filling !== null

/** The chosen period changed: look at every folder again, and remove what's now too old */
export function keepMailChanged(): void {
  filled.clear()
  lastPrune = 0
  void fillCache()
}

/**
 * Settings → "Keep mail on this computer": every folder of every account gets its mail back to the chosen date,
 * a few hundred messages at a time in the background, and mail older than that is removed (it stays on the
 * server, and scrolling down or searching still finds it). With "newest only" folders keep what they have.
 */
export function fillCache(): Promise<void> {
  if (filling) return filling
  // .finally runs after this assignment, even when there's nothing to do (cleared inside, it would be set again)
  filling = (async () => {
    {
      const since = keepSince(getSettings().keepMail)
      if (since === null) return
      if (since > 0 && Date.now() - lastPrune > 12 * 3600_000) {
        lastPrune = Date.now()
        prune(since)
      }
      for (const account of getAccounts()) {
        for (const f of db.listFolders(account.id)) {
          const key = `${account.id}\u0000${f.id}`
          // Stop if the choice changed meanwhile, or the account was removed
          if (filled.has(key) || keepSince(getSettings().keepMail) !== since || !getAccounts().some((a) => a.id === account.id)) continue
          try {
            if (db.getFolderState(account.id, f.id) === null) await syncAccount(account, f.id, true)
            // At most 10 pages (about 2,000 messages) per folder per round, so every folder gets a turn soon
            for (let page = 0; page < 10; page++) {
              const oldest = db.oldestIn(account.id, f.id)
              if (oldest && oldest.date < since) {
                filled.add(key)
                break
              }
              if (!(await loadOlder(account, f.id))) {
                filled.add(key)
                break
              }
            }
          } catch (e) {
            // One folder failing (offline, a folder the server won't open) doesn't stop the rest
            log.warn('[keep mail]', f.name, (e as Error).message)
          }
        }
      }
    }
  })().finally(() => {
    filling = null
  })
  return filling
}

/** Remove mail older than `since`, and tell each folder where its mail now starts */
function prune(since: number): void {
  for (const p of db.pruneOlderThan(since)) {
    const account = getAccounts().find((a) => a.id === p.accountId)
    const state = db.getFolderState(p.accountId, p.folderId)
    if (account && state) db.setFolderState(p.accountId, p.folderId, connector(account).trimState(state, p.oldest, since))
    notify('mail:changed', { accountId: p.accountId, folderId: p.folderId })
  }
}
