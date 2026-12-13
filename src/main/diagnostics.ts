import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { arch, release, type } from 'node:os'
import type { DiagnosticsInfo } from '@shared/types'
import * as store from './store'
import * as sync from './sync'
import * as outbox from './outbox'
import * as pending from './pending'
import { logBytes, readLogs, scrub, stamp } from './log'

/** Settings → Storage and privacy → Diagnostics: what helps find a fault, and the file to send with a bug report */

function osName(): string {
  if (process.platform === 'linux') {
    try {
      const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFileSync('/etc/os-release', 'utf8'))?.[1]
      if (pretty) return `${pretty} (Linux ${release()}, ${arch()})`
    } catch {
      // fall through
    }
  }
  return `${type()} ${release()} (${arch()})`
}

export function diagnosticsInfo(): DiagnosticsInfo {
  const statuses = new Map(sync.statuses().map((s) => [s.accountId, s]))
  return {
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    os: osName(),
    accounts: store.getAccounts().map((a) => {
      const s = statuses.get(a.id)
      return { name: a.name, kind: a.kind, state: s?.state ?? 'idle', error: s?.state === 'error' ? (s.message ?? null) : null, lastGoodSync: sync.lastGoodSync(a.id) }
    }),
    outbox: outbox.count(),
    pending: pending.summary(),
    logBytes: logBytes()
  }
}

/** One text file: the summary, then the logs. Addresses are shortened and tokens hidden, as in the log itself. */
export function diagnosticsText(info = diagnosticsInfo()): string {
  const when = (t: number | null) => (t ? stamp(new Date(t)) : 'not since Letterwing started')
  const lines = [
    `Letterwing diagnostics, ${stamp()}`,
    '',
    `Version: ${info.version} (Electron ${info.electron})`,
    `System: ${info.os}`,
    '',
    'Accounts:',
    ...info.accounts.map((a, i) => `  ${i + 1}. ${a.kind}: ${a.state}${a.error ? ` (${a.error})` : ''}; last good sync ${when(a.lastGoodSync)}`),
    ...(info.accounts.length ? [] : ['  none']),
    '',
    `Outbox: ${info.outbox} waiting`,
    `Changes not on the server yet: ${info.pending.waiting}${info.pending.lastError ? ` (last error: ${info.pending.lastError})` : ''}`,
    '',
    '---- log ----',
    readLogs() || '(empty)'
  ]
  return scrub(lines.join('\n'))
}
