import { app, BrowserWindow, clipboard, dialog, Menu, nativeTheme, shell, type MenuItemConstructorOptions } from 'electron'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { MenuItem } from '@shared/api'
import type { Outgoing } from '@shared/types'
import * as db from './db'
import * as store from './store'
import * as pace from './pace'
import { parseMailto, type MailtoRequest } from './mailto'
import { hasTray, iconPath } from './tray'
import { resetBadge } from './badge'
import { keepWindowState, loadWindowState } from './windowState'
import { openLink } from './links'
import { captureMode, devServerUrl, runCapture, captureMenuPick } from './devcapture'
import { log } from './log'
import { startedHidden } from './autostart'
import { fileMessage, isFileKey } from './mailFiles'
import { ZOOM_STEPS } from '@shared/zoom'

/** The main window, message windows, native menus, mail links and closing */

let win: BrowserWindow | null = null
/** The main window has been on screen (a later window, after closing it, always shows) */
let shownOnce = false
/** The main window, when it's open */
export const mainWindow = (): BrowserWindow | null => win
/** True once the user really quits (tray menu, Cmd+Q), so closing the window can hide it instead */
export let quitting = false
export function setQuitting(): void {
  quitting = true
}

/** Light or dark everywhere: the page (via prefers-color-scheme), native menus and dialogs */
export function applyTheme(): void {
  nativeTheme.themeSource = store.getSettings().theme
  win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff')
}

export function createWindow(): void {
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
  win.webContents.on('render-process-gone', (_e, d) => log.error('[window] the page stopped:', d.reason, `exit code ${d.exitCode}`))
  win.webContents.on('unresponsive', () => log.warn('[window] the page stopped responding'))
  if (captureMode) win.webContents.once('did-finish-load', () => void runCapture(win!))
  else
    win.once('ready-to-show', () => {
      // Started with the computer "in the tray": stay hidden until opened from there (no tray: start minimised)
      if (startedHidden() && !shownOnce) {
        if (!hasTray()) {
          win?.showInactive()
          win?.minimize()
        }
        return
      }
      if (last?.maximized) win?.maximize()
      win?.show()
    })
  win.once('show', () => (shownOnce = true))
  keepZoom(win)
  if (!captureMode) keepWindowState(win)
  guardWindow(win)
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12' && !app.isPackaged) win?.webContents.toggleDevTools()
    else if (zoomKey(input)) _e.preventDefault()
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

/**
 * Zoom (Settings → Appearance, or Ctrl + / Ctrl − / Ctrl 0 in any Letterwing window): the same for every window,
 * kept between runs.
 */
function keepZoom(w: BrowserWindow): void {
  w.webContents.on('did-finish-load', () => w.webContents.setZoomFactor(store.getSettings().zoom / 100))
}
export function applyZoom(): void {
  const factor = store.getSettings().zoom / 100
  for (const w of [win, ...popouts.values(), ...composeWindows]) if (w && !w.isDestroyed()) w.webContents.setZoomFactor(factor)
}
/** Ctrl and plus, minus or 0: changes the zoom and says so; true when it was one of those */
function zoomKey(input: Electron.Input): boolean {
  if (!(input.control || input.meta) || input.alt) return false
  const now = store.getSettings().zoom
  let next: number
  if (input.key === '=' || input.key === '+') next = ZOOM_STEPS.find((z) => z > now) ?? now
  else if (input.key === '-' || input.key === '_') next = [...ZOOM_STEPS].reverse().find((z) => z < now) ?? now
  else if (input.key === '0' && !input.shift) next = 100
  else return false
  if (next !== now) {
    store.saveSettings({ zoom: next })
    applyZoom()
  }
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('zoom:changed', { zoom: next })
  return true
}

/** Every window: links open in the browser, never inside the app; right-click menus for text, links and spelling */
export function guardWindow(w: BrowserWindow): void {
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
export const popouts = new Map<string, BrowserWindow>()
export function openMessageWindow(key: string): void {
  const open = popouts.get(key)
  if (open && !open.isDestroyed()) return open.focus()
  const m = isFileKey(key) ? fileMessage(key)?.summary : db.getMessage(key)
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
  w.on('closed', () => popouts.get(key) === w && popouts.delete(key))
  guardWindow(w)
  keepZoom(w)
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12' && !app.isPackaged) w.webContents.toggleDevTools()
    else if (zoomKey(input)) e.preventDefault()
  })
  if (devServerUrl) void w.loadURL(`${devServerUrl}?popout=${encodeURIComponent(key)}`)
  else void w.loadFile(join(__dirname, '../renderer/index.html'), { query: { popout: key } })
}

/** Mail being written in windows of their own, by the id in the window's address */
const composeSeeds = new Map<string, Outgoing>()
const composeWindows = new Set<BrowserWindow>()
/** A writing window held up quitting to save its draft: quit again once it has closed */
let quitHeld = false

export function composeSeed(id: string): Outgoing | null {
  return composeSeeds.get(id) ?? null
}

/** Write a mail in a window of its own (Settings → Writing, or Pop out in the editor) */
export function openComposeWindow(out: Outgoing): void {
  const w = new BrowserWindow({
    width: 900,
    height: 820,
    minWidth: 420,
    minHeight: 360,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff',
    title: out.subject || 'New message',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' && iconPath(256) ? { icon: iconPath(256) } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: captureMode, devTools: !app.isPackaged }
  })
  if (!captureMode) w.once('ready-to-show', () => w.show())
  guardWindow(w)
  keepZoom(w)
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12' && !app.isPackaged) w.webContents.toggleDevTools()
    else if (zoomKey(input)) e.preventDefault()
  })
  writeIn(w, out)
}

/**
 * Reply, forward or resend from a message window: the mail is written in that window, which becomes a writing
 * window (opening the message again gives it a new window).
 */
export function composeInMessageWindow(w: BrowserWindow, out: Outgoing): boolean {
  const key = [...popouts].find(([, x]) => x === w)?.[0]
  if (key === undefined) return false
  popouts.delete(key)
  w.setTitle(out.subject || 'New message')
  writeIn(w, out)
  return true
}

/** Load the editor for this mail into the window */
function writeIn(w: BrowserWindow, out: Outgoing): void {
  const id = randomUUID()
  composeSeeds.set(id, out)
  composeWindows.add(w)
  // Closing with unsaved changes: the page saves the draft first and closes itself after
  w.webContents.on('will-prevent-unload', () => {
    if (quitting) quitHeld = true
  })
  w.on('closed', () => {
    composeSeeds.delete(id)
    composeWindows.delete(w)
    if (quitHeld && ![...composeWindows].length) {
      quitHeld = false
      app.quit()
    }
  })
  if (devServerUrl) void w.loadURL(`${devServerUrl}?compose=${id}`)
  else void w.loadFile(join(__dirname, '../renderer/index.html'), { query: { compose: id } })
}

/**
 * A PDF attachment in a window of its own, in Chromium's PDF viewer. It has its own in-memory session and no
 * access to Letterwing: links in the PDF open in the browser, as links in mail do.
 */
export function openPdfWindow(path: string, filename: string): void {
  const w = new BrowserWindow({
    width: 900,
    height: 1000,
    minWidth: 360,
    minHeight: 300,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#ffffff',
    title: `${filename} · Letterwing`,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' && iconPath(256) ? { icon: iconPath(256) } : {}),
    webPreferences: { plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'letterwing-preview', spellcheck: false, offscreen: captureMode, devTools: !app.isPackaged }
  })
  const url = pathToFileURL(path).href
  w.webContents.setWindowOpenHandler(({ url }) => {
    void openLink(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, to) => {
    if (to.split('#')[0] === url) return
    e.preventDefault()
    void openLink(to)
  })
  // The viewer keeps its title as the file's name
  w.on('page-title-updated', (e) => e.preventDefault())
  w.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'Escape' || ((input.control || input.meta) && input.key.toLowerCase() === 'w')) {
      e.preventDefault()
      w.close()
    }
  })
  if (!captureMode) w.once('ready-to-show', () => w.show())
  previews.add(w)
  w.on('closed', () => previews.delete(w))
  void w.loadURL(url)
}
/** Open PDF windows (the screen tests look at them) */
export const previews = new Set<BrowserWindow>()

/** The window that made the current API call, so menus and dialogs open over it (a message window or the main one) */
export const caller = new AsyncLocalStorage<BrowserWindow>()
export function here(): BrowserWindow | null {
  const w = caller.getStore()
  return w && !w.isDestroyed() ? w : win
}

/** Bring the window back from the tray, minimised or closed */
export function showWindow(): void {
  if (!win) createWindow()
  if (win!.isMinimized()) win!.restore()
  win!.show()
  win!.focus()
}

export function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** Our keybinding text ("Ctrl+Shift+R") as an Electron accelerator, when it is one. Sequences ("G I") can't be shown. */
export function accelerator(binding: string | undefined): string | undefined {
  if (!binding || /\s/.test(binding)) return undefined
  const parts = binding.split('+')
  if (binding.endsWith('++')) parts.splice(-2, 2, 'Plus')
  const key = parts[parts.length - 1]
  const named = /^(F([1-9]|1\d|2[0-4])|Enter|Delete|Insert|Backspace|Escape|Up|Down|Left|Right|Home|End|PageUp|PageDown|Tab|Space|Plus)$/
  if (!(key.length === 1 && /[A-Z0-9,./;'[\]\\=`#*!@$%^&()_~-]/.test(key)) && !named.test(key)) return undefined
  return parts.map((p) => (p === 'Meta' ? 'Super' : p)).join('+')
}

/** Right-click menus are native, so they sit above the mail frame, never run off-screen and follow the OS look */
export function showMenu(items: MenuItem[], at?: { x: number; y: number }): Promise<string | null> {
  const picked = captureMenuPick(items)
  if (picked !== undefined) return Promise.resolve(picked)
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

/**
 * Mail links (mailto:). Windows and Linux start the app with the link as an argument (a second copy hands
 * it to this one); macOS sends open-url. Links that arrive before the window has loaded wait here.
 */
export const pendingMailto: MailtoRequest[] = []
export let rendererReady = false
/** The page has loaded: links from now on go straight to it; these waited */
export function takePendingMailto(): MailtoRequest[] {
  rendererReady = true
  return pendingMailto.splice(0)
}
export function openMailto(url: string | null): void {
  const req = url ? parseMailto(url) : null
  if (!req) return
  showWindow()
  if (rendererReady) send('compose:mailto', req)
  else pendingMailto.push(req)
}

/** Hide to the tray (or, with no tray to come back from, minimise), minimise, or quit */
export function closeAs(action: 'tray' | 'minimize' | 'quit'): void {
  if (action === 'quit') return app.quit()
  if (action === 'tray' && hasTray()) return win?.hide()
  win?.minimize()
}

export let asking = false
export async function askOnClose(): Promise<void> {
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
