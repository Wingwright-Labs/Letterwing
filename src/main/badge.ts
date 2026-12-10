import { app, nativeImage, type BrowserWindow } from 'electron'

let shown = -1

/**
 * The unread count on Letterwing's icon in the taskbar or dock, like other mail apps.
 * macOS: the dock badge. Linux: the launcher badge where the desktop shows one (KDE Plasma, Ubuntu's dock,
 * GNOME with Dash to Dock). Windows: a small red count over the taskbar button.
 */
export async function setUnreadBadge(count: number, win: BrowserWindow | null): Promise<void> {
  if (count === shown) return
  shown = count
  if (process.platform !== 'win32') {
    app.setBadgeCount(count)
    return
  }
  if (!win || win.isDestroyed()) return
  if (!count) return win.setOverlayIcon(null, '')
  // Windows has no number badge: draw one (the page has a canvas; the main process doesn't)
  const text = count > 99 ? '99+' : String(count)
  const url = (await win.webContents.executeJavaScript(
    `(() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
      g.fillStyle = '#d93025'; g.beginPath(); g.arc(16, 16, 16, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = 'bold ${text.length > 2 ? 13 : text.length > 1 ? 17 : 20}px "Segoe UI", Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(${JSON.stringify(text)}, 16, 17); return c.toDataURL() })()`,
    true
  )) as string
  win.setOverlayIcon(nativeImage.createFromDataURL(url), `${count} unread`)
}

/** Forget what's shown, so the next update redraws (after the window is recreated) */
export function resetBadge(): void {
  shown = -1
}
