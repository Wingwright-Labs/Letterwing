import { app, shell } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix } from 'node:path'
import type { TeamsApp } from '@shared/types'
import { log } from './log'

// Desktop entries are a Linux thing: their paths are always /-separated
const { join } = posix

/** A Teams meeting link (the join link in an invite), which the Teams app can open itself */
export function teamsAppLink(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || !/^teams\.(microsoft|live)\.com$/i.test(u.hostname)) return null
  if (!/^\/(l\/(meetup-join|meeting)|meet)\//i.test(u.pathname)) return null
  // Teams' own scheme: the same path and query, opened by the desktop app
  return `msteams:${u.pathname}${u.search}${u.hash}`
}

/** The parts of a Linux desktop entry (.desktop file) that matter here */
export function parseDesktopEntry(text: string): { name: string; exec: string; mimeTypes: string[]; hidden: boolean } {
  const keys: Record<string, string> = {}
  let inEntry = false
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (t.startsWith('[')) inEntry = t === '[Desktop Entry]'
    else if (inEntry) {
      const m = /^([A-Za-z0-9-]+)\s*=\s*(.*)$/.exec(t)
      if (m && !(m[1] in keys)) keys[m[1]] = m[2]
    }
  }
  return { name: keys.Name ?? '', exec: keys.Exec ?? '', mimeTypes: (keys.MimeType ?? '').split(';').filter(Boolean), hidden: keys.Hidden === 'true' }
}

/** A desktop entry's program is given the link: its Exec line has %u or %U */
export const execTakesLinks = (desktopEntry: string): boolean => /%[uU]/.test(parseDesktopEntry(desktopEntry).exec)

/**
 * An Exec line as a program and its arguments, with the link in place of %u / %U. Quoting as a shell does it
 * (launchers often use sh -c '…'); other field codes are dropped, as the spec says to.
 */
export function execArgs(exec: string, link: string): string[] {
  const words: string[] = []
  let word: string | null = null
  let quote: '"' | "'" | null = null
  for (let i = 0; i < exec.length; i++) {
    const ch = exec[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      else word += ch
    } else if (quote === '"') {
      if (ch === '"') quote = null
      else if (ch === '\\' && i + 1 < exec.length && '"`$\\'.includes(exec[i + 1])) word += exec[++i]
      else word += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      word ??= ''
    } else if (/\s/.test(ch)) {
      if (word !== null) words.push(word)
      word = null
    } else if (ch === '\\' && i + 1 < exec.length) word = (word ?? '') + exec[++i]
    else word = (word ?? '') + ch
  }
  if (word !== null) words.push(word)
  return words.flatMap((w) => {
    if (/^%[fFuUdDnNickvm]$/.test(w)) return /^%[uU]$/.test(w) ? [link] : []
    return [w.replace(/%([%uUfFdDnNickvm])/g, (_m, c: string) => (c === '%' ? '%' : c === 'u' || c === 'U' ? link : ''))]
  })
}

/** Where Linux keeps desktop entries: the user's own first */
function applicationDirs(env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  return [env.XDG_DATA_HOME || join(home, '.local/share'), ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')].filter(Boolean).map((d) => join(d, 'applications'))
}

/** Where a desktop file id may be: "vendor-app.desktop" can also be vendor/app.desktop (the XDG rules) */
export function desktopFileCandidates(id: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  const names = [id, ...[...id.matchAll(/-/g)].map((m) => `${id.slice(0, m.index)}/${id.slice(m.index! + 1)}`)]
  return applicationDirs(env, home).flatMap((d) => names.map((n) => join(d, n)))
}

async function readDesktopEntry(id: string): Promise<string | null> {
  if (!/^[\w.+-]+\.desktop$/.test(id)) return null
  for (const path of desktopFileCandidates(id)) {
    const text = await readFile(path, 'utf8').catch(() => null)
    if (text !== null) return text
  }
  return null
}

/**
 * Linux: whether the program set to open `scheme:` links is actually given the link. A launcher whose Exec has no
 * %u gets nothing, and KDE then tries to download the link itself ("Unknown protocol 'msteams'").
 */
async function linuxHandlerTakesLinks(scheme: string): Promise<boolean> {
  const id = await new Promise<string>((resolve) =>
    execFile('xdg-mime', ['query', 'default', `x-scheme-handler/${scheme}`], { timeout: 3000 }, (err, out) => resolve(err ? '' : (out.trim().split(/[;\s]/)[0] ?? '')))
  )
  const text = await readDesktopEntry(id)
  return text !== null && execTakesLinks(text)
}

/**
 * The Teams apps on this computer, to choose one per account: on Linux, every desktop entry that opens msteams:
 * links or runs Teams (people often make one launcher per Teams profile). Elsewhere there is only the one app.
 */
export async function teamsApps(): Promise<TeamsApp[]> {
  if (process.platform !== 'linux') return []
  const found = new Map<string, TeamsApp>()
  for (const dir of applicationDirs()) {
    const files = await readdir(dir).catch(() => [] as string[])
    for (const id of files.filter((f) => f.endsWith('.desktop')).sort()) {
      if (found.has(id)) continue
      const text = await readFile(join(dir, id), 'utf8').catch(() => '')
      const e = parseDesktopEntry(text)
      if (e.hidden || !e.exec) continue
      if (e.mimeTypes.includes('x-scheme-handler/msteams') || /\bteams\b|teams-for-linux/i.test(e.exec)) found.set(id, { id, name: e.name || id.replace(/\.desktop$/, ''), takesLinks: /%[uU]/.test(e.exec) })
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Start a desktop entry with a link, as the desktop would */
async function launchEntry(id: string, link: string): Promise<void> {
  const text = await readDesktopEntry(id)
  if (text === null) throw new Error(`${id} isn't installed`)
  const { exec } = parseDesktopEntry(text)
  if (!/%[uU]/.test(exec)) throw new Error(`${id} isn't given links`)
  const [cmd, ...args] = execArgs(exec, link)
  if (!cmd) throw new Error(`${id} has no program`)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** The Teams desktop app is there and can be handed a meeting link */
async function teamsAppCanOpen(): Promise<boolean> {
  if (!app.getApplicationNameForProtocol('msteams://')) return false
  // Elsewhere a registered handler is enough; on Linux, only when it's given the link (otherwise the browser)
  return process.platform !== 'linux' || (await linuxHandlerTakesLinks('msteams'))
}

/**
 * Open a web or mail link in the program that handles it. Teams meeting links follow `teamsApp` (the account's
 * choice: 'browser', or on Linux the desktop entry of one Teams app); without one they go to the Teams desktop app
 * when it's installed and can take the link, and to the browser otherwise.
 */
export async function openLink(url: string, teamsApp?: string): Promise<void> {
  if (!/^(https?|mailto):/i.test(url)) return
  const teams = teamsAppLink(url)
  if (teams && teamsApp !== 'browser') {
    try {
      if (teamsApp && process.platform === 'linux') return await launchEntry(teamsApp, teams)
      if (await teamsAppCanOpen()) return await shell.openExternal(teams)
    } catch (e) {
      // The app is gone or wouldn't open: the browser still works
      log.warn('[links] Teams app not opened:', (e as Error).message)
    }
  }
  await shell.openExternal(url)
}
