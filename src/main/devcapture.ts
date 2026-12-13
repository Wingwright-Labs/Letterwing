import type { MenuItem } from '@shared/api'
import { app, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'

/**
 * Development aid, off unless LETTERWING_CAPTURE is set: runs steps against a hidden window and
 * saves screenshots, so UI changes can be checked without clicking through by hand.
 *   LETTERWING_PROFILE=/tmp/p  LETTERWING_CAPTURE=/tmp/shots  LETTERWING_STEPS='[["js", "..."], ["shot", "name"], ["wait", 500]]'
 *   ["window", "other"] points later steps at another window the app opened (a message window); ["window", "main"] back.
 */
/** Developer aids work only in development builds, never in an installed copy */
const dev = !app.isPackaged
export const captureMode = dev && !!process.env.LETTERWING_CAPTURE

/** The page to load from the development server (electron-vite); never in an installed copy */
/**
 * Capture runs can't click native menus: with LETTERWING_MENU_PICKS ("id|id|..."), each menu instead prints its
 * items to the log and answers with the next id ("-" for none). Undefined outside capture runs.
 */
const menuPicks = captureMode ? (process.env.LETTERWING_MENU_PICKS ?? '').split('|').filter(Boolean) : []
export function captureMenuPick(items: MenuItem[]): string | null | undefined {
  if (!captureMode || !process.env.LETTERWING_MENU_PICKS) return undefined
  const list = (xs: MenuItem[], depth = 0): string[] =>
    xs.flatMap((x) => (x.type === 'separator' ? [] : [`${'  '.repeat(depth)}${x.label}${x.id ? ` [${x.id}]` : ''}${x.enabled === false ? ' (off)' : ''}`, ...list(x.submenu ?? [], depth + 1)]))
  console.log(`[menu]\n${list(items).join('\n')}`)
  const pick = menuPicks.shift()
  return !pick || pick === '-' ? null : pick
}

/** Capture runs can't click native dialogs either: a question takes the next answer from the same list ("ok" or "-") */
export function captureConfirm(message: string): boolean | undefined {
  if (!captureMode || !process.env.LETTERWING_MENU_PICKS) return undefined
  const pick = menuPicks.shift()
  console.log(`[confirm] ${message} → ${pick === 'ok' ? 'ok' : 'cancel'}`)
  return pick === 'ok'
}

export const devServerUrl = dev ? process.env.ELECTRON_RENDERER_URL : undefined

export function useProfileOverride(): void {
  if (dev && process.env.LETTERWING_PROFILE) app.setPath('userData', process.env.LETTERWING_PROFILE)
}

export async function runCapture(main: BrowserWindow): Promise<void> {
  let win = main
  const out = process.env.LETTERWING_CAPTURE!
  const steps = JSON.parse(process.env.LETTERWING_STEPS ?? '[["wait", 1500], ["shot", "main"]]') as [string, string | number | [string, string]][]
  win.setSize(1400, 860)
  await new Promise((r) => setTimeout(r, 1200))
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer gone]', d.reason))
  win.webContents.on('unresponsive', () => console.log('[renderer unresponsive]'))
  for (const [kind, arg] of steps) {
    console.log('[capture step]', kind, String(arg).slice(0, 60))
    try {
      if (kind === 'wait') await new Promise((r) => setTimeout(r, Number(arg)))
      else if (kind === 'window') win = arg === 'main' ? main : (BrowserWindow.getAllWindows().find((w) => w !== main) ?? main)
      else if (kind === 'size') {
        // "560x900": try the layout at another window size
        const [w, h] = String(arg).split('x').map(Number)
        win.setSize(w, h)
        await new Promise((r) => setTimeout(r, 600))
      }
      else if (kind === 'check') {
        // ["check", [name, body]]: the body returns true, or what went wrong (the screen tests read these lines)
        const [name, body] = arg as [string, string]
        let r: unknown
        try {
          r = await win.webContents.executeJavaScript(`(async () => { ${body.trimStart().startsWith('(async') ? `return ${body}` : body} })()`, true)
        } catch (e) {
          r = (e as Error).message
        }
        console.log(r === true ? `[check] ok ${name}` : `[check] FAIL ${name}: ${JSON.stringify(r)}`)
      } else if (kind === 'js') console.log('[capture js]', JSON.stringify(await win.webContents.executeJavaScript(String(arg), true)))
      else if (kind === 'shot') {
        // Offscreen rendering (set on the window in capture mode) hands over each painted frame
        const img = await new Promise<Electron.NativeImage | null>((resolve) => {
          const t = setTimeout(() => resolve(null), 5000)
          win.webContents.once('paint', (_e, _dirty, image) => {
            clearTimeout(t)
            resolve(image)
          })
          win.webContents.invalidate()
        })
        if (img) writeFileSync(`${out}/${arg}.png`, img.toPNG())
        else console.log('[capture error] screenshot timed out')
      }
    } catch (e) {
      console.log('[capture error]', kind, (e as Error).message)
    }
  }
  app.exit(0)
}
