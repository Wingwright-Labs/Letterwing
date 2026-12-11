import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, type IpcMainInvokeEvent, nativeTheme, net, Notification, powerMonitor, shell, type MenuItemConstructorOptions } from 'electron'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { detectMimeType } from 'nodemailer/lib/mime-funcs'
import type { Api, ApiMethod, IpcResult, MenuItem } from '@shared/api'
import { prefKey, type Account, type MessageBody, type MessageSummary, type Outgoing, type OutgoingAttachment } from '@shared/types'
import { attachablePath, isRunnable, markFromInternet } from './attachments'
import { compile } from './compose'
import { connectorFor } from './connectors'
import type { AttachmentData, RemoteSummary } from './connectors/types'
import * as db from './db'
import { adminConsentUrl, cancelSignIn, signIn, signInAgain, signInAs } from './oauth'
import * as rules from './rules'
import { getAutoReplies, setAutoReplies } from './autoReplies'
import { listCategories, refreshCategorised } from './categories'
import { GraphConnector } from './connectors/graph'
import * as store from './store'
import * as sync from './sync'
import * as calendar from './calendar'
import * as pace from './pace'
import * as outbox from './outbox'
import { mailtoFromArgs, parseMailto, type MailtoRequest } from './mailto'
import { detectProvider } from './signin'
import { assessMessage } from './security'
import { blockEntry, isBlocked } from '@shared/blocking'
import { parseQuery, type SearchQuery } from '@shared/search'
import { createTray, hasTray, iconPath, setTrayUnread } from './tray'
import * as sounds from './sounds'
import { resetBadge, setUnreadBadge } from './badge'
import { keepWindowState, loadWindowState } from './windowState'
import { openLink } from './links'
import { showNotification } from './notifications'
import { checkForUpdates, getUpdateStatus, initUpdater, installUpdate, openReleasePage, showUpdateFile } from './updater'
import { captureMode, devServerUrl, runCapture, useProfileOverride } from './devcapture'

useProfileOverride()

/**
 * Where Letterwing keeps passwords and sign-in tokens. Electron picks a keyring from the desktop name
 * (KDE -> KWallet, GNOME -> GNOME Keyring) and finds none under Hyprland, Sway and other compositors.
 * Always use the freedesktop Secret Service instead: KWallet and GNOME Keyring both provide it, so the
 * same saved tokens work whichever desktop session you log into. LETTERWING_PASSWORD_STORE overrides.
 */
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store'))
  app.commandLine.appendSwitch('password-store', process.env.LETTERWING_PASSWORD_STORE || 'gnome-libsecret')

let win: BrowserWindow | null = null
/** True once the user really quits (tray menu, Cmd+Q), so closing the window can hide it instead */
let quitting = false

/** Light or dark everywhere: the page (via prefers-color-scheme), native menus and dialogs */
function applyTheme(): void {
  nativeTheme.themeSource = store.getSettings().theme
  win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff')
}

function createWindow(): void {
  // Where it was last time (not in capture mode: screenshots want the same size every run)
  const last = captureMode ? null : loadWindowState()
  win = new BrowserWindow({
    width: last?.width ?? 1480,
    height: last?.height ?? 920,
    ...(last?.x !== undefined ? { x: last.x, y: last.y } : {}),
    // Small on purpose: tiling window managers size windows freely, and the layout adapts down to phone-like widths
    minWidth: 360,
    minHeight: 400,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff',
    title: 'Letterwing',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' && iconPath(256) ? { icon: iconPath(256) } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: captureMode, devTools: !app.isPackaged }
  })
  if (captureMode) win.webContents.once('did-finish-load', () => void runCapture(win!))
  else
    win.once('ready-to-show', () => {
      if (last?.maximized) win?.maximize()
      win?.show()
    })
  if (!captureMode) keepWindowState(win)
  guardWindow(win)
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12' && !app.isPackaged) win?.webContents.toggleDevTools()
    // Keys typed while focus is inside the sandboxed mail frame never reach the app's own document.
    // Forward them; the renderer only acts on these when the mail frame actually has focus.
    else send('key:forward', { key: input.key, code: input.code, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift, metaKey: input.meta })
  })
  // The close button (including Hyprland's Super+Q) does what Settings → General says
  win.on('close', (e) => {
    if (quitting) return
    const action = store.getSettings().closeAction
    if (action === 'quit') return void app.quit()
    e.preventDefault()
    if (action === 'ask') return void askOnClose()
    closeAs(action)
  })
  // New-mail checks run faster while the window is on screen (see pace.ts), and at once when it comes back
  win.on('show', () => pace.setVisible(true))
  win.on('restore', () => pace.setVisible(true))
  win.on('hide', () => pace.setVisible(false))
  win.on('minimize', () => pace.setVisible(false))
  win.on('focus', () => pace.wake())
  win.webContents.on('did-start-loading', () => (rendererReady = false))
  win.on('closed', () => {
    resetBadge()
    rendererReady = false
    win = null
    pace.setVisible(false)
  })
  if (devServerUrl) win.loadURL(devServerUrl)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

/** Every window: links open in the browser, never inside the app; right-click menus for text, links and spelling */
function guardWindow(w: BrowserWindow): void {
  // Links in mail open in the system browser, never inside the app
  w.webContents.setWindowOpenHandler(({ url }) => {
    void openLink(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, url) => {
    if (url !== w.webContents.getURL()) {
      e.preventDefault()
      void openLink(url)
    }
  })
  // Text, links and spelling. Fires only where the app didn't show its own menu (it cancels the event when it does),
  // so this covers text boxes, the message editor and the inside of emails.
  w.webContents.on('context-menu', (_e, p) => {
    const items: MenuItemConstructorOptions[] = []
    const wc = w.webContents
    if (p.isEditable && p.misspelledWord) {
      for (const w of p.dictionarySuggestions.slice(0, 5)) items.push({ label: w, click: () => wc.replaceMisspelling(w) })
      if (!p.dictionarySuggestions.length) items.push({ label: 'No suggestions', enabled: false })
      items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' })
    }
    const link = /^(https?|mailto):/i.test(p.linkURL) ? p.linkURL : ''
    if (link.toLowerCase().startsWith('mailto:')) {
      const address = decodeURIComponent(link.slice(7).split('?')[0])
      items.push({ label: 'Copy email address', click: () => clipboard.writeText(address) }, { type: 'separator' })
    } else if (link) {
      items.push(
        { label: 'Open link in browser', click: () => void shell.openExternal(link) },
        { label: 'Copy link address', click: () => clipboard.writeText(link) },
        { type: 'separator' }
      )
    }
    if (p.isEditable) {
      const f = p.editFlags
      items.push(
        { label: 'Undo', role: 'undo', enabled: f.canUndo },
        { label: 'Redo', role: 'redo', enabled: f.canRedo },
        { type: 'separator' },
        { label: 'Cut', role: 'cut', enabled: f.canCut },
        { label: 'Copy', role: 'copy', enabled: f.canCopy },
        { label: 'Paste', role: 'paste', enabled: f.canPaste },
        { label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: f.canPaste },
        { type: 'separator' },
        { label: 'Select all', role: 'selectAll' }
      )
    } else if (p.selectionText.trim()) {
      const text = p.selectionText
      items.push({ label: 'Copy', click: () => clipboard.writeText(text) })
    }
    if (p.mediaType === 'image' && !link) items.push({ label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) })
    while (items.length && items[items.length - 1].type === 'separator') items.pop()
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w })
  })
}

/** A message in its own window (double-click in the list). One window per message: opening it again brings it forward. */
const popouts = new Map<string, BrowserWindow>()
function openMessageWindow(key: string): void {
  const open = popouts.get(key)
  if (open && !open.isDestroyed()) return open.focus()
  const m = db.getMessage(key)
  const w = new BrowserWindow({
    width: 980,
    height: 860,
    minWidth: 360,
    minHeight: 300,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff',
    title: m?.subject || 'Letterwing',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' && iconPath(256) ? { icon: iconPath(256) } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: captureMode, devTools: !app.isPackaged }
  })
  popouts.set(key, w)
  if (!captureMode) w.once('ready-to-show', () => w.show())
  w.on('closed', () => popouts.delete(key))
  guardWindow(w)
  w.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && !app.isPackaged) w.webContents.toggleDevTools()
  })
  if (devServerUrl) void w.loadURL(`${devServerUrl}?popout=${encodeURIComponent(key)}`)
  else void w.loadFile(join(__dirname, '../renderer/index.html'), { query: { popout: key } })
}

/** The window that made the current API call, so menus and dialogs open over it (a message window or the main one) */
const caller = new AsyncLocalStorage<BrowserWindow>()
function here(): BrowserWindow | null {
  const w = caller.getStore()
  return w && !w.isDestroyed() ? w : win
}

/** Bring the window back from the tray, minimised or closed */
function showWindow(): void {
  if (!win) createWindow()
  if (win!.isMinimized()) win!.restore()
  win!.show()
  win!.focus()
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

function account(id: string): Account {
  const a = store.getAccounts().find((x) => x.id === id)
  if (!a) throw new Error('Account not found')
  return a
}

async function withFlags(keys: string[], flags: { read?: boolean; flagged?: boolean }): Promise<void> {
  // Show it straight away; put it back if the server says no. (A later sync can't fix it: the delta only
  // brings messages that changed on the server, and this one didn't, so a failed "read" stayed read here
  // while the server kept counting it unread.)
  const before = new Map(keys.map((k) => [k, db.getMessage(k)] as const))
  db.setLocalFlags(keys, flags)
  send('mail:changed', {})
  const failed: unknown[] = []
  await Promise.all(
    groupByFolder(keys).map(async (g) => {
      try {
        await sync.connector(account(g.accountId)).setFlags(g.folderId, g.remoteIds, flags)
      } catch (e) {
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

function groupByFolder(keys: string[]): { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }[] {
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
async function reportOrMove(keys: string[], action: 'junk' | 'notJunk' | 'phish'): Promise<void> {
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
    if (db.getFolderState(acc.id, dest.id) !== null) void sync.syncAccount(acc, dest.id)
  }
}

/**
 * Move or delete: take the messages out of the list immediately, then tell the server.
 * If the server refuses, put them back and report the error.
 */
async function relocate(keys: string[], target: (accountId: string, fromFolderId: string) => string | null): Promise<void> {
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
    // Show it in the destination if that folder is synced
    if (dest && db.getFolderState(acc.id, dest) !== null) void sync.syncAccount(acc, dest)
  }
}

let tempRoot: string | null = null
async function tempFile(filename: string, content: Buffer): Promise<string> {
  tempRoot ??= await mkdtemp(join(app.getPath('temp'), 'letterwing-'))
  const dir = await mkdtemp(join(tempRoot, 'a-'))
  const path = join(dir, safeName(filename))
  await writeFile(path, content, { mode: 0o600 })
  return path
}

const safeName = (name: string): string => basename(name).replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').slice(0, 200) || 'attachment'

async function fetchAttachment(key: string, attachmentId: string): Promise<AttachmentData> {
  const m = db.getMessage(key)
  if (!m) throw new Error('That message is no longer here')
  return sync.connector(account(m.accountId)).fetchAttachment(m.folderId, m.remoteId, attachmentId)
}

async function fromPath(path: string): Promise<OutgoingAttachment> {
  const real = await attachablePath(path, app.getPath('userData'))
  const st = await stat(real)
  return { id: randomUUID(), filename: basename(path), contentType: detectMimeType(path) || 'application/octet-stream', size: st.size, source: { kind: 'file', path: real } }
}

/**
 * Attachments taken from another message (forwards, reopened drafts) are copied to temp files
 * first, so the draft keeps working after the original moves or the old draft copy is replaced.
 */
async function materialise(out: Outgoing): Promise<Outgoing> {
  const attachments = await Promise.all(
    out.attachments.map(async (a): Promise<OutgoingAttachment> => {
      if (a.source.kind === 'file') return a
      const data = await fetchAttachment(a.source.key, a.source.attachmentId)
      return { ...a, size: data.content.length, source: { kind: 'file', path: await tempFile(a.filename, data.content) } }
    })
  )
  return { ...out, attachments }
}

async function compiled(out: Outgoing, forDraft: boolean) {
  const acc = account(out.accountId)
  return {
    acc,
    msg: await compile(
      acc,
      out,
      async (a) => {
        if (a.source.kind !== 'file') throw new Error('Attachment was not prepared')
        // Temp copies of forwarded attachments live outside Letterwing's data; anything else is checked like a new attachment
        return { filename: a.filename, contentType: a.contentType, content: await readFile(await attachablePath(a.source.path, app.getPath('userData'))) }
      },
      { forDraft }
    )
  }
}

/** The phishing check, worked out fresh each time (cheap, and improves as the rules do) */
function withSecurity(body: MessageBody, m: MessageSummary | null): MessageBody {
  // Your own sent mail and drafts have nothing to check
  const role = m ? db.getFolder(m.accountId, m.folderId)?.role : undefined
  if (!m || role === 'sent' || role === 'drafts') return body
  return { ...body, security: assessMessage(body.authResults ?? [], m.from) }
}

/** Actually send: compile, hand to the account's server, then tidy up the draft and refresh Sent */
async function deliver(message: Outgoing): Promise<void> {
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
async function markAnswered(key: string, kind: 'reply' | 'forward'): Promise<void> {
  const m = db.getMessage(key)
  if (!m) return
  db.setAnswered(key, kind)
  send('mail:changed', { accountId: m.accountId, folderId: m.folderId })
  const acc = store.getAccounts().find((a) => a.id === m.accountId)
  await (acc && sync.connector(acc).markAnswered?.(m.folderId, m.remoteId, kind))?.catch((e: Error) => console.warn('[answered]', e.message))
}

/**
 * Full messages for reading offline: the newest mail without its text downloaded, a batch per sync (Settings →
 * General, "Download full messages"). Junk and Deleted are skipped; one failing message doesn't stop the rest.
 */
let prefetching = false
async function prefetchBodies(): Promise<void> {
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
        console.warn('[offline]', (e as Error).message)
      }
    }
  } finally {
    prefetching = false
  }
}

// ---------------------------------------------------------------- snooze and follow-up

/** The account's Snoozed folder, made on the server the first time */
async function snoozedFolder(acc: Account): Promise<string> {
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
let checkingReminders = false
async function checkReminders(): Promise<void> {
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
          await relocate([m.key], () => back)
          await sync.syncAccount(acc, back, true)
          const returned = db.findByMessageId(acc.id, back, r.messageId)
          if (returned) await withFlags([returned.key], { read: false })
          showNotification({ title: `⏰ Back from snooze: ${r.subject || '(no subject)'}`, body: `In ${db.getFolder(acc.id, back)?.name ?? 'your Inbox'}` }, () => {
            showWindow()
            if (returned) send('open:message', { key: returned.key })
          })
        }
        // Moved or deleted meanwhile: nothing to bring back
        db.removeReminder(r.id)
      } catch (e) {
        // Offline or the server said no: tries again at the next check
        console.warn('[snooze]', (e as Error).message)
      }
    }
  } finally {
    checkingReminders = false
  }
}

/** Wake up when the next send-later (or undo-send) message is due, instead of waiting for the 20-second check */
let wakeTimer: ReturnType<typeof setTimeout> | undefined
function wakeForScheduled(): void {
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
let flushing: Promise<void> | null = null
function flushOutbox(force = false, only?: string): Promise<void> {
  if (flushing) return flushing
  flushing = (async () => {
    let sentCount = 0
    for (const { id, message, scheduled } of outbox.due(force).filter((x) => !only || x.id === only)) {
      if (!force && !net.isOnline()) break
      try {
        await deliver(message)
        sounds.playFor('sent', message.accountId, playSound)
        outbox.remove(id)
        outbox.cleanUp(id)
        // Send later and undo-send messages went when planned: only mail that was stuck waiting is news
        if (!scheduled) sentCount++
      } catch (e) {
        outbox.failed(id, e)
      }
      send('outbox:changed', {})
    }
    if (sentCount && Notification.isSupported())
      showNotification({ title: 'Letterwing', body: sentCount === 1 ? 'A message from your Outbox was sent.' : `${sentCount} messages from your Outbox were sent.` })
  })().finally(() => (flushing = null))
  return flushing
}

async function dropServerDraft(out: Outgoing): Promise<void> {
  const d = out.serverDraft
  if (!d) return
  await sync.connector(account(out.accountId)).remove(d.folderId, [d.remoteId]).catch(() => {})
  db.removeLocal([db.messageKey(out.accountId, d.folderId, d.remoteId)])
  send('mail:changed', {})
}

/** Our keybinding text ("Ctrl+Shift+R") as an Electron accelerator, when it is one. Sequences ("G I") can't be shown. */
function accelerator(binding: string | undefined): string | undefined {
  if (!binding || /\s/.test(binding)) return undefined
  const parts = binding.split('+')
  if (binding.endsWith('++')) parts.splice(-2, 2, 'Plus')
  const key = parts[parts.length - 1]
  const named = /^(F([1-9]|1\d|2[0-4])|Enter|Delete|Insert|Backspace|Escape|Up|Down|Left|Right|Home|End|PageUp|PageDown|Tab|Space|Plus)$/
  if (!(key.length === 1 && /[A-Z0-9,./;'[\]\\=`#*!@$%^&()_~-]/.test(key)) && !named.test(key)) return undefined
  return parts.map((p) => (p === 'Meta' ? 'Super' : p)).join('+')
}

/** Right-click menus are native, so they sit above the mail frame, never run off-screen and follow the OS look */
function showMenu(items: MenuItem[], at?: { x: number; y: number }): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false
    const finish = (id: string | null) => {
      if (done) return
      done = true
      resolve(id)
    }
    const build = (list: MenuItem[]): MenuItemConstructorOptions[] =>
      list.map((m) =>
        m.type === 'separator'
          ? { type: 'separator' }
          : {
              label: m.label ?? '',
              enabled: m.enabled !== false,
              ...(m.checked !== undefined ? { type: 'checkbox' as const, checked: m.checked } : {}),
              ...(accelerator(m.shortcut) ? { accelerator: accelerator(m.shortcut), registerAccelerator: false } : {}),
              ...(m.submenu ? { submenu: build(m.submenu) } : { click: () => finish(m.id ?? null) })
            }
      )
    // Drop leading, trailing and doubled separators left by items that didn't apply
    const tidy = (list: MenuItem[]): MenuItem[] =>
      list
        .map((m) => (m.submenu ? { ...m, submenu: tidy(m.submenu) } : m))
        .filter((m, i, a) => m.type !== 'separator' || (i > 0 && i < a.length - 1 && a[i - 1].type !== 'separator'))
    const template = build(tidy(items))
    const over = here()
    if (!over || !template.length) return finish(null)
    // On some platforms the close callback runs before the click handler; give the click a moment to land
    Menu.buildFromTemplate(template).popup({ window: over, ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}), callback: () => setTimeout(() => finish(null), 150) })
  })
}

/** Re-read an account's folder list after creating, renaming or deleting a folder */
async function refreshFolders(acc: Account): Promise<void> {
  db.saveFolders(acc.id, await sync.connector(acc).listFolders())
  send('mail:changed', { accountId: acc.id })
}

/**
 * Favourites and colours follow a folder when it changes ID (IMAP renames change the path, and the paths of its
 * subfolders), and go when it's deleted. `rename` maps an old folder ID to its new one.
 */
function movePrefs(accountId: string, rename: (folderId: string) => string | null): void {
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

function editableFolder(accountId: string, folderId: string) {
  const f = db.getFolder(accountId, folderId)
  if (!f) throw new Error('That folder no longer exists.')
  if (f.role !== 'other') throw new Error(`${f.name} is a special folder and can't be renamed or deleted.`)
  return f
}

const api: Api = {
  async getSettings() {
    return store.getSettings()
  },
  async cacheInfo() {
    const size = async (p: string) => (await stat(p).catch(() => null))?.size ?? 0
    const file = db.dbFile()
    return { ...db.cacheCounts(), bytes: (await size(file)) + (await size(`${file}-wal`)), filling: sync.isFilling() }
  },
  async saveSettings(patch) {
    const s = store.saveSettings(patch)
    if (patch.theme) applyTheme()
    if (patch.syncInterval) sync.schedule(s.syncInterval)
    if (patch.keepMail) sync.keepMailChanged()
    if (patch.offlineDays) void prefetchBodies()
    if (patch.icsSubscriptions) void calendar.syncAll()
    return s
  },
  async openExternal(url) {
    await openLink(url)
  },
  showMenu: (items, at) => showMenu(items, at),
  async confirm({ message, detail, ok }) {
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
  async takePendingMailto() {
    rendererReady = true
    return pendingMailto.splice(0)
  },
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
          : await dialog.showSaveDialog(here()!, { title: 'Save as PDF', defaultPath: join(app.getPath('documents'), `${safeName(title)}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
        if (r.canceled || !r.filePath) return false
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
        await relocate(g.keys, () => folderId)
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
      if (c instanceof GraphConnector) await c.setFollowUp(m.remoteId, due).catch((e: Error) => console.warn('[follow-up]', e.message))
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
    await signInAgain(acc)
    void sync.syncAccount(acc).then(() => calendar.syncAll())
  },
  saveRule: (accountId, rule) => rules.saveRule(account(accountId), rule),
  setRuleEnabled: (accountId, id, enabled) => rules.setRuleEnabled(account(accountId), id, enabled),
  deleteRule: (accountId, id) => rules.deleteRule(account(accountId), id),
  moveRule: (accountId, id, direction) => rules.moveRule(account(accountId), id, direction),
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
    await sync.dropConnector(id)
    calendar.forget(id)
    store.saveAccounts(store.getAccounts().filter((a) => a.id !== id))
    store.setSecret(id, null)
    db.removeAccountData(id)
    movePrefs(id, () => null)
  },

  async listFolders(accountId) {
    return db.listFolders(accountId)
  },
  async listMessages(accountId, folderId, limit, before) {
    // Opening a folder that isn't synced in the background: bring it up to date now
    if (accountId && folderId !== '*inbox' && !before) sync.syncOpened(account(accountId), folderId)
    return db.listMessages(accountId, folderId, limit, before, store.getSettings().conversations)
  },
  async loadOlder(accountId, folderId) {
    return sync.loadOlder(account(accountId), folderId)
  },
  async getThread(key) {
    return db.thread(key)
  },
  async getMessage(key) {
    return db.getMessage(key)
  },
  async popOut(key) {
    openMessageWindow(key)
  },
  async composeFrom(kind, key) {
    showWindow()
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
          console.warn(`[search] ${acc.name}:`, (e as Error).message)
          failed.push(acc.name)
        }
      })
    )
    return { messages: db.search(where.q, limit, where), failed }
  },
  async getBody(key) {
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
  async moveMessages(keys, toFolderId) {
    await relocate(keys, () => toFolderId)
  },
  async deleteMessages(keys) {
    await relocate(keys, (accountId, from) => {
      const trash = db.folderByRole(accountId, 'trash')
      return !trash || trash.id === from ? null : trash.id
    })
  },
  async archiveMessages(keys) {
    await relocate(keys, (accountId) => {
      const archive = db.folderByRole(accountId, 'archive')
      if (!archive) throw new Error(`${account(accountId).name} has no Archive folder.`)
      return archive.id
    })
  },
  junkMessages: (keys) => reportOrMove(keys, 'junk'),
  notJunkMessages: (keys) => reportOrMove(keys, 'notJunk'),
  reportPhishing: (keys) => reportOrMove(keys, 'phish'),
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
        send('mail:changed', {})
        done = m.key
      }
    }
    // What's already in the inbox from them goes too
    const keys = db.inboxKeysFrom((a) => isBlocked(a, [entry])).filter((k) => k !== done)
    if (keys.length) await reportOrMove(keys, 'junk')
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
    // Graph keeps the ID; on IMAP the folder (and everything under it) has a new path
    const after = db.listFolders(accountId).find((f) => f.parentId === before.parentId && f.name === name.trim())
    if (after && after.id !== folderId) {
      // The hierarchy separator, read off a subfolder's new path ("Projects/Acme" -> "/")
      const child = db.listFolders(accountId).find((f) => f.parentId === after.id)
      const sep = child ? child.id.charAt(after.id.length) : null
      movePrefs(accountId, (id) => (id === folderId ? after.id : sep && id.startsWith(folderId + sep) ? after.id + id.slice(folderId.length) : id))
    }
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
  async saveAttachment(key, attachmentId) {
    const a = await fetchAttachment(key, attachmentId)
    const r = await dialog.showSaveDialog(here()!, { defaultPath: join(app.getPath('downloads'), safeName(a.filename)) })
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, a.content)
    await markFromInternet(r.filePath)
    return true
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
  async pickFiles() {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], title: 'Attach files' })
    return r.canceled ? [] : Promise.all(r.filePaths.map(fromPath))
  },
  async pickImage() {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose a picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] })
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
    if (out.serverDraft) db.removeLocal([db.messageKey(acc.id, out.serverDraft.folderId, out.serverDraft.remoteId)])
    if (drafts) void sync.syncAccount(acc, drafts.id)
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
      sounds.playFor('sent', message.accountId, playSound)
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

/**
 * Where a search looks: the folder it was started in (scope), and the mailbox: / in: words, turned into account ids
 * and folders. Null when they match nothing.
 */
function searchWhere(q: SearchQuery, scope: { accountId: string; folderId: string } | null): { q: SearchQuery; accountIds: string[] | null; folders: string[] | null } | null {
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

/** Letterwing's own sounds play in the main window's page */
function playSound(sound: string, volume: number): void {
  send('sound:play', { sound, volume })
}

function notifyNewMail(acc: Account, messages: MessageSummary[]): void {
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
    }
  )
}

/** Only Letterwing's own page, in a window's top frame, may call the API (not an email frame, not some other page) */
const APP_PAGE = pathToFileURL(join(__dirname, '../renderer/index.html')).href
function trusted(e: IpcMainInvokeEvent): boolean {
  const frame = e.senderFrame
  if (!frame || frame !== e.sender.mainFrame) return false
  const url = frame.url.split(/[?#]/)[0]
  return url === APP_PAGE || (!!devServerUrl && frame.url.startsWith(devServerUrl))
}

ipcMain.handle('api', async (_e, method: ApiMethod, args: unknown[]): Promise<IpcResult<unknown>> => {
  if (!trusted(_e)) return { ok: false, error: 'Not allowed' }
  try {
    const fn = api[method] as (...a: unknown[]) => Promise<unknown>
    if (typeof fn !== 'function') throw new Error(`Unknown method ${method}`)
    const from = BrowserWindow.fromWebContents(_e.sender)
    return { ok: true, value: await (from ? caller.run(from, () => fn(...args)) : fn(...args)) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
})

if (!app.requestSingleInstanceLock()) app.quit()

/**
 * Mail links (mailto:). Windows and Linux start the app with the link as an argument (a second copy hands
 * it to this one); macOS sends open-url. Links that arrive before the window has loaded wait here.
 */
const pendingMailto: MailtoRequest[] = []
let rendererReady = false
function openMailto(url: string | null): void {
  const req = url ? parseMailto(url) : null
  if (!req) return
  showWindow()
  if (rendererReady) send('compose:mailto', req)
  else pendingMailto.push(req)
}
// Launching Letterwing again (menu, dock, desktop file, a mail link) brings back the running copy
app.on('second-instance', (_e, argv) => {
  showWindow()
  openMailto(mailtoFromArgs(argv))
})
app.on('open-url', (e, url) => {
  e.preventDefault()
  if (app.isReady()) openMailto(url)
  else pendingMailto.push(...[parseMailto(url)].filter((r) => r !== null))
})
{
  const first = parseMailto(mailtoFromArgs(process.argv) ?? '')
  if (first) pendingMailto.push(first)
}

app.whenReady().then(() => {
  applyTheme()
  // After sleep or a locked screen, look for mail straight away
  powerMonitor.on('resume', () => pace.wake())
  powerMonitor.on('unlock-screen', () => pace.wake())
  // Electron's default menu owns Ctrl+R (reload), Ctrl+Q (quit on Linux), Ctrl+W and others, which would
  // swallow mail shortcuts such as Ctrl+Q "mark as read". All shortcuts go through the user's keymap instead.
  // (macOS needs a menu for copy/paste, so it keeps one there.)
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  db.openDb()
  sync.init(send, notifyNewMail)
  createWindow()
  calendar.init(send, showWindow)
  if (!captureMode)
    createTray({
      show: showWindow,
      newMessage: () => {
        showWindow()
        send('compose:new', {})
      },
      sync: () => void api.syncNow(),
      quit: () => {
        quitting = true
        app.quit()
      }
    })
  // Unread inbox mail across accounts: in the tray tooltip, and (if wanted) as a count on the app's icon
  const unread = () => {
    const n = store.getAccounts().reduce((sum, a) => sum + (db.folderByRole(a.id, 'inbox')?.unread ?? 0), 0)
    setTrayUnread(n)
    void setUnreadBadge(store.getSettings().unreadBadge ? n : 0, win).catch(() => {})
  }
  unread()
  setInterval(unread, 5_000)
  initUpdater((s) => send('update:status', s), () => store.getSettings().autoUpdate)
  sync.schedule(store.getSettings().syncInterval)
  // Calendars refresh with the mail, after it so the inbox comes first
  sync.onCycle(() => void calendar.syncAll())
  // Then, in the background, older mail in every folder back to the chosen date (Settings → General)
  sync.onCycle(() => void sync.fillCache())
  sync.onCycle(() => void prefetchBodies())
  void sync.syncAll().then(() => {
    void calendar.syncAll()
    void sync.fillCache()
    void prefetchBodies()
    // Categories on older mail (synced mail carries its own)
    for (const acc of store.getAccounts())
      void refreshCategorised(acc).then(
        (any) => any && send('mail:changed', { accountId: acc.id }),
        (e: Error) => console.warn('[categories]', e.message)
      )
  })
  // The Outbox tries again whenever the connection may be back
  setInterval(() => {
    if (outbox.count() && net.isOnline()) void flushOutbox()
  }, 20_000)
  sync.onCycle(() => void flushOutbox())
  // Send-later messages from before a restart
  wakeForScheduled()
  setInterval(() => void checkReminders(), 30_000)
  void sync.syncAll().then(() => checkReminders())
  pace.onWake(() => void flushOutbox())
  if (outbox.count()) setTimeout(() => void flushOutbox(), 5_000)
})

/** Hide to the tray (or, with no tray to come back from, minimise), minimise, or quit */
function closeAs(action: 'tray' | 'minimize' | 'quit'): void {
  if (action === 'quit') return app.quit()
  if (action === 'tray' && hasTray()) return win?.hide()
  win?.minimize()
}

let asking = false
async function askOnClose(): Promise<void> {
  if (asking || !win) return
  asking = true
  try {
    const buttons = hasTray() ? ['Keep running in the tray', 'Minimise', 'Quit Letterwing', 'Cancel'] : ['Minimise', 'Quit Letterwing', 'Cancel']
    const actions = (hasTray() ? ['tray', 'minimize', 'quit'] : ['minimize', 'quit']) as ('tray' | 'minimize' | 'quit')[]
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      message: 'Close Letterwing?',
      detail: 'While Letterwing runs, new mail and reminders keep coming. Quitting stops them until you open it again.',
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
      checkboxLabel: 'Remember my choice (change it in Settings → General)',
      noLink: true
    })
    const action = actions[r.response]
    if (!action) return
    if (r.checkboxChecked) store.saveSettings({ closeAction: action })
    closeAs(action)
  } finally {
    asking = false
  }
}

app.on('before-quit', () => (quitting = true))
// macOS: clicking the Dock icon reopens the window
app.on('activate', () => showWindow())
// Without a tray there's no way back to a hidden app, so then closing the last window quits
app.on('window-all-closed', () => {
  if (!hasTray() || store.getSettings().closeAction !== 'tray') app.quit()
})
// Opened and forwarded attachments live in temp files only while Letterwing runs
app.on('will-quit', () => {
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true })
})
