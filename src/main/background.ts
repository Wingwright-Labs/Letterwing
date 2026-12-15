import { net, Notification, shell } from 'electron'
import { type Account, type MessageSummary, type Outgoing } from '@shared/types'
import * as db from './db'
import * as store from './store'
import * as sync from './sync'
import * as outbox from './outbox'
import * as sounds from './sounds'
import { showNotification } from './notifications'
import { alertsFor } from './rules'
import { ruleMatches } from '@shared/ruleMatch'
import { send, showWindow } from './windows'
import { account, deliver, relocate, withFlags } from './mail'
import { log } from './log'
import { countSent, surpriseOn } from '@shared/surprises'
import { inQuietHours } from '@shared/sounds'

/** Work that runs by itself: offline downloads, snooze and follow-up, send later and the Outbox, new-mail notifications */

/**
 * Full messages for reading offline: the newest mail without its text downloaded, a batch per sync (Settings →
 * General, "Download full messages"). Junk and Deleted are skipped; one failing message doesn't stop the rest.
 */
export let prefetching = false
export async function prefetchBodies(): Promise<void> {
  const days = store.getSettings().offlineDays
  if (!days || prefetching || !net.isOnline()) return
  prefetching = true
  try {
    const accounts = new Map(store.getAccounts().map((a) => [a.id, a]))
    for (const m of db.missingBodies(Date.now() - days * 86_400_000, 150)) {
      const acc = accounts.get(m.accountId)
      if (!acc || db.getCachedBody(m.key)) continue
      try {
        db.cacheBody({ key: m.key, ...(await sync.connector(acc).fetchBody(m.folderId, m.remoteId)) })
      } catch (e) {
        if (outbox.isConnectionError(e)) break
        log.warn('[offline]', (e as Error).message)
      }
    }
  } finally {
    prefetching = false
  }
}

// ---------------------------------------------------------------- snooze and follow-up

/** The account's Snoozed folder, made on the server the first time */
export async function snoozedFolder(acc: Account): Promise<string> {
  const find = () => db.listFolders(acc.id).find((f) => f.role === 'other' && f.name.toLowerCase() === 'snoozed')
  if (!find()) {
    const c = sync.connector(acc)
    await c.createFolder(null, 'Snoozed')
    db.saveFolders(acc.id, await c.listFolders())
    send('mail:changed', { accountId: acc.id })
  }
  const f = find()
  if (!f) throw new Error("Couldn't make a Snoozed folder on the server.")
  return f.id
}

/**
 * Snoozed mail whose time has come goes back where it was, unread, with a notification; follow-ups notify.
 * Runs every 30 seconds and at start (anything due while Letterwing was closed happens then).
 */
export let checkingReminders = false
export async function checkReminders(): Promise<void> {
  if (checkingReminders) return
  checkingReminders = true
  try {
    for (const r of db.dueReminders(Date.now())) {
      const acc = store.getAccounts().find((a) => a.id === r.accountId)
      if (!acc) {
        db.removeReminder(r.id)
        continue
      }
      if (r.kind === 'followup') {
        db.removeReminder(r.id)
        showNotification({ title: `🔔 Follow up: ${r.subject || '(no subject)'}`, body: 'You asked to be reminded about this message.' }, () => {
          const m = db.findByMessageId(r.accountId, null, r.messageId)
          showWindow()
          if (m) send('open:message', { key: m.key })
        })
        continue
      }
      try {
        // The snoozed copy: synced first, so it's found even if the folder was never opened
        await sync.syncAccount(acc, r.folderId, true)
        const m = db.findByMessageId(acc.id, r.folderId, r.messageId)
        const back = r.backTo && db.getFolder(acc.id, r.backTo) ? r.backTo : (db.folderByRole(acc.id, 'inbox')?.id ?? null)
        if (m && back) {
          await relocate([m.key], () => back, 'snooze', 'back from snooze')
          await sync.syncAccount(acc, back, true)
          const returned = db.findByMessageId(acc.id, back, r.messageId)
          if (returned) await withFlags([returned.key], { read: false }, 'snooze')
          showNotification({ title: `⏰ Back from snooze: ${r.subject || '(no subject)'}`, body: `In ${db.getFolder(acc.id, back)?.name ?? 'your Inbox'}` }, () => {
            showWindow()
            if (returned) send('open:message', { key: returned.key })
          })
        }
        // Moved or deleted meanwhile: nothing to bring back
        db.removeReminder(r.id)
      } catch (e) {
        // Offline or the server said no: tries again at the next check
        log.warn('[snooze]', (e as Error).message)
      }
    }
  } finally {
    checkingReminders = false
  }
}

/** Wake up when the next send-later (or undo-send) message is due, instead of waiting for the 20-second check */
export let wakeTimer: ReturnType<typeof setTimeout> | undefined
export function wakeForScheduled(): void {
  clearTimeout(wakeTimer)
  const next = outbox.nextScheduled()
  if (next === null) return
  wakeTimer = setTimeout(() => void flushOutbox().then(wakeForScheduled), Math.min(next - Date.now() + 200, 2 ** 31 - 1))
}

/**
 * Send what's waiting in the Outbox, one at a time. Runs when the connection might be back (every
 * 20 s while anything waits, on wake, after each sync); `force` also retries ones that failed for
 * another reason (the Send now button).
 */
export let flushing: Promise<void> | null = null
export function flushOutbox(force = false, only?: string): Promise<void> {
  if (flushing) return flushing
  flushing = (async () => {
    let sentCount = 0
    for (const { id, message, scheduled } of outbox.due(force).filter((x) => !only || x.id === only)) {
      if (!force && !net.isOnline()) break
      try {
        await deliver(message)
        afterSent(message)
        outbox.remove(id)
        outbox.cleanUp(id)
        // Send later and undo-send messages went when planned: only mail that was stuck waiting is news
        if (!scheduled) sentCount++
      } catch (e) {
        log.warn(`[outbox] not sent (${outbox.isConnectionError(e) ? 'no connection, will retry' : 'refused'}):`, e)
        outbox.failed(id, e)
      }
      send('outbox:changed', {})
    }
    if (sentCount && Notification.isSupported())
      showNotification({ title: 'Letterwing', body: sentCount === 1 ? 'A message from your Outbox was sent.' : `${sentCount} messages from your Outbox were sent.` }, undefined, 'mail')
  })().finally(() => (flushing = null))
  return flushing
}

export async function dropServerDraft(out: Outgoing): Promise<void> {
  const d = out.serverDraft
  if (!d) return
  await sync.connector(account(out.accountId)).remove(d.folderId, [d.remoteId]).catch(() => {})
  // Not in the cache yet: the Drafts count still goes down by one
  if (!db.removeLocal([db.messageKey(out.accountId, d.folderId, d.remoteId)]).length) db.adjustTotal(out.accountId, d.folderId, -1)
  send('mail:changed', {})
}

/**
 * A mail has gone: the sent sound (or, sent with Shift held, a wing flutter), and the count of mails sent with
 * Letterwing, which tells the main window when one reaches a milestone (little surprises).
 */
export function afterSent(message: Outgoing): void {
  const s = store.getSettings()
  if (message.flutter && surpriseOn(s, 'flutter') && !inQuietHours(s, new Date())) playSound('tone:flutter', s.soundVolume)
  else sounds.playFor('sent', message.accountId, playSound)
  const { state, reached } = countSent(store.surpriseState(), new Date(), message.accountId)
  store.saveSurpriseState(state)
  if (reached && surpriseOn(s, 'milestones')) send('surprise:milestone', { n: reached })
}

/** Letterwing's own sounds play in the main window's page */
export function playSound(sound: string, volume: number): void {
  send('sound:play', { sound, volume })
}

export function notifyNewMail(acc: Account, messages: MessageSummary[]): void {
  const newest = messages.sort((a, b) => b.date - a.date)[0]
  const systemSound = sounds.playFor('newMail', acc, playSound, newest.from?.address)
  if (!store.getSettings().notifications || !Notification.isSupported()) return
  showNotification(
    {
      title: messages.length === 1 ? `${newest.from?.name || newest.from?.address || 'New mail'}` : `${messages.length} new messages · ${acc.name}`,
      body: messages.length === 1 ? newest.subject : messages.slice(0, 3).map((m) => `${m.from?.name || m.from?.address}: ${m.subject}`).join('\n'),
      silent: !systemSound
    },
    () => {
      showWindow()
      send('open:message', { key: newest.key })
    },
    'mail'
  )
}

/**
 * Mail a rule moved, where the rule asks for an alert: a desktop alert like Outlook's, or a sound. Each message goes
 * by the first of the folder's alerting rules it matches.
 */
export function notifyRuleMail(acc: Account, folderId: string, messages: MessageSummary[]): void {
  const rules = alertsFor(acc.id, folderId)
  const hits = messages.map((m) => ({ m, rule: rules.find((r) => ruleMatches(r, m)) })).filter((h) => h.rule)
  if (!hits.length) return
  const folder = db.getFolder(acc.id, folderId)?.name ?? 'a folder'
  const alerts = hits.filter((h) => h.rule!.notify === 'alert').map((h) => h.m).sort((a, b) => b.date - a.date)
  if (hits.some((h) => h.rule!.notify === 'sound')) {
    // The new-mail sound; where that's the system's own, its beep (no notification to carry it)
    if (sounds.playFor('newMail', acc, playSound, hits[0].m.from?.address) && !alerts.length) shell.beep()
  }
  if (!alerts.length || !Notification.isSupported()) return
  const newest = alerts[0]
  const rule = hits.find((h) => h.m === newest)!.rule!
  showNotification(
    {
      title: alerts.length === 1 ? `${newest.from?.name || newest.from?.address || 'New mail'} → ${folder}` : `${alerts.length} new messages in ${folder}`,
      body: alerts.length === 1 ? `${newest.subject}\nRule: ${rule.name}` : alerts.slice(0, 3).map((m) => `${m.from?.name || m.from?.address}: ${m.subject}`).join('\n')
    },
    () => {
      showWindow()
      send('open:message', { key: newest.key })
    },
    'mail'
  )
}

