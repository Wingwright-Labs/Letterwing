import { app } from 'electron'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Settings } from '@shared/types'
import { log } from './log'

/**
 * Start Letterwing when you log in (Settings → General), optionally straight to the tray.
 * Windows and macOS have this built in; on Linux it's a .desktop file in ~/.config/autostart, the
 * freedesktop way that KDE, GNOME, Xfce and others follow (Hyprland and Sway users start apps from their own config).
 */

/** Started by the login item with "start hidden": no window until you open it from the tray */
export const HIDDEN_ARG = '--hidden'
export const startedHidden = (argv = process.argv): boolean => argv.includes(HIDDEN_ARG)

/** The .desktop file's text; exported for the tests */
export function autostartEntry(exec: string, hidden: boolean): string {
  // The Exec key quotes arguments that contain spaces or special characters (Desktop Entry spec, "The Exec key")
  const quoted = /[\s"'\\$`]/.test(exec) ? `"${exec.replace(/(["`$\\])/g, '\\$1')}"` : exec
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Letterwing',
    'Comment=Mail and calendar',
    `Exec=${quoted}${hidden ? ` ${HIDDEN_ARG}` : ''}`,
    'Icon=letterwing',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
}

const linuxFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'letterwing.desktop')

/** Makes the login item match the setting. Only for an installed copy: a development build never adds itself. */
export async function applyAutostart(choice: Settings['startAtLogin']): Promise<void> {
  if (!app.isPackaged) return
  try {
    if (process.platform === 'linux') {
      const file = linuxFile()
      if (choice === 'off') return void (await rm(file, { force: true }))
      // An AppImage runs from a temporary mount: start the .AppImage file itself
      const exec = process.env.APPIMAGE || process.execPath
      await mkdir(join(file, '..'), { recursive: true })
      await writeFile(file, autostartEntry(exec, choice === 'tray'))
    } else {
      // The portable Windows copy unpacks itself to a temporary folder each time: start the .exe that was downloaded
      const path = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
      // Clear both forms first, so switching between "open" and "to the tray" never leaves the other behind
      for (const args of [[], [HIDDEN_ARG]]) app.setLoginItemSettings({ openAtLogin: false, path, args })
      if (choice !== 'off') app.setLoginItemSettings({ openAtLogin: true, path, args: choice === 'tray' ? [HIDDEN_ARG] : [] })
    }
  } catch (e) {
    log.warn('[autostart]', (e as Error).message)
    throw new Error(`Couldn't change starting with the computer: ${(e as Error).message}`)
  }
}
