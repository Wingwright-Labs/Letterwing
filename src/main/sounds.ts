import { app, BrowserWindow, dialog } from 'electron'
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Account } from '@shared/types'
import { chooseSound, SOUND_FILE, type Sound, type SoundEvent } from '@shared/sounds'
import { getAccounts, getSettings } from './store'

/** Sound files people add are copied here, so they keep working if the original moves */
export function soundsDir(): string {
  return join(app.getPath('userData'), 'sounds')
}

/** The file behind a 'file:' sound, or null for anything else (or a name that tries to leave the folder) */
export function soundFilePath(sound: Sound, dir: string): string | null {
  if (!sound.startsWith('file:')) return null
  const name = sound.slice(5)
  if (!SOUND_FILE.test(name) || name !== basename(name) || name.startsWith('.')) return null
  return join(dir, name)
}

/** A short name for the copy: the original's name (made safe) plus a few random characters */
export function copyName(original: string): string {
  // Worked out by hand: Node's extname says a file called ".wav" has no extension
  const name = basename(original)
  const ext = (name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? '').toLowerCase()
  const base = name
    .slice(0, name.length - ext.length)
    .replace(/[^A-Za-z0-9 _()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'sound'
  return `${base}-${randomBytes(3).toString('hex')}${ext}`
}

const MAX_BYTES = 3_000_000

export async function addSound(parent: BrowserWindow | undefined): Promise<string | null> {
  const opts = { title: 'Choose a sound', properties: ['openFile' as const], filters: [{ name: 'Sounds', extensions: ['wav', 'mp3', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'webm'] }] }
  const r = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
  if (r.canceled || !r.filePaths[0]) return null
  const from = r.filePaths[0]
  const st = await stat(from)
  if (!st.isFile()) throw new Error('That isn’t a file.')
  if (st.size > MAX_BYTES) throw new Error('That sound is over 3 MB. Notification sounds are usually a second or two: use a shorter clip.')
  const name = copyName(from)
  if (!SOUND_FILE.test(name)) throw new Error('Letterwing can play .wav, .mp3, .ogg, .opus, .flac, .m4a and .webm sounds.')
  await mkdir(soundsDir(), { recursive: true })
  await copyFile(from, join(soundsDir(), name))
  return `file:${name}`
}

export async function listSounds(): Promise<string[]> {
  const names = await readdir(soundsDir()).catch(() => [] as string[])
  return names.filter((n) => SOUND_FILE.test(n)).sort((a, b) => a.localeCompare(b)).map((n) => `file:${n}`)
}

export async function removeSound(sound: Sound): Promise<void> {
  const path = soundFilePath(sound, soundsDir())
  if (path) await unlink(path).catch(() => {})
}

export async function soundData(sound: Sound): Promise<Uint8Array> {
  const path = soundFilePath(sound, soundsDir())
  if (!path) throw new Error('Not a sound file')
  return new Uint8Array(await readFile(path))
}

/**
 * Work out and start the sound for an event. Returns whether the desktop should play its own sound with the
 * notification (only for 'system'), so the caller can make the notification silent otherwise.
 */
export function playFor(event: SoundEvent, account: Account | string | undefined, send: (sound: Sound, volume: number) => void, from?: string): boolean {
  const s = getSettings()
  const acc = typeof account === 'string' ? getAccounts().find((a) => a.id === account) : account
  if (!s.soundWhenFocused && BrowserWindow.getFocusedWindow()) return false
  const sound = chooseSound(event, s, acc, new Date(), from)
  if (sound === 'system') return true
  if (sound && sound !== 'none') send(sound, s.soundVolume)
  return false
}
