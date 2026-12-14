import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MessageBody, MessageSummary } from '@shared/types'
import type { MailConnector } from './connectors/types'
import * as activity from './activity'
import * as db from './db'
import { isConnectionError } from './outbox'
import { log } from './log'

/**
 * Moves, deletes and flag changes on their way to the server.
 *
 * A move or delete shows at once but reaches the server only after UNDO_MS, so Undo can take it back without
 * the server ever seeing it. Without a connection, the change waits here (pending.json, so it survives a
 * restart) and is tried again until the connection is back, instead of being put back with an error. If the
 * server refuses it (not a connection problem), it is put back and the reason shown.
 */

/** How long Undo stays possible before the server is told */
export const UNDO_MS = 8_000

export type ReportAction = 'junk' | 'notJunk' | 'phish'
type Flags = { read?: boolean; flagged?: boolean }

/** Where a folder's messages go: `dest` null deletes them; `report` reports them to the provider's filter first */
export interface Plan {
  dest: string | null
  report?: ReportAction
  /** For Mail history: what did it ('you' when absent) */
  cause?: string
}

interface Entry {
  id: string
  /** Entries made by one action, undone together */
  batch: string
  kind: 'move' | 'flags'
  accountId: string
  folderId: string
  keys: string[]
  remoteIds: string[]
  dest?: string | null
  report?: ReportAction
  cause?: string
  flags?: Flags
  /** flags: what each message had, to put back if the server refuses */
  before?: { key: string; unread: boolean; flagged: boolean }[]
  /** move: the messages, to put back on Undo or a refusal (their text is kept in memory only, never on disk) */
  removed?: MessageSummary[]
  /** Not before this (the undo window) */
  notBefore: number
  /** After a failed try: not again before this */
  nextAt: number
  attempts: number
  error?: string
}

export interface Hooks {
  connector(accountId: string): MailConnector
  /** The account still exists */
  known(accountId: string): boolean
  changed(accountId: string): void
  /** The server refused a change, which was put back */
  error(text: string): void
  /** Messages arrived in this folder on the server */
  arrived(accountId: string, folderId: string): void
}

let hooks: Hooks | null = null
let items: Entry[] | null = null
const bodies = new Map<string, MessageBody[]>()
const busy = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let running: Promise<void> | null = null

const dir = () => app.getPath('userData')
const file = () => join(dir(), 'pending.json')

function load(): Entry[] {
  if (items) return items
  try {
    items = JSON.parse(readFileSync(file(), 'utf8')) as Entry[]
  } catch {
    items = []
  }
  // A sync mustn't bring them back, or undo their flags, while they wait
  for (const e of items) {
    if (e.kind === 'move') db.hide(e.keys)
    else if (e.flags) db.holdFlags(e.keys, e.flags)
  }
  return items
}

function save(): void {
  mkdirSync(dir(), { recursive: true })
  writeFileSync(file() + '.tmp', JSON.stringify(load(), null, 2), { mode: 0o600 })
  renameSync(file() + '.tmp', file())
}

export function init(h: Hooks): void {
  hooks = h
  load()
  schedule()
}

/** For tests: no more timers */
export function stop(): void {
  clearTimeout(timer)
  hooks = null
}

/** For tests: read pending.json again, as after a restart */
export function reload(): void {
  items = null
  bodies.clear()
  busy.clear()
}

export function count(): number {
  return load().length
}

/** What Diagnostics shows: how many changes wait, and the last error among them */
export function summary(): { waiting: number; lastError: string | null } {
  const list = load()
  return { waiting: list.length, lastError: list.find((e) => e.error)?.error ?? null }
}

function groups(keys: string[]): { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }[] {
  const out = new Map<string, { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }>()
  for (const k of keys) {
    const m = db.getMessage(k)
    if (!m) continue
    const id = `${m.accountId}\u0000${m.folderId}`
    const g = out.get(id) ?? { accountId: m.accountId, folderId: m.folderId, keys: [], remoteIds: [] }
    g.keys.push(k)
    g.remoteIds.push(m.remoteId)
    out.set(id, g)
  }
  return [...out.values()]
}

/**
 * Move, delete or report messages: they leave the list now and the server is told after `delay`.
 * `plan` says where each folder's messages go ('skip' leaves them; it may throw, before anything changes).
 * Returns the id to undo it with, or null if nothing changed.
 */
export function defer(keys: string[], plan: (accountId: string, folderId: string) => Plan | 'skip', delay = UNDO_MS): string | null {
  const planned = groups(keys).flatMap((g) => {
    const p = plan(g.accountId, g.folderId)
    return p === 'skip' || p.dest === g.folderId ? [] : [{ g, p }]
  })
  if (!planned.length) return null
  const batch = randomUUID()
  const now = Date.now()
  for (const { g, p } of planned) {
    const removed = db.removeLocal(g.keys)
    db.hide(g.keys)
    const id = randomUUID()
    bodies.set(id, removed.flatMap((r) => (r.body ? [r.body] : [])))
    load().push({
      id,
      batch,
      kind: 'move',
      accountId: g.accountId,
      folderId: g.folderId,
      keys: g.keys,
      remoteIds: g.remoteIds,
      dest: p.dest,
      ...(p.report ? { report: p.report } : {}),
      ...(p.cause ? { cause: p.cause } : {}),
      removed: removed.map((r) => r.message),
      notBefore: now + delay,
      nextAt: 0,
      attempts: 0
    })
    hooks?.changed(g.accountId)
  }
  save()
  schedule()
  return batch
}

/** Undo: put the messages back if the server hasn't been told yet. False when it's too late. */
export function undo(batch: string): boolean {
  const list = load()
  const mine = list.filter((e) => e.batch === batch && !busy.has(e.id))
  if (!mine.length) return false
  for (const e of mine) {
    putBack(e)
    list.splice(list.indexOf(e), 1)
  }
  save()
  return true
}

function putBack(e: Entry): void {
  if (e.kind === 'move') {
    db.unhide(e.keys)
    const text = new Map((bodies.get(e.id) ?? []).map((b) => [b.key, b]))
    db.restoreLocal((e.removed ?? []).map((message) => ({ message, body: text.get(message.key) ?? null })))
  } else {
    db.releaseFlags(e.keys)
    for (const b of e.before ?? []) db.setLocalFlags([b.key], { read: e.flags?.read === undefined ? undefined : !b.unread, flagged: e.flags?.flagged === undefined ? undefined : b.flagged })
  }
  bodies.delete(e.id)
  hooks?.changed(e.accountId)
}

/** Flag changes that couldn't reach the server (no connection): kept here and sent when it's back */
export function queueFlags(g: { accountId: string; folderId: string; keys: string[]; remoteIds: string[] }, flags: Flags, before: Map<string, MessageSummary | null>, error: unknown): void {
  db.holdFlags(g.keys, flags)
  load().push({
    id: randomUUID(),
    batch: randomUUID(),
    kind: 'flags',
    accountId: g.accountId,
    folderId: g.folderId,
    keys: g.keys,
    remoteIds: g.remoteIds,
    flags,
    before: g.keys.flatMap((key) => {
      const m = before.get(key)
      return m ? [{ key, unread: m.unread, flagged: m.flagged }] : []
    }),
    notBefore: 0,
    nextAt: Date.now() + backoff(1),
    attempts: 1,
    error: (error as Error)?.message ?? String(error)
  })
  save()
  schedule()
}

/**
 * A newer change to the same flags of these messages: the queued one mustn't arrive after it and undo it.
 * (Each message's queued change is dropped for the flags the new one sets.)
 */
export function supersedeFlags(keys: string[], flags: Flags): void {
  const list = load()
  const set = new Set(keys)
  let changed = false
  for (const e of [...list]) {
    if (e.kind !== 'flags' || busy.has(e.id) || !e.keys.some((k) => set.has(k))) continue
    const left: Flags = { ...e.flags }
    if (flags.read !== undefined) delete left.read
    if (flags.flagged !== undefined) delete left.flagged
    if (left.read !== undefined || left.flagged !== undefined) continue
    const keep = e.keys.map((k, i) => [k, e.remoteIds[i]] as const).filter(([k]) => !set.has(k))
    db.releaseFlags(e.keys.filter((k) => set.has(k)))
    e.keys = keep.map(([k]) => k)
    e.remoteIds = keep.map(([, r]) => r)
    e.before = e.before?.filter((b) => !set.has(b.key))
    if (!e.keys.length) list.splice(list.indexOf(e), 1)
    changed = true
  }
  if (changed) save()
}

/** 30 s, 1, 2, 4... up to 15 minutes */
const backoff = (attempts: number) => Math.min(15 * 60_000, 30_000 * 2 ** (attempts - 1))

async function perform(e: Entry): Promise<void> {
  const c = hooks!.connector(e.accountId)
  if (e.kind === 'flags') return c.setFlags(e.folderId, e.remoteIds, e.flags ?? {})
  if (e.dest === null || e.dest === undefined) return c.remove(e.folderId, e.remoteIds)
  const reported = e.report && c.report ? await c.report(e.folderId, e.remoteIds, e.report) : false
  if (!reported) await c.move(e.folderId, e.remoteIds, e.dest)
}

/** Done on the server: into Mail history (an undone change never gets here) */
function history(e: Entry): void {
  const cause = e.cause ?? 'you'
  if (e.kind === 'move') {
    const to = e.dest ?? null
    const action = activity.moveAction(e.accountId, to, e.report)
    return activity.record((e.removed ?? []).map((m) => ({ m, action, to, cause })))
  }
  const actions = activity.flagActions(e.flags ?? {})
  activity.record(e.keys.flatMap((k) => db.getMessage(k) ?? []).flatMap((m) => actions.map((action) => ({ m, action, cause }))))
}

function verb(e: Entry): string {
  if (e.kind === 'flags') return e.flags?.read !== undefined ? `mark as ${e.flags.read ? 'read' : 'unread'}` : e.flags?.flagged ? 'flag' : 'unflag'
  if (e.report === 'phish') return 'report phishing'
  if (e.report === 'junk') return 'move to Junk'
  if (e.dest === null) return 'delete'
  return 'move'
}

/**
 * Tell the server about what's due, oldest first. An account without a connection keeps its changes, in
 * order, for the next try. `now` true also sends changes still inside their undo window (quitting).
 */
export function run(now = false): Promise<void> {
  if (running) return running.then(() => (now ? run(true) : undefined))
  running = (async () => {
    const offline = new Set<string>()
    for (const e of [...load()]) {
      const t = Date.now()
      if (offline.has(e.accountId) || busy.has(e.id) || !load().includes(e)) continue
      if (!hooks?.known(e.accountId)) {
        // The account was removed: so was its mail
        load().splice(load().indexOf(e), 1)
        save()
        continue
      }
      if ((!now && e.notBefore > t) || e.nextAt > t) {
        // A later change of this account mustn't overtake it
        offline.add(e.accountId)
        continue
      }
      busy.add(e.id)
      try {
        await perform(e)
        load().splice(load().indexOf(e), 1)
        if (e.kind === 'move') db.unhide(e.keys)
        else db.releaseFlags(e.keys)
        bodies.delete(e.id)
        save()
        history(e)
        if (e.kind === 'move' && e.dest) hooks?.arrived(e.accountId, e.dest)
      } catch (err) {
        if (isConnectionError(err)) {
          if (e.attempts === 0) log.info(`[pending] ${verb(e)} waits for a connection:`, err)
          e.attempts++
          e.nextAt = Date.now() + backoff(e.attempts)
          e.error = (err as Error)?.message ?? String(err)
          offline.add(e.accountId)
        } else {
          log.warn(`[pending] ${verb(e)} refused by the server, put back:`, err)
          putBack(e)
          load().splice(load().indexOf(e), 1)
          const n = e.keys.length
          hooks?.error(`Couldn't ${verb(e)} ${n === 1 ? 'a message' : `${n} messages`}: ${(err as Error)?.message ?? String(err)}. ${e.kind === 'move' ? (n === 1 ? "It's back where it was." : "They're back where they were.") : ''}`.trim())
        }
        save()
      } finally {
        busy.delete(e.id)
      }
    }
  })().finally(() => {
    running = null
    schedule()
  })
  return running
}

/** Wake up when the next change is due */
function schedule(): void {
  clearTimeout(timer)
  if (!hooks) return
  const times = load().map((e) => Math.max(e.notBefore, e.nextAt))
  if (!times.length) return
  const wait = Math.max(200, Math.min(...times) - Date.now() + 50)
  timer = setTimeout(() => void run(), Math.min(wait, 2 ** 31 - 1))
}

/**
 * When the connection may be back (a sync, waking up): try what waits for it now, without its back-off.
 * Changes still inside their undo window keep it.
 */
export function retry(): Promise<void> {
  for (const e of load()) e.nextAt = 0
  return run()
}

/** Quitting: changes still inside their undo window go now (those waiting for a connection stay for next time) */
export function flushForQuit(timeoutMs = 5_000): Promise<void> {
  if (!load().some((e) => e.notBefore > Date.now())) return Promise.resolve()
  return Promise.race([run(true), new Promise<void>((r) => setTimeout(r, timeoutMs))])
}
