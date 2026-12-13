import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Letterwing's log file (userData/logs/letterwing.log), for Settings → Storage and privacy → Diagnostics.
 * Kept small: rotated at about 1 MB, three files at most. Only what helps find a fault: which part of the app,
 * what failed and why. Never message text or subjects, and never sign-in tokens or passwords. Email addresses
 * are shortened (j***@example.com) wherever they turn up, e.g. in a server's error message.
 */

const MAX_BYTES = 1_000_000
const FILES = 3

export const logDir = (): string => join(app.getPath('userData'), 'logs')
const file = (i: number) => join(logDir(), i === 0 ? 'letterwing.log' : `letterwing.${i}.log`)

/** Local time with its offset (2026-12-13 10:15:02 +02:00), so times read as the user's own */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`
}

/** Tokens, passwords and addresses out of a line */
export function scrub(text: string): string {
  return (
    text
      // Authorization headers and token fields
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [hidden]')
      .replace(/\b(access_token|refresh_token|id_token|client_secret|password|passwd|code|code_verifier)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2[hidden]')
      // JWTs and other long opaque strings
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '[token]')
      // Addresses: first letter and the domain
      .replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '$1***@$2')
  )
}

function show(x: unknown): string {
  if (x instanceof Error) {
    const e = x as Error & { code?: string; status?: number; cause?: unknown }
    const extra = [e.code && `code ${e.code}`, e.status && `status ${e.status}`].filter(Boolean).join(', ')
    const cause = e.cause instanceof Error ? ` (cause: ${e.cause.message})` : ''
    return `${e.message}${extra ? ` [${extra}]` : ''}${cause}`
  }
  if (typeof x === 'string') return x
  try {
    return JSON.stringify(x)
  } catch {
    return String(x)
  }
}

function rotate(): void {
  try {
    if (!existsSync(file(0)) || statSync(file(0)).size < MAX_BYTES) return
    rmSync(file(FILES - 1), { force: true })
    for (let i = FILES - 2; i >= 0; i--) if (existsSync(file(i))) renameSync(file(i), file(i + 1))
  } catch {
    // A log that can't rotate mustn't stop the app
  }
}

function write(level: 'INFO' | 'WARN' | 'ERROR', parts: unknown[]): void {
  const text = scrub(parts.map(show).join(' ')).replace(/\r?\n/g, ' ⏎ ')
  try {
    mkdirSync(logDir(), { recursive: true })
    rotate()
    appendFileSync(file(0), `${stamp()} ${level.padEnd(5)} ${text}\n`, { mode: 0o600 })
  } catch {
    // No disk space or no access: still shown on the console below
  }
  const out = level === 'ERROR' ? console.error : level === 'WARN' ? console.warn : console.log
  if (!app.isPackaged || process.env.LETTERWING_CAPTURE) out(text)
}

export const log = {
  info: (...parts: unknown[]) => write('INFO', parts),
  warn: (...parts: unknown[]) => write('WARN', parts),
  error: (...parts: unknown[]) => write('ERROR', parts)
}

/** The log files' text, oldest first (for Save diagnostics) */
export function readLogs(): string {
  const out: string[] = []
  for (let i = FILES - 1; i >= 0; i--) {
    try {
      if (existsSync(file(i))) out.push(readFileSync(file(i), 'utf8'))
    } catch {
      // skip a file that can't be read
    }
  }
  return out.join('')
}

/** How much the log files take on disk */
export function logBytes(): number {
  let n = 0
  for (let i = 0; i < FILES; i++) {
    try {
      if (existsSync(file(i))) n += statSync(file(i)).size
    } catch {
      // ignore
    }
  }
  return n
}
