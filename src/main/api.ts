import { app, BrowserWindow, clipboard, dialog, net, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { detectMimeType } from 'nodemailer/lib/mime-funcs'
import type { Api } from '@shared/api'
import { type Account, type MessageBody } from '@shared/types'
import { attachablePath, isRunnable, markFromInternet } from './attachments'
import { connectorFor } from './connectors'
import type { RemoteSummary } from './connectors/types'
import * as activity from './activity'
import * as db from './db'
import { accessToken, adminConsentUrl, cancelSignIn, MICROSOFT_SHARED_SCOPES, NeedsApprovalError, signInAgain, signInAs } from './oauth'
import * as rules from './rules'
import { getAutoReplies, setAutoReplies } from './autoReplies'
import { listCategories } from './categories'
import { GraphConnector, GraphError } from './connectors/graph'
import * as store from './store'
import { mailFolder, rememberMailFolder } from './store'
import * as sync from './sync'
import * as calendar from './calendar'
import * as outbox from './outbox'
import * as pending from './pending'
import { diagnosticsInfo, diagnosticsText } from './diagnostics'
import { log, logDir, stamp } from './log'
import { detectProvider } from './signin'
import { blockEntry, isBlocked } from '@shared/blocking'
import { flightLog, yearReview } from '@shared/surprises'
import { readSettingsFile, settingsFile } from './settingsFile'
import * as directory from './directory'
import { parseQuery } from '@shared/search'
import * as sounds from './sounds'
import { openLink, teamsApps } from './links'
import { checkForUpdates, getUpdateStatus, installUpdate, openReleasePage, showUpdateFile } from './updater'
import { captureConfirm, captureMode } from './devcapture'
import { applyTheme, applyZoom, here, mainWindow, openComposeWindow, composeInMessageWindow, composeSeed, caller, openMessageWindow, openPdfWindow, send, showMenu, showWindow, takePendingMailto } from './windows'
import { applyAutostart } from './autostart'
import { fileMessage, isFileKey, isMailFileName, openMailData, openMailFilePath } from './mailFiles'
import { imageType, previewKind } from '@shared/preview'
import { account, compiled, deliver, editableFolder, fetchAttachment, fromPath, groupByFolder, materialise, movePrefs, refreshFolders, relocate, reportOrMove, reportPlan, safeName, searchWhere, tempFile, withFlags, withSecurity } from './mail'
import { saveMessages } from './saveMail'
import { afterSent, checkReminders, dropServerDraft, flushOutbox, flushing, playSound, prefetchBodies, snoozedFolder, wakeForScheduled } from './background'
import { applyMailEncryption, ensureMailKey } from './mailCrypto'
import { identitySummary, importIdentity, missingCertificates, removeIdentity } from './smime'

/** What the app's page can ask for (see @shared/api): every call from the renderer lands here */

/** The certificate file last chosen in Settings, waiting for its password */
let smimeFile: string | null = null

/**
 * After a rename or move: Graph keeps the folder's ID, but on IMAP the folder (and everything under it) has a new
 * path, so its colour, favourite and other preferences move to the new one.
 */
function followFolder(accountId: string, folderId: string, parentId: string | null, name: string): void {
  const after = db.listFolders(accountId).find((f) => f.parentId === parentId && f.name === name)
  if (!after || after.id === folderId) return
  // The hierarchy separator, read off a subfolder's new path ("Projects/Acme" -> "/")
  const child = db.listFolders(accountId).find((f) => f.parentId === after.id)
  const sep = child ? child.id.charAt(after.id.length) : null
  movePrefs(accountId, (id) => (id === folderId ? after.id : sep && id.startsWith(folderId + sep) ? after.id + id.slice(folderId.length) : id))
}

/** Move, delete or report now on screen; the server is told a second after the Undo bar goes (pending.ts) */
const later = (keys: string[], plan: Parameters<typeof pending.defer>[1]) => pending.defer(keys, plan, (store.getSettings().undoSeconds + 1) * 1000)

const openMail = (): Electron.OpenDialogOptions => ({
  title: 'Open a saved message',
  defaultPath: mailFolder(),
  properties: ['openFile', 'multiSelections'],
  filters: [
    { name: 'Email messages', extensions: ['eml', 'msg'] },
    { name: 'All files', extensions: ['*'] }
  ]
})

export const api: Api = {
  async getSettings() {
    return store.getSettings()
  },
  async cacheInfo() {
    const size = async (p: string) => (await stat(p).catch(() => null))?.size ?? 0
    const file = db.dbFile()
    return { ...db.cacheCounts(), bytes: (await size(file)) + (await size(`${file}-wal`)), filling: sync.isFilling() }
  },
  diagnostics: async () => diagnosticsInfo(),
  async saveDiagnostics() {
    const day = stamp().slice(0, 10)
    const r = await dialog.showSaveDialog(here()!, { defaultPath: join(app.getPath('documents'), `letterwing-diagnostics-${day}.txt`), filters: [{ name: 'Text file', extensions: ['txt'] }] })
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, diagnosticsText(), { mode: 0o600 })
    return r.filePath
  },
  async openLogFolder() {
    await mkdir(logDir(), { recursive: true })
    const err = await shell.openPath(logDir())
    if (err) throw new Error(err)
  },
  async saveSettings(patch) {
    if (patch.encryptMail) ensureMailKey()
    const s = store.saveSettings(patch)
    if (patch.encryptMail !== undefined) applyMailEncryption()
    if (patch.theme) applyTheme()
    if (patch.zoom) applyZoom()
    if (patch.startAtLogin) await applyAutostart(s.startAtLogin)
    if (patch.syncInterval) sync.schedule(s.syncInterval)
    if (patch.keepMail) sync.keepMailChanged()
    if (patch.offlineDays) void prefetchBodies()
    if (patch.icsSubscriptions) void calendar.syncAll()
    if (patch.updateChannel && s.autoUpdate) void checkForUpdates()
    return s
  },
  async openExternal(url, accountId) {
    await openLink(url, accountId ? store.getAccounts().find((a) => a.id === accountId)?.teamsApp : undefined)
  },
  teamsApps: () => teamsApps(),
  showMenu: (items, at) => showMenu(items, at),
  async confirm({ message, detail, ok }) {
    const answer = captureConfirm(message)
    if (answer !== undefined) return answer
    const over = here()
    if (!over) return false
    const r = await dialog.showMessageBox(over, { type: 'warning', message, detail, buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true })
    return r.response === 0
  },
  async choose({ message, detail, options }) {
    const over = here()
    if (!over) return -1
    const r = await dialog.showMessageBox(over, { type: 'question', message, detail, buttons: [...options, 'Cancel'], defaultId: 0, cancelId: options.length, noLink: true })
    return r.response >= options.length ? -1 : r.response
  },
  takePendingMailto: async () => takePendingMailto(),
  async mailAppStatus() {
    // A development build runs inside Electron itself, which can't sensibly become the mail app
    return { isDefault: app.isDefaultProtocolClient('mailto'), canSet: app.isPackaged }
  },
  async setDefaultMailApp() {
    return app.setAsDefaultProtocolClient('mailto') && app.isDefaultProtocolClient('mailto')
  },
  async printDocument(html, title, pdf) {
    // A hidden window with scripts off renders the page; the page itself carries a strict CSP too
    const file = await tempFile(`${safeName(title).replace(/\.html?$/i, '')}.html`, Buffer.from(html))
    const page = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } })
    try {
      await page.loadFile(file)
      // Let images (data: and, when allowed, web ones) finish decoding
      await new Promise((r) => setTimeout(r, 400))
      if (pdf) {
        // (Screenshot harness only: write straight to a known file instead of asking)
        const fixed = captureMode ? process.env.LETTERWING_PDF_OUT : undefined
        const r = fixed
          ? { canceled: false, filePath: fixed }
          : await dialog.showSaveDialog(here()!, { title: 'Save as PDF', defaultPath: join(mailFolder(), `${safeName(title)}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
        if (r.canceled || !r.filePath) return false
        if (!fixed) rememberMailFolder(dirname(r.filePath))
        // Letter where that's the norm, A4 everywhere else
        const pageSize = ['US', 'CA', 'MX', 'PH'].includes(app.getLocaleCountryCode()) ? 'Letter' : 'A4'
        await writeFile(r.filePath, await page.webContents.printToPDF({ printBackground: true, pageSize, generateDocumentOutline: false }))
        return true
      }
      return await new Promise<boolean>((resolve, reject) =>
        page.webContents.print({ silent: false, printBackground: true }, (ok, reason) => (ok || /cancel/i.test(reason) ? resolve(ok) : reject(new Error(`Couldn't print: ${reason}`))))
      )
    } finally {
      page.destroy()
    }
  },
  async copyText(text) {
    clipboard.writeText(text)
  },

  detectProvider: (email) => detectProvider(email),
  async listAccounts() {
    return store.getAccounts()
  },
  async addAccount(input) {
    const { password, ...rest } = input
    const acc: Account = { ...rest, id: randomUUID() }
    if (acc.auth === 'oauth') store.setSecret(acc.id, JSON.stringify(await signInAs(acc)))
    else store.setSecret(acc.id, password ?? '')
    // Prove it works before saving, so a typo doesn't leave a broken account behind
    const c = connectorFor(acc)
    try {
      await c.verify()
    } catch (e) {
      store.setSecret(acc.id, null)
      throw e
    } finally {
      await c.close()
    }
    store.saveAccounts([...store.getAccounts(), acc])
    void sync.syncAccount(acc).then(() => calendar.syncAll())
    return acc
  },
  async cancelSignIn() {
    cancelSignIn()
  },
  async addSharedMailbox(ownerId, mailbox) {
    const owner = account(ownerId)
    if (owner.kind !== 'microsoft' || owner.sharedVia) throw new Error('Shared mailboxes are opened with a Microsoft 365 account.')
    const email = mailbox.email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`“${mailbox.email}” isn't an email address.`)
    if (store.getAccounts().some((a) => a.email.toLowerCase() === email)) throw new Error(`${email} is already in Letterwing.`)
    // The shared-mailbox permissions: silently if they're approved already, otherwise approved in the browser
    try {
      await accessToken(owner, MICROSOFT_SHARED_SCOPES)
    } catch (e) {
      if (!(e instanceof NeedsApprovalError)) throw e
      await signInAgain(owner, MICROSOFT_SHARED_SCOPES)
    }
    const acc: Account = { id: randomUUID(), kind: 'microsoft', name: mailbox.name.trim() || email, email, label: mailbox.label, color: mailbox.color, auth: 'oauth', sharedVia: owner.id, sendAs: mailbox.sendAs, tenant: owner.tenant, clientId: owner.clientId }
    const c = connectorFor(acc)
    try {
      await c.verify()
    } catch (e) {
      if (e instanceof GraphError && (e.status === 403 || e.status === 404))
        throw new Error(`${owner.email} can't open ${email}. Whoever runs your Microsoft 365 gives you Full Access to it (and Send As or Send on Behalf, to send from it).`)
      throw e
    } finally {
      await c.close()
    }
    store.saveAccounts([...store.getAccounts(), acc])
    void sync.syncAccount(acc)
    return acc
  },
  smimeStatus: async (accountId) => identitySummary(accountId),
  async chooseMailFolder() {
    const r = await dialog.showOpenDialog(here()!, {
      title: 'Save mail in',
      buttonLabel: 'Use this folder',
      defaultPath: mailFolder(),
      properties: ['openDirectory', 'createDirectory']
    })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  mailFolder: async () => mailFolder(),
  surpriseStats: async () => {
    const log = flightLog(store.surpriseState(), new Date())
    // Mailboxes removed since keep their part of "All mail", but aren't listed on their own
    const present = new Set(store.getAccounts().map((a) => a.id))
    return { ...log, boxes: log.boxes.filter((b) => present.has(b.accountId)), version: app.getVersion(), installed: store.installedAt() }
  },
  /** 31 December: the year's note, once a year (null if it's been shown, or it isn't 31 December) */
  yearReview: async () => {
    const now = new Date()
    const log = store.surpriseState()
    if (now.getMonth() !== 11 || now.getDate() !== 31 || log.yearShown === now.getFullYear()) return null
    store.saveSurpriseState({ ...log, yearShown: now.getFullYear() })
    return yearReview(log, now)
  },
  mutedConversations: async () => db.mutedList(),
  unmuteConversation: async (accountId, threadId) => db.unmuteThread(accountId, threadId),
  async exportSettings() {
    const day = new Date().toISOString().slice(0, 10)
    const r = await dialog.showSaveDialog(here()!, { title: 'Export settings', defaultPath: join(app.getPath('downloads'), `Letterwing settings ${day}.json`), filters: [{ name: 'Letterwing settings', extensions: ['json'] }] })
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, JSON.stringify(settingsFile(store.getSettings(), store.getAccounts(), app.getVersion()), null, 2))
    return r.filePath
  },
  async importSettings() {
    const r = await dialog.showOpenDialog(here()!, { title: 'Import settings', properties: ['openFile'], filters: [{ name: 'Letterwing settings', extensions: ['json'] }] })
    const path = r.canceled ? null : r.filePaths[0]
    if (!path) return null
    if ((await stat(path)).size > 5_000_000) throw new Error("That file is too big to be Letterwing's settings.")
    return { ...readSettingsFile(await readFile(path, 'utf8'), store.getAccounts()), file: basename(path) }
  },
  downloadsFolder: async () => app.getPath('downloads'),
  async smimeChooseFile() {
    const r = await dialog.showOpenDialog(mainWindow()!, { title: 'Choose your certificate', properties: ['openFile'], filters: [{ name: 'Certificate with private key', extensions: ['p12', 'pfx'] }] })
    smimeFile = r.canceled ? null : (r.filePaths[0] ?? null)
    return smimeFile ? basename(smimeFile) : null
  },
  async smimeImport(accountId, password) {
    // Only the file chosen in the dialog above: the page never names a path itself
    if (!smimeFile) throw new Error('Choose the certificate file first.')
    const file = await readFile(smimeFile)
    const s = importIdentity(account(accountId), file, password)
    smimeFile = null
    return s
  },
  smimeRemove: async (accountId) => removeIdentity(accountId),
  smimeMissing: async (addresses) => missingCertificates(addresses),
  async snooze(keys, until) {
    for (const g of groupByFolder(keys)) {
      const acc = account(g.accountId)
      const folderId = await snoozedFolder(acc)
      const added: string[] = []
      for (const key of g.keys) {
        const m = db.getMessage(key)
        if (!m) continue
        const id = randomUUID()
        db.addReminder({ id, kind: 'snooze', accountId: acc.id, folderId, messageId: m.messageId, subject: m.subject, due: until, backTo: m.folderId })
        added.push(id)
      }
      try {
        await relocate(g.keys, () => folderId, 'you', `snoozed until ${new Date(until).toLocaleString()}`)
      } catch (e) {
        for (const id of added) db.removeReminder(id)
        throw e
      }
    }
    void checkReminders()
  },
  async followUp(keys, due) {
    const msgs = keys.map((k) => db.getMessage(k)).filter((m) => m !== null)
    for (const m of msgs) for (const r of db.remindersFor(m.accountId, m.messageId)) if (r.kind === 'followup') db.removeReminder(r.id)
    await withFlags(keys, { flagged: !!due })
    for (const m of msgs) {
      if (due) db.addReminder({ id: randomUUID(), kind: 'followup', accountId: m.accountId, folderId: m.folderId, messageId: m.messageId, subject: m.subject, due, backTo: null })
      // Outlook shows the due date too
      const c = sync.connector(account(m.accountId))
      if (c instanceof GraphConnector) await c.setFollowUp(m.remoteId, due).catch((e: Error) => log.warn('[follow-up]', e.message))
    }
    void checkReminders()
  },
  listCategories: (accountId) => listCategories(account(accountId)),
  async setCategory(keys, name, on) {
    const changed = new Set<string>()
    for (const key of keys) {
      const m = db.getMessage(key)
      const acc = m && store.getAccounts().find((a) => a.id === m.accountId)
      const c = acc && sync.connector(acc)
      if (!m || !(c instanceof GraphConnector)) continue
      const now = m.categories ?? []
      const next = on ? [...new Set([...now, name])] : now.filter((x) => x !== name)
      if (next.length === now.length && next.every((x, i) => x === now[i])) continue
      await c.setCategories(m.remoteId, next)
      db.setCategories(key, next)
      changed.add(m.accountId)
    }
    for (const accountId of changed) send('mail:changed', { accountId })
  },
  getAutoReplies: (accountId) => getAutoReplies(account(accountId)),
  setAutoReplies: (accountId, replies) => setAutoReplies(account(accountId), replies),
  listRules: (accountId) => rules.listRules(account(accountId)),
  allowRules: (accountId) => rules.allowRules(account(accountId)),
  async signInAgain(accountId) {
    const acc = account(accountId)
    // A shared mailbox signs in with the account it was opened with
    if (acc.sharedVia) await signInAgain(account(acc.sharedVia), MICROSOFT_SHARED_SCOPES)
    else await signInAgain(acc)
    void sync.syncAccount(acc).then(() => calendar.syncAll())
  },
  saveRule: (accountId, rule) => rules.saveRule(account(accountId), rule),
  setRuleEnabled: (accountId, id, enabled) => rules.setRuleEnabled(account(accountId), id, enabled),
  deleteRule: (accountId, id) => rules.deleteRule(account(accountId), id),
  moveRule: (accountId, id, direction) => rules.moveRule(account(accountId), id, direction),
  orderRules: (accountId, ids) => rules.orderRules(account(accountId), ids),
  async runRule(accountId, rule, folderIds) {
    const acc = account(accountId)
    const result = await rules.runRule(acc, rule, folderIds)
    // Show where the mail went
    if (result.matched) void sync.syncAccount(acc, undefined, true)
    return result
  },
  async adminConsentUrl(email) {
    return adminConsentUrl({ kind: 'microsoft', email })
  },
  async updateAccount(id, patch) {
    const next = { ...account(id), ...patch, id }
    store.saveAccounts(store.getAccounts().map((a) => (a.id === id ? next : a)))
    // Only connection details need a new connector; a signature or colour change doesn't
    if (['imap', 'smtp', 'username', 'email', 'tenant', 'clientId', 'caldavUrl'].some((k) => k in patch)) {
      await sync.dropConnector(id)
      calendar.forget(id)
      if ('caldavUrl' in patch) void calendar.syncAll()
    }
    return next
  },
  async removeAccount(id) {
    // Shared mailboxes opened with this account go with it: they can't be opened without it
    for (const gone of [id, ...store.getAccounts().filter((a) => a.sharedVia === id).map((a) => a.id)]) {
      await sync.dropConnector(gone)
      calendar.forget(gone)
      store.saveAccounts(store.getAccounts().filter((a) => a.id !== gone))
      store.setSecret(gone, null)
      db.removeAccountData(gone)
      movePrefs(gone, () => null)
    }
  },

  async listFolders(accountId) {
    return db.listFolders(accountId)
  },
  async listMessages(accountId, folderId, limit, before) {
    // A view of an account that was just removed: nothing to show (the app moves to All inboxes)
    const acc = accountId ? store.getAccounts().find((a) => a.id === accountId) : null
    if (accountId && !acc) return []
    // Opening a folder that isn't synced in the background: bring it up to date now
    if (acc && folderId !== '*inbox' && !before) sync.syncOpened(acc, folderId)
    return db.listMessages(accountId, folderId, limit, before, store.getSettings().conversations)
  },
  async loadOlder(accountId, folderId) {
    return sync.loadOlder(account(accountId), folderId)
  },
  async getThread(key) {
    if (isFileKey(key)) return [fileMessage(key)?.summary].filter((m) => !!m)
    return db.thread(key)
  },
  async listConversation(key) {
    if (isFileKey(key)) return [fileMessage(key)?.summary].filter((m) => !!m)
    return db.conversation(key)
  },
  async getMessage(key) {
    if (isFileKey(key)) return fileMessage(key)?.summary ?? null
    return db.getMessage(key)
  },
  async listActivity(filter) {
    return db.listActivity(filter)
  },
  async activityStats(days, accountId) {
    return db.activityStats(Date.now() - days * 86_400_000, accountId)
  },
  async messageHistory(key) {
    const m = db.getMessage(key)
    return m ? db.activityFor(m.accountId, m.messageId || m.key) : []
  },
  async clearActivity() {
    db.clearActivity()
  },
  async openActivity(accountId, messageId) {
    const key = db.whereIsMessage(accountId, messageId)
    if (!key) return false
    await api.popOut(key)
    return true
  },
  async popOut(key) {
    openMessageWindow(key)
  },
  async openComposeWindow(out) {
    openComposeWindow(out)
  },
  async composeHere(out) {
    const w = caller.getStore()
    if (!w || !composeInMessageWindow(w, out)) openComposeWindow(out)
  },
  async composeSeed(id) {
    return composeSeed(id)
  },
  async composeSent(result, later) {
    send('compose:sent', { result, later })
  },
  async composeFrom(kind, key) {
    // The reply is made by the main window; it only comes forward when that's where it will be written
    if (!store.getSettings().composeInWindow) showWindow()
    send('compose:from', { kind, key })
  },
  async search(query, limit, scope) {
    const where = searchWhere(parseQuery(query), scope ?? null)
    return where ? db.search(where.q, limit, where) : []
  },
  async searchServer(query, limit, scope) {
    const where = searchWhere(parseQuery(query), scope ?? null)
    if (!where) return { messages: [], failed: [] }
    const failed: string[] = []
    const accounts = store.getAccounts().filter((a) => !where.accountIds || where.accountIds.includes(a.id))
    await Promise.all(
      accounts.map(async (acc) => {
        const c = sync.connector(acc)
        if (!c.search) return
        // Folders by account, when the search is limited to some
        const folderIds = where.folders ? where.folders.filter((k) => k.startsWith(acc.id + '\u0000')).map((k) => k.slice(acc.id.length + 1)) : null
        if (folderIds && !folderIds.length) return
        try {
          const found = await c.search(where.q, folderIds, Math.min(limit, 100))
          const byFolder = new Map<string, RemoteSummary[]>()
          for (const f of found) byFolder.set(f.folderId, [...(byFolder.get(f.folderId) ?? []), f.message])
          for (const [folderId, list] of byFolder) db.saveFound(acc.id, folderId, list)
        } catch (e) {
          log.warn(`[search] ${acc.name}:`, (e as Error).message)
          failed.push(acc.name)
        }
      })
    )
    return { messages: db.search(where.q, limit, where), failed }
  },
  async getBody(key) {
    if (isFileKey(key)) {
      const f = fileMessage(key)
      if (!f) throw new Error('That file is no longer open.')
      return f.body
    }
    const m = db.getMessage(key)
    const cached = db.getCachedBody(key)
    if (cached) return withSecurity(cached, m)
    if (!m) throw new Error('Message not found')
    const body: MessageBody = { key, ...(await sync.connector(account(m.accountId)).fetchBody(m.folderId, m.remoteId)) }
    db.cacheBody(body)
    return withSecurity(body, m)
  },
  setRead: (keys, read) => withFlags(keys, { read }),
  setFlagged: (keys, flagged) => withFlags(keys, { flagged }),
  async setPinned(keys, on) {
    db.setPinned(keys.filter((k) => !isFileKey(k)), on)
    send('mail:changed', {})
  },
  async setMuted(keys, on) {
    db.setMuted(keys.filter((k) => !isFileKey(k)), on)
    send('mail:changed', {})
  },
  // Moves, deletes and reports reach the server after the Undo bar has gone (Settings → General), so they can be undone (src/main/pending.ts)
  moveMessages: async (keys, toFolderId) => later(keys, () => ({ dest: toFolderId })),
  async deleteMessages(keys) {
    const target = (accountId: string, from: string) => {
      const trash = db.folderByRole(accountId, 'trash')
      return !trash || trash.id === from ? null : trash.id
    }
    // Deleting from Deleted Items is for good: done now, no undo (the user was asked first)
    const forGood = keys.filter((k) => {
      const m = db.getMessage(k)
      return m && target(m.accountId, m.folderId) === null
    })
    if (forGood.length) await relocate(forGood, target)
    return later(
      keys.filter((k) => !forGood.includes(k)),
      (accountId, from) => ({ dest: target(accountId, from) })
    )
  },
  archiveMessages: async (keys) =>
    later(keys, (accountId) => {
      const archive = db.folderByRole(accountId, 'archive')
      if (!archive) throw new Error(`${account(accountId).name} has no Archive folder.`)
      return { dest: archive.id }
    }),
  junkMessages: async (keys) => later(keys, reportPlan('junk')),
  notJunkMessages: async (keys) => later(keys, reportPlan('notJunk')),
  reportPhishing: async (keys) => later(keys, reportPlan('phish')),
  undoAction: async (id) => pending.undo(id),
  async blockSender(input, fromMessageKey) {
    const entry = blockEntry(input)
    if (!entry) throw new Error(`"${input}" isn't an email address or domain`)
    const list = store.getSettings().blockedSenders
    if (!list.includes(entry)) store.saveSettings({ blockedSenders: [...list, entry] })
    // Microsoft 365 keeps its own blocked list (applies on every device); blocking from a message adds the sender there too
    let done: string | null = null
    const m = fromMessageKey ? db.getMessage(fromMessageKey) : null
    if (m && !entry.startsWith('@')) {
      const c = sync.connector(account(m.accountId))
      if (c.blockSender) {
        await c.blockSender(m.folderId, m.remoteId)
        db.removeLocal([m.key])
        activity.record([{ m, action: 'junk', to: db.folderByRole(m.accountId, 'junk')?.id ?? null, cause: 'blocked', detail: `blocked ${entry}` }])
        send('mail:changed', {})
        done = m.key
      }
    }
    // What's already in the inbox from them goes too
    const keys = db.inboxKeysFrom((a) => isBlocked(a, [entry])).filter((k) => k !== done)
    if (keys.length) await reportOrMove(keys, 'junk', 'blocked')
    return keys.length + (done ? 1 : 0)
  },
  async unblockSender(entry) {
    store.saveSettings({ blockedSenders: store.getSettings().blockedSenders.filter((x) => x !== entry) })
  },
  async markFolderRead(accountId, folderId) {
    const targets =
      folderId === '*inbox'
        ? store.getAccounts().flatMap((a) => {
            const inbox = db.folderByRole(a.id, 'inbox')
            return inbox ? [[a.id, inbox.id] as const] : []
          })
        : [[accountId!, folderId] as const]
    const errors: string[] = []
    await Promise.all(
      targets.map(async ([a, f]) => {
        // Show it straight away; put it back if the server says no
        const was = db.markFolderReadLocal(a, f)
        send('mail:changed', {})
        try {
          await sync.connector(account(a)).markFolderRead(f)
        } catch (e) {
          db.undoMarkFolderRead(a, f, was)
          send('mail:changed', {})
          errors.push(`${account(a).name}: ${(e as Error).message}`)
        }
      })
    )
    if (errors.length) throw new Error(errors.join(' · '))
  },
  async emptyFolder(accountId, folderId) {
    const acc = account(accountId)
    await sync.connector(acc).emptyFolder(folderId)
    db.clearFolder(accountId, folderId)
    send('mail:changed', { accountId })
  },
  async createFolder(accountId, parentId, name) {
    const acc = account(accountId)
    await sync.connector(acc).createFolder(parentId, name)
    await refreshFolders(acc)
  },
  async renameFolder(accountId, folderId, name) {
    const before = editableFolder(accountId, folderId)
    const acc = account(accountId)
    await sync.connector(acc).renameFolder(folderId, name)
    await refreshFolders(acc)
    followFolder(accountId, folderId, before.parentId, name.trim())
  },
  async moveFolder(accountId, folderId, parentId) {
    const before = editableFolder(accountId, folderId)
    if (parentId === before.parentId) return
    const all = db.listFolders(accountId)
    for (let p: string | null = parentId; p; p = all.find((f) => f.id === p)?.parentId ?? null)
      if (p === folderId) throw new Error(`${before.name} can't go inside itself.`)
    const into = parentId ? all.find((f) => f.id === parentId) : null
    if (parentId && !into) throw new Error('That folder no longer exists.')
    if (all.some((f) => f.parentId === parentId && f.name.toLowerCase() === before.name.toLowerCase()))
      throw new Error(`${into ? into.name : 'The top level'} already has a folder called ${before.name}.`)
    const acc = account(accountId)
    await sync.connector(acc).moveFolder(folderId, parentId)
    await refreshFolders(acc)
    followFolder(accountId, folderId, parentId, before.name)
  },
  async deleteFolder(accountId, folderId) {
    editableFolder(accountId, folderId)
    const acc = account(accountId)
    await sync.connector(acc).deleteFolder(folderId)
    await refreshFolders(acc)
    const still = new Set(db.listFolders(accountId).map((f) => f.id))
    movePrefs(accountId, (id) => (still.has(id) ? id : null))
  },
  async openAttachment(key, attachmentId) {
    const a = await fetchAttachment(key, attachmentId)
    // Programs, scripts and shortcuts would run, not open: never with one click
    if (isRunnable(a.filename)) {
      const over = here()
      const r = over
        ? await dialog.showMessageBox(over, {
            type: 'warning',
            message: `"${a.filename}" is a program or script.`,
            detail: "Opening it would run it, and it could harm your computer, so Letterwing won't open it. Save it only if you know the sender and expected this file.",
            buttons: ['Save as…', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            noLink: true
          })
        : { response: 1 }
      if (r.response === 0) await api.saveAttachment(key, attachmentId)
      return
    }
    const path = await tempFile(a.filename, a.content)
    await markFromInternet(path)
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
  },
  async previewAttachment(key, attachmentId) {
    const a = await fetchAttachment(key, attachmentId)
    const kind = previewKind(a.filename, a.contentType)
    if (kind === 'image') {
      if (a.content.length > 50 * 1024 * 1024) return null
      return { kind, dataUrl: `data:${imageType(a.filename, a.contentType)};base64,${a.content.toString('base64')}` }
    }
    if (kind === 'pdf') {
      // Only a real PDF goes to the PDF viewer: anything else opens (with the usual care) in another app
      if (!a.content.subarray(0, 1024).includes('%PDF-')) return null
      openPdfWindow(await tempFile(a.filename, a.content), a.filename)
      return { kind: 'window' }
    }
    if (kind === 'message') {
      openMessageWindow(await openMailData(a.content, a.filename))
      return { kind: 'window' }
    }
    return null
  },
  async openMailFiles(paths) {
    let list = paths ?? []
    if (!paths) {
      const over = here()
      const r = await (over ? dialog.showOpenDialog(over, openMail()) : dialog.showOpenDialog(openMail()))
      if (r.canceled) return 0
      list = r.filePaths
      if (list[0]) rememberMailFolder(dirname(list[0]))
    }
    let n = 0
    for (const p of list) {
      // Paths from the window: only mail files, and never Letterwing's own data
      if (!isMailFileName(p)) throw new Error(`"${p.split(/[\\/]/).pop()}" isn't a saved email (.eml or .msg).`)
      openMessageWindow(await openMailFilePath(await attachablePath(p, app.getPath('userData'))))
      n++
    }
    return n
  },
  saveMessages: (keys, format) => saveMessages(keys, format),
  async saveAttachment(key, attachmentId) {
    const a = await fetchAttachment(key, attachmentId)
    const r = await dialog.showSaveDialog(here()!, { defaultPath: join(app.getPath('downloads'), safeName(a.filename)) })
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, a.content)
    await markFromInternet(r.filePath)
    return true
  },
  async saveAllAttachments(key) {
    const files = (await api.getBody(key)).attachments.filter((a) => !a.inline)
    if (!files.length) return 0
    const r = await dialog.showOpenDialog(here()!, { title: 'Save all attachments in…', buttonLabel: 'Save here', defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return 0
    const dir = r.filePaths[0]
    const taken = new Set<string>()
    for (const f of files) {
      const a = await fetchAttachment(key, f.id)
      // Never over an existing file, nor over another of these with the same name: "report (2).pdf"
      const name = safeName(a.filename)
      const dot = name.lastIndexOf('.')
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
      let path = join(dir, name)
      for (let n = 2; taken.has(path) || (await access(path).then(() => true, () => false)); n++) path = join(dir, `${stem} (${n})${ext}`)
      taken.add(path)
      await writeFile(path, a.content)
      await markFromInternet(path)
    }
    return files.length
  },
  getUpdateStatus: async () => getUpdateStatus(),
  checkForUpdates: () => checkForUpdates(),
  installUpdate: () => installUpdate(),
  showUpdateFile: async () => showUpdateFile(),
  openReleasePage: async () => openReleasePage(),
  async syncStatus() {
    return sync.statuses()
  },
  async syncNow(accountId) {
    if (accountId) await sync.syncAccount(account(accountId))
    else await sync.syncAll()
    void calendar.syncAll()
  },

  async suggestContacts(prefix) {
    return db.suggestContacts(prefix, 8)
  },
  searchDirectory: (text) => directory.searchDirectory(text),
  allowDirectory: (accountId) => directory.allowDirectory(account(accountId)),
  async pickFiles() {
    const r = await dialog.showOpenDialog(mainWindow()!, { properties: ['openFile', 'multiSelections'], title: 'Attach files' })
    return r.canceled ? [] : Promise.all(r.filePaths.map(fromPath))
  },
  async pickImage() {
    const r = await dialog.showOpenDialog(mainWindow()!, { title: 'Choose a picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const path = r.filePaths[0]
    const st = await stat(path)
    // Signatures go out with every message: keep them small
    if (st.size > 1_500_000) throw new Error('That picture is over 1.5 MB. Use a smaller one (signature pictures are usually well under 200 KB).')
    const type = detectMimeType(path) || 'image/png'
    return `data:${type};base64,${(await readFile(path)).toString('base64')}`
  },
  addSound: () => sounds.addSound(here() ?? undefined),
  listSounds: () => sounds.listSounds(),
  removeSound: (sound) => sounds.removeSound(sound),
  soundData: (sound) => sounds.soundData(sound),
  async attachPaths(paths) {
    return Promise.all(paths.map(fromPath))
  },
  async saveDraft(message) {
    const out = await materialise(message)
    const { acc, msg } = await compiled(out, true)
    const drafts = db.folderByRole(acc.id, 'drafts')
    const serverDraft = await sync.connector(acc).saveDraft(msg, drafts?.id ?? null, out.serverDraft ?? null)
    const replaced = out.serverDraft ? db.removeLocal([db.messageKey(acc.id, out.serverDraft.folderId, out.serverDraft.remoteId)]).length : 0
    if (drafts) {
      // The Drafts count: one more for a new draft; a replaced one stays the same
      if (!out.serverDraft || replaced) db.adjustTotal(acc.id, drafts.id, 1)
      void sync.syncAccount(acc, drafts.id)
    }
    return { ...out, serverDraft }
  },
  async unsubscribe(key) {
    const m = db.getMessage(key)
    const how = m && (await api.getBody(key)).unsubscribe
    if (!m || !how) throw new Error("This message doesn't say how to unsubscribe.")
    if (how.oneClick && how.http) {
      // RFC 8058: a POST with this exact body, no cookies, nothing else from us
      const res = await fetch(how.http, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click', signal: AbortSignal.timeout(20_000) })
      if (res.ok) return 'oneClick'
      if (!how.mailto) {
        await openLink(how.http)
        return 'browser'
      }
    }
    if (how.mailto) {
      const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
      await deliver({ accountId: m.accountId, to: [{ name: '', address: how.mailto.to }], cc: [], bcc: [], subject: how.mailto.subject, html: `<p>${esc(how.mailto.body)}</p>`, attachments: [] })
      return 'email'
    }
    await openLink(how.http!)
    return 'browser'
  },
  async sendMessage(message, sendAt) {
    // Send later, or the seconds to undo a send: it waits in the Outbox (so a restart doesn't lose it)
    const undo = store.getSettings().undoSendSeconds
    const at = sendAt && sendAt > Date.now() ? sendAt : undo > 0 ? Date.now() + undo * 1000 : 0
    if (at) {
      const item = await outbox.add(message, '', at)
      send('outbox:changed', {})
      wakeForScheduled()
      return { result: 'scheduled', id: item.id, sendAt: at }
    }
    // No connection: straight to the Outbox rather than a long wait for a timeout
    if (!net.isOnline()) {
      await outbox.add(message, 'No internet connection')
      send('outbox:changed', {})
      return { result: 'queued' }
    }
    try {
      await deliver(message)
      afterSent(message)
      return { result: 'sent' }
    } catch (e) {
      if (!outbox.isConnectionError(e)) throw e
      await outbox.add(message, (e as Error).message)
      send('outbox:changed', {})
      return { result: 'queued' }
    }
  },
  async unsendMessage(id) {
    // Gone already (or sending right now): too late to take it back
    if (flushing && outbox.due(false).some((x) => x.id === id)) await flushing
    const message = outbox.remove(id)
    send('outbox:changed', {})
    return message
  },
  async rescheduleOutbox(id, sendAt) {
    outbox.reschedule(id, sendAt)
    send('outbox:changed', {})
    if (!sendAt) await flushOutbox(true, id)
    else wakeForScheduled()
  },
  async listOutbox() {
    return outbox.list()
  },
  async retryOutbox(id) {
    await flushOutbox(true, id)
  },
  async removeFromOutbox(id) {
    if (outbox.remove(id)) outbox.cleanUp(id)
    send('outbox:changed', {})
  },
  async editFromOutbox(id) {
    // Its copied attachments stay put until it's sent or discarded again, since the message refers to them
    const message = outbox.remove(id)
    if (!message) throw new Error('That message is no longer in the Outbox')
    send('outbox:changed', {})
    return message
  },
  async discardDraft(message) {
    await dropServerDraft(message)
  },
  async listCalendars() {
    return calendar.listCalendars()
  },
  listEvents: (from, to) => calendar.listEvents(from, to),
  saveEvent: (input) => calendar.saveEvent(input),
  deleteEvent: (key, scope) => calendar.deleteEvent(key, scope),
  respondToEvent: (key, answer, comment) => calendar.respond(key, answer, comment),
  async respondToInvite(messageKey, answer, comment) {
    await calendar.respondToInvite(messageKey, answer, comment)
    // An answered invitation leaves the inbox
    await api.deleteMessages([messageKey]).catch(() => {})
  },
  syncCalendars: () => calendar.syncAll(),
  async openDraft(key) {
    const m = db.getMessage(key)
    if (!m) throw new Error('Draft not found')
    const body = await api.getBody(key)
    const refs = body.references
    return {
      accountId: m.accountId,
      to: m.to,
      cc: body.cc,
      bcc: [],
      subject: m.subject === '(no subject)' ? '' : m.subject,
      html: body.html ?? `<p>${(body.text ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\n/g, '<br>')}</p>`,
      attachments: body.attachments
        .filter((a) => !a.inline)
        .map((a) => ({ id: randomUUID(), filename: a.filename, contentType: a.contentType, size: a.size, source: { kind: 'message' as const, key, attachmentId: a.id } })),
      inReplyTo: refs.length ? { key: '', messageId: refs[refs.length - 1], references: refs.slice(0, -1) } : undefined,
      serverDraft: { folderId: m.folderId, remoteId: m.remoteId }
    }
  }
}
