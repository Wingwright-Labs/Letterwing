import { app, BrowserWindow, dialog, ipcMain, Menu, type IpcMainInvokeEvent, net, powerMonitor } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ApiMethod, IpcResult } from '@shared/api'
import * as db from './db'
import { refreshCategorised } from './categories'
import * as store from './store'
import * as sync from './sync'
import * as calendar from './calendar'
import * as pace from './pace'
import * as outbox from './outbox'
import * as pending from './pending'
import { mailtoFromArgs, parseMailto } from './mailto'
import { createTray, hasTray, setTrayUnread } from './tray'
import { setUnreadBadge } from './badge'
import { initUpdater } from './updater'
import { captureMode, devServerUrl, useProfileOverride } from './devcapture'
import { applyTheme, caller, createWindow, openMailto, openMessageWindow, mainWindow, pendingMailto, send, setQuitting, showWindow } from './windows'
import { account, removeTempFiles } from './mail'
import { checkReminders, flushOutbox, notifyNewMail, notifyRuleMail, prefetchBodies, wakeForScheduled } from './background'
import { api } from './api'
import { applyMailEncryption } from './mailCrypto'
import { log } from './log'
import { applyAutostart } from './autostart'
import { mailFilesFromArgs, openMailFilePath } from './mailFiles'

useProfileOverride()

/**
 * Where Letterwing keeps passwords and sign-in tokens. Electron picks a keyring from the desktop name
 * (KDE -> KWallet, GNOME -> GNOME Keyring) and finds none under Hyprland, Sway and other compositors.
 * Always use the freedesktop Secret Service instead: KWallet and GNOME Keyring both provide it, so the
 * same saved tokens work whichever desktop session you log into. LETTERWING_PASSWORD_STORE overrides.
 */
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store'))
  app.commandLine.appendSwitch('password-store', process.env.LETTERWING_PASSWORD_STORE || 'gnome-libsecret')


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

// Launching Letterwing again (menu, dock, desktop file, a mail link) brings back the running copy
app.on('second-instance', (_e, argv, cwd) => {
  const files = mailFilesFromArgs(argv, cwd)
  // A saved message opened from the file manager comes up in its own window, without the main one
  if (!files.length) showWindow()
  openMailto(mailtoFromArgs(argv))
  openFiles(files)
})
// macOS: a file opened with Letterwing from Finder
const waitingFiles: string[] = []
app.on('open-file', (e, path) => {
  e.preventDefault()
  if (app.isReady()) openFiles([path])
  else waitingFiles.push(path)
})
/** Saved .eml / .msg files, each in a message window */
function openFiles(paths: string[]): void {
  for (const p of paths)
    void openMailFilePath(p).then(openMessageWindow, (e: Error) => {
      log.warn('[files]', e.message)
      dialog.showErrorBox("Letterwing couldn't open that message", e.message)
    })
}
app.on('open-url', (e, url) => {
  e.preventDefault()
  if (app.isReady()) openMailto(url)
  else pendingMailto.push(...[parseMailto(url)].filter((r) => r !== null))
})
{
  const first = parseMailto(mailtoFromArgs(process.argv) ?? '')
  if (first) pendingMailto.push(first)
}

process.on('unhandledRejection', (e) => log.error('[main] unhandled:', e))

app.whenReady().then(() => {
  applyTheme()
  // After sleep or a locked screen, look for mail straight away
  powerMonitor.on('resume', () => pace.wake())
  powerMonitor.on('unlock-screen', () => pace.wake())
  // Electron's default menu owns Ctrl+R (reload), Ctrl+Q (quit on Linux), Ctrl+W and others, which would
  // swallow mail shortcuts such as Ctrl+Q "mark as read". All shortcuts go through the user's keymap instead.
  // (macOS needs a menu for copy/paste, so it keeps one there.)
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  log.info(`[start] Letterwing ${app.getVersion()} on ${process.platform} ${process.arch}, Electron ${process.versions.electron}`)
  db.openDb()
  // Before anything reads or stores message text
  applyMailEncryption()
  // An account removal that didn't finish: finish it
  const orphans = db.removeOrphans(store.getAccounts().map((a) => a.id))
  if (orphans.length) log.info('[accounts] removed data of', orphans.length, 'removed account(s)')
  sync.init(send, notifyNewMail, notifyRuleMail)
  // Moves, deletes and flag changes on their way to the server (undo window, or waiting for a connection)
  pending.init({
    connector: (accountId) => sync.connector(account(accountId)),
    known: (accountId) => store.getAccounts().some((a) => a.id === accountId),
    changed: (accountId) => send('mail:changed', { accountId }),
    error: (text) => send('mail:error', { text }),
    arrived: (accountId, folderId) => {
      if (db.getFolderState(accountId, folderId) !== null) void sync.syncAccount(account(accountId), folderId, true)
    }
  })
  createWindow()
  // Saved messages named on the command line (or double-clicked in a file manager)
  openFiles([...mailFilesFromArgs(process.argv), ...waitingFiles.splice(0)])
  // Starting with the computer: keep the login item pointing at this copy (an AppImage may have moved)
  const startAt = store.getSettings().startAtLogin
  if (startAt !== 'off' && !captureMode) void applyAutostart(startAt).catch(() => {})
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
        setQuitting()
        app.quit()
      }
    })
  // Unread inbox mail across accounts: in the tray tooltip, and (if wanted) as a count on the app's icon
  const unread = () => {
    const n = store.getAccounts().reduce((sum, a) => sum + (db.folderByRole(a.id, 'inbox')?.unread ?? 0), 0)
    setTrayUnread(n)
    void setUnreadBadge(store.getSettings().unreadBadge ? n : 0, mainWindow()).catch(() => {})
  }
  unread()
  setInterval(unread, 5_000)
  initUpdater((s) => send('update:status', s), () => store.getSettings().autoUpdate, () => store.getSettings().updateChannel === 'beta')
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
        (e: Error) => log.warn('[categories]', e.message)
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
  // Changes that waited for a connection: whenever it may be back
  sync.onCycle(() => void pending.retry())
  pace.onWake(() => void pending.retry())
  setInterval(() => {
    if (pending.count() && net.isOnline()) void pending.run()
  }, 20_000)
  if (outbox.count()) setTimeout(() => void flushOutbox(), 5_000)
})

// Moves and deletes still inside their undo window reach the server before Letterwing quits
let flushedForQuit = false
app.on('before-quit', (e) => {
  setQuitting()
  if (flushedForQuit || !pending.count()) return
  e.preventDefault()
  flushedForQuit = true
  void pending.flushForQuit().finally(() => app.quit())
})
// macOS: clicking the Dock icon reopens the window
app.on('activate', () => showWindow())
// Without a tray there's no way back to a hidden app, so then closing the last window quits
app.on('window-all-closed', () => {
  if (!hasTray() || store.getSettings().closeAction !== 'tray') app.quit()
})
// Opened and forwarded attachments live in temp files only while Letterwing runs
app.on('will-quit', () => removeTempFiles())
