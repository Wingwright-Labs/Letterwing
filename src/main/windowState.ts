import { app, screen, type BrowserWindow, type Rectangle } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The main window's size, place and maximised state, kept between runs */
interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

const file = () => join(app.getPath('userData'), 'window.json')

/** What was saved, if it still fits on a screen that's connected now (a monitor may have gone) */
export function loadWindowState(): { width: number; height: number; x?: number; y?: number; maximized: boolean } | null {
  try {
    const s = JSON.parse(readFileSync(file(), 'utf8')) as WindowState
    const b = s.bounds
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width < 200 || b.height < 200) return null
    const area = screen.getDisplayMatching(b).workArea
    const overlapW = Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x)
    const overlapH = Math.min(b.y + b.height, area.y + area.height) - Math.max(b.y, area.y)
    // At least a good piece of the window must be visible, or it opens centred at the saved size instead
    const visible = overlapW >= 200 && overlapH >= 100
    return { width: b.width, height: b.height, ...(visible ? { x: b.x, y: b.y } : {}), maximized: !!s.maximized }
  } catch {
    return null
  }
}

/** Save the window's state whenever it changes (shortly after, so a drag isn't written on every pixel) */
export function keepWindowState(win: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  // getNormalBounds: the size it goes back to from maximised, so un-maximising next time works properly
  const save = () => {
    if (win.isDestroyed() || win.isMinimized()) return
    try {
      writeFileSync(file(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }))
    } catch {
      // Not worth bothering anyone about
    }
  }
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 400)
  }
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(ev as 'resize', later)
  win.on('close', () => (clearTimeout(timer), save()))
}
