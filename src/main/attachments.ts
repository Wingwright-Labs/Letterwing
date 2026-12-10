import { writeFile } from 'node:fs/promises'

/**
 * File types that run code when opened: programs, scripts, installers, shortcuts and Office add-ins on Windows,
 * plus their macOS and Linux counterparts. Letterwing never opens these with one click.
 */
const RUNNABLE = new Set(
  (
    // Windows programs, scripts, installers and shortcuts
    'exe com scr pif cpl msi msp mst msc bat cmd vbs vbe js jse wsf wsh wsc ws ps1 ps1xml ps2 psc1 psd1 psm1 hta lnk url ' +
    'inf reg scf jar appref-ms application gadget msh msh1 msh2 mshxml diagcab settingcontent-ms library-ms search-ms ' +
    'appx appxbundle msix msixbundle xll xla xlam ppam iqy slk chm hlp vb vbscript ade adp mde accde sct shb shs ' +
    // disk images and archives that Windows opens like folders, which hide what's inside from the warning
    'iso img vhd vhdx ' +
    // macOS and Linux
    'app command tool pkg mpkg dmg action workflow sh bash zsh csh ksh run bin desktop appimage deb rpm snap flatpak flatpakref py pl rb'
  ).split(/\s+/)
)

/** The extension the operating system will go by (Windows ignores trailing dots and spaces: "x.exe. " runs as .exe) */
export function extensionOf(filename: string): string {
  const name = filename.replace(/[.\s]+$/, '')
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function isRunnable(filename: string): boolean {
  return RUNNABLE.has(extensionOf(filename))
}

/**
 * Windows: mark a saved attachment as coming from the internet (Mark of the Web), as browsers do, so SmartScreen
 * and Office's Protected View treat it with the same care as a download. Nothing to do elsewhere.
 */
export async function markFromInternet(path: string): Promise<void> {
  if (process.platform !== 'win32') return
  await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
}

/**
 * A file the renderer asked to attach (picked, dropped, or kept in a draft): a real file, and never Letterwing's
 * own data (saved sign-ins, the mail cache), so a fault in the window couldn't mail those away. Its Outbox copies
 * are the exception. Returns the resolved path.
 */
export async function attachablePath(path: string, appData: string): Promise<string> {
  const { realpath, stat } = await import('node:fs/promises')
  const { isAbsolute, relative, sep } = await import('node:path')
  if (!isAbsolute(path)) throw new Error('That attachment has no full path.')
  const real = await realpath(path)
  const inside = (dir: string) => {
    const r = relative(dir, real)
    return r === '' || (!r.startsWith('..') && !isAbsolute(r))
  }
  const ownData = await realpath(appData).catch(() => appData)
  if (inside(ownData) && !inside(`${ownData}${sep}outbox`)) throw new Error("Letterwing's own data files can't be attached.")
  if (['/proc', '/sys', '/dev'].some(inside)) throw new Error("System files can't be attached.")
  if (!(await stat(real)).isFile()) throw new Error('That attachment is not a file.')
  return real
}
