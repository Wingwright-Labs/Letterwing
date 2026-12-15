import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import type { ActivityAction, ActivityEntry, ActivityFilter, Address, CalendarEvent, CalendarInfo, Contact, Folder, FolderRole, MessageBody, MessageSummary } from '@shared/types'
import type { SearchQuery } from '@shared/search'
import type { RemoteEvent } from './ical'
import type { FolderSync, RemoteSummary } from './connectors/types'
import { dataDir } from './store'

/**
 * Local cache of folders, message headers and bodies. The UI only ever reads
 * from here, so it stays fast and works offline; the sync engine fills it.
 * Search uses an FTS5 index over subject, sender, recipients and body text.
 */
let db: DatabaseSync
let dbPath = ''
/** The database file, for its size in Settings */
export const dbFile = (): string => dbPath

const SCHEMA_VERSION = 9

export function openDb(path = join(dataDir(), 'mail.db')): void {
  db = new DatabaseSync(path)
  dbPath = path
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS folders (
      account_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, parent_id TEXT,
      role TEXT NOT NULL, unread INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
      sync_state TEXT,
      PRIMARY KEY (account_id, id)
    );
    CREATE TABLE IF NOT EXISTS messages (
      key TEXT PRIMARY KEY, account_id TEXT NOT NULL, folder_id TEXT NOT NULL, remote_id TEXT NOT NULL,
      subject TEXT NOT NULL, from_json TEXT, to_json TEXT NOT NULL, date INTEGER NOT NULL,
      preview TEXT NOT NULL, unread INTEGER NOT NULL, flagged INTEGER NOT NULL, has_attachments INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_folder_date ON messages (account_id, folder_id, date DESC);
    CREATE INDEX IF NOT EXISTS messages_date ON messages (date DESC);
    CREATE TABLE IF NOT EXISTS bodies (key TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, account_id TEXT NOT NULL, folder_id TEXT NOT NULL, message_id TEXT NOT NULL,
      subject TEXT NOT NULL, due INTEGER NOT NULL, back_to TEXT
    );
    CREATE TABLE IF NOT EXISTS smime_certs (address TEXT PRIMARY KEY, pem TEXT NOT NULL, not_after INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(key UNINDEXED, subject, people, body, tokenize = 'unicode61 remove_diacritics 2');
  `)
  migrate()
}

function migrate(): void {
  const version = (db.prepare('PRAGMA user_version').get() as Row).user_version as number
  if (version < 2) {
    // v2: conversations and address autocomplete. Connector sync states changed too, so resync everything.
    const cols = (db.prepare('PRAGMA table_info(messages)').all() as Row[]).map((c) => c.name)
    if (!cols.includes('message_id')) db.exec("ALTER TABLE messages ADD COLUMN message_id TEXT NOT NULL DEFAULT ''")
    if (!cols.includes('thread_id')) db.exec("ALTER TABLE messages ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''")
    db.exec(`
      CREATE INDEX IF NOT EXISTS messages_thread ON messages (account_id, thread_id, date);
      CREATE INDEX IF NOT EXISTS messages_folder_thread ON messages (account_id, folder_id, thread_id, date);
      CREATE TABLE IF NOT EXISTS contacts (address TEXT PRIMARY KEY, name TEXT NOT NULL, score REAL NOT NULL, last INTEGER NOT NULL);
      UPDATE folders SET sync_state = NULL;
    `)
  }
  if (version < 4) {
    // v4: Microsoft 365 folders could hold messages blanked by partial delta entries (no subject, sender
    // or real date). Their sync state is JSON ({"delta":...}); clearing it reloads those folders cleanly.
    db.exec(`UPDATE folders SET sync_state = NULL WHERE sync_state LIKE '{%'`)
  }
  if (version < 3) {
    // v3: calendars. Events are cached per occurrence for the synced window.
    db.exec(`
      CREATE TABLE IF NOT EXISTS calendars (
        account_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL,
        read_only INTEGER NOT NULL, is_default INTEGER NOT NULL, synced_from INTEGER, synced_to INTEGER,
        PRIMARY KEY (account_id, id)
      );
      CREATE TABLE IF NOT EXISTS events (
        key TEXT PRIMARY KEY, account_id TEXT NOT NULL, calendar_id TEXT NOT NULL,
        start INTEGER NOT NULL, end INTEGER NOT NULL, uid TEXT NOT NULL, json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_range ON events (start, end);
      CREATE INDEX IF NOT EXISTS events_uid ON events (account_id, uid);
    `)
  }
  if (version < 5) {
    // v5: replied / forwarded markers. Folders sync again from the top so the newest mail gets them.
    const cols = (db.prepare('PRAGMA table_info(messages)').all() as Row[]).map((c) => c.name)
    if (!cols.includes('answered')) db.exec('ALTER TABLE messages ADD COLUMN answered TEXT')
    db.exec('UPDATE folders SET sync_state = NULL')
  }
  if (version < 6) {
    // v6: Outlook categories (JSON list of names). No resync: categorised mail is looked up separately.
    const cols = (db.prepare('PRAGMA table_info(messages)').all() as Row[]).map((c) => c.name)
    if (!cols.includes('categories')) db.exec('ALTER TABLE messages ADD COLUMN categories TEXT')
  }
  if (version < 7) {
    // v7: pinned messages and muted conversations, Letterwing's own (the servers don't have them). A pin is kept by
    // the message's Message-ID (its key when it has none), so it stays with the message when it's moved.
    db.exec(`
      CREATE TABLE IF NOT EXISTS pins (account_id TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, ref));
      CREATE TABLE IF NOT EXISTS mutes (account_id TEXT NOT NULL, thread_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, thread_id));
    `)
  }
  if (version < 8) {
    // v8: Mail history: what was done to each message and by what (you, a rule, a blocked sender, mute...).
    // Kept by Message-ID, so a message's history follows it from folder to folder. Folder names as they were.
    db.exec(`
      CREATE TABLE IF NOT EXISTS activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, account_id TEXT NOT NULL, message_id TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '', sender TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
        from_folder TEXT, to_folder TEXT, cause TEXT NOT NULL, detail TEXT
      );
      CREATE INDEX IF NOT EXISTS activity_at ON activity (at);
      CREATE INDEX IF NOT EXISTS activity_message ON activity (account_id, message_id);
    `)
  }
  if (version < 9) {
    // v9: the Flight log's received mail: which messages were counted (by Message-ID), so a message moved to
    // another folder or synced again isn't counted twice. Only the last few weeks are kept (see counted()).
    db.exec('CREATE TABLE IF NOT EXISTS counted (account_id TEXT NOT NULL, mid TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, mid)) WITHOUT ROWID')
  }
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
}

export const messageKey = (accountId: string, folderId: string, remoteId: string): string => `${accountId}\u0000${folderId}\u0000${remoteId}`

type Row = Record<string, unknown>

function toSummary(r: Row): MessageSummary {
  return {
    key: r.key as string,
    accountId: r.account_id as string,
    folderId: r.folder_id as string,
    remoteId: r.remote_id as string,
    subject: r.subject as string,
    from: r.from_json ? JSON.parse(r.from_json as string) : null,
    to: JSON.parse(r.to_json as string),
    date: r.date as number,
    preview: r.preview as string,
    unread: !!r.unread,
    flagged: !!r.flagged,
    hasAttachments: !!r.has_attachments,
    ...(r.answered ? { answered: r.answered as MessageSummary['answered'] } : {}),
    ...(r.categories && r.categories !== '[]' ? { categories: JSON.parse(r.categories as string) as string[] } : {}),
    messageId: r.message_id as string,
    threadId: (r.thread_id as string) || (r.key as string),
    ...(r.thread_count !== undefined ? { threadCount: r.thread_count as number, threadUnread: (r.thread_unread as number) ?? 0 } : {}),
    ...(r.pinned ? { pinned: true } : {}),
    ...(r.muted ? { muted: true } : {})
  }
}

/** How a message row finds its pin */
const PIN_REF = (m: string) => `COALESCE(NULLIF(${m}.message_id, ''), ${m}.key)`
/** Pinned: the message; in conversation view, any message of the conversation in the same folder */
const pinnedSql = (conversations: boolean) =>
  conversations
    ? `EXISTS (SELECT 1 FROM messages t JOIN pins p ON p.account_id = t.account_id AND p.ref = ${PIN_REF('t')}
         WHERE t.account_id = m.account_id AND t.folder_id = m.folder_id AND t.thread_id = m.thread_id)`
    : `EXISTS (SELECT 1 FROM pins p WHERE p.account_id = m.account_id AND p.ref = ${PIN_REF('m')})`
const MUTED_SQL = `EXISTS (SELECT 1 FROM mutes x WHERE x.account_id = m.account_id AND x.thread_id = COALESCE(NULLIF(m.thread_id, ''), m.key))`
const MARKS = (conversations = false) => `, ${pinnedSql(conversations)} AS pinned, ${MUTED_SQL} AS muted`

/** Pin messages to the top of their folder, or unpin them */
export function setPinned(keys: string[], on: boolean): void {
  tx(() => {
    for (const key of keys) {
      const r = db.prepare(`SELECT account_id, ${PIN_REF('m')} AS ref, thread_id FROM messages m WHERE key = ?`).get(key) as Row | undefined
      if (!r) continue
      if (on) db.prepare('INSERT OR REPLACE INTO pins (account_id, ref, at) VALUES (?, ?, ?)').run(r.account_id as string, r.ref as string, Date.now())
      // Unpinning a conversation unpins every message of it
      else
        db.prepare(`DELETE FROM pins WHERE account_id = ? AND ref IN (SELECT ${PIN_REF('t')} FROM messages t WHERE t.account_id = ? AND (t.key = ? OR (t.thread_id != '' AND t.thread_id = ?)))`).run(
          r.account_id as string,
          r.account_id as string,
          key,
          r.thread_id as string
        )
    }
  })
}

/** Mute the conversations of these messages, or unmute them: new mail in them arrives read and silent */
export function setMuted(keys: string[], on: boolean): void {
  tx(() => {
    for (const key of keys) {
      const r = db.prepare(`SELECT account_id, COALESCE(NULLIF(thread_id, ''), key) AS thread FROM messages WHERE key = ?`).get(key) as Row | undefined
      if (!r) continue
      if (on) db.prepare('INSERT OR REPLACE INTO mutes (account_id, thread_id, at) VALUES (?, ?, ?)').run(r.account_id as string, r.thread as string, Date.now())
      else db.prepare('DELETE FROM mutes WHERE account_id = ? AND thread_id = ?').run(r.account_id as string, r.thread as string)
    }
  })
}

/** Muted conversations, newest mute first, with their newest message's subject and sender (if it's still here) */
export function mutedList(): { accountId: string; threadId: string; at: number; subject: string; from: string; key: string | null }[] {
  const rows = db.prepare('SELECT account_id, thread_id, at FROM mutes ORDER BY at DESC').all() as Row[]
  const newest = db.prepare(`SELECT key, subject, from_json FROM messages WHERE account_id = ? AND (thread_id = ? OR (thread_id = '' AND key = ?)) ORDER BY date DESC LIMIT 1`)
  return rows.map((r) => {
    const m = newest.get(r.account_id as string, r.thread_id as string, r.thread_id as string) as Row | undefined
    const from = m?.from_json ? (JSON.parse(m.from_json as string) as { name?: string; address?: string }) : null
    return { accountId: r.account_id as string, threadId: r.thread_id as string, at: r.at as number, subject: (m?.subject as string) ?? '', from: from?.name || from?.address || '', key: (m?.key as string) ?? null }
  })
}

/** Unmute a conversation by its id (Settings → Manage) */
export function unmuteThread(accountId: string, threadId: string): void {
  db.prepare('DELETE FROM mutes WHERE account_id = ? AND thread_id = ?').run(accountId, threadId)
}

/**
 * The Flight log's received mail: of these Message-IDs, the ones not counted before (now marked counted).
 * Marks older than KEEP_COUNTED are let go; mail that old isn't counted anyway (see sync.ts).
 */
export function counted(accountId: string, mids: string[], now = Date.now()): string[] {
  if (!mids.length) return []
  const add = db.prepare('INSERT OR IGNORE INTO counted (account_id, mid, at) VALUES (?, ?, ?)')
  const fresh: string[] = []
  tx(() => {
    db.prepare('DELETE FROM counted WHERE at < ?').run(now - KEEP_COUNTED)
    for (const mid of new Set(mids)) if (add.run(accountId, mid, now).changes) fresh.push(mid)
  })
  return fresh
}
/** How long counted() remembers a message: longer than the age of mail it counts (COUNT_AGE in sync.ts) */
export const KEEP_COUNTED = 60 * 86_400_000

/** Whether a conversation is muted */
export function isMuted(accountId: string, threadId: string): boolean {
  return !!db.prepare('SELECT 1 FROM mutes WHERE account_id = ? AND thread_id = ?').get(accountId, threadId)
}

/** One transaction; inside another one it simply joins it */
let txDepth = 0
function tx<T>(fn: () => T): T {
  if (txDepth > 0) return fn()
  db.exec('BEGIN')
  txDepth++
  try {
    const r = fn()
    txDepth--
    db.exec('COMMIT')
    return r
  } catch (e) {
    txDepth--
    db.exec('ROLLBACK')
    throw e
  }
}

// ---------------------------------------------------------------- folders

export function saveFolders(accountId: string, folders: Omit<Folder, 'accountId'>[]): void {
  const keep = new Set(folders.map((f) => f.id))
  const existing = db.prepare('SELECT id FROM folders WHERE account_id = ?').all(accountId) as Row[]
  const upsert = db.prepare(`INSERT INTO folders (account_id, id, name, parent_id, role, unread, total) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (account_id, id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id,
    role = CASE WHEN excluded.role = 'other' THEN folders.role ELSE excluded.role END,
    unread = excluded.unread, total = excluded.total`)
  // 'other' never overwrites a known role: it can mean "the lookup failed this time" (Graph), and a folder
  // doesn't stop being the Inbox
  tx(() => {
    for (const f of folders) upsert.run(accountId, f.id, f.name, f.parentId, f.role, f.unread, f.total)
    for (const r of existing) if (!keep.has(r.id as string)) dropFolder(accountId, r.id as string)
  })
}

function dropFolder(accountId: string, folderId: string): void {
  clearFolderMessages(accountId, folderId)
  db.prepare('DELETE FROM folders WHERE account_id = ? AND id = ?').run(accountId, folderId)
}

function clearFolderMessages(accountId: string, folderId: string): void {
  const keys = db.prepare('SELECT key FROM messages WHERE account_id = ? AND folder_id = ?').all(accountId, folderId) as Row[]
  deleteKeys(keys.map((k) => k.key as string))
}

/**
 * Removes messages, their text and their search entries, all at once. The search index can't look rows up by
 * key (it's full-text), so deleting one key at a time read the whole index for every message: removing an
 * account with tens of thousands of messages took hours with the window frozen. Now it's one pass.
 */
function deleteKeys(keys: string[]): void {
  if (!keys.length) return
  tx(() => {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS gone (key TEXT PRIMARY KEY)')
    db.exec('DELETE FROM gone')
    const add = db.prepare('INSERT OR IGNORE INTO gone (key) VALUES (?)')
    for (const k of keys) add.run(k)
    db.exec('DELETE FROM messages WHERE key IN (SELECT key FROM gone)')
    db.exec('DELETE FROM bodies WHERE key IN (SELECT key FROM gone)')
    db.exec('DELETE FROM search WHERE rowid IN (SELECT s.rowid FROM search s JOIN gone g ON g.key = s.key)')
    db.exec('DELETE FROM gone')
  })
}

function toFolder(r: Row): Folder {
  return {
    accountId: r.account_id as string,
    id: r.id as string,
    name: r.name as string,
    parentId: (r.parent_id as string) ?? null,
    role: r.role as FolderRole,
    unread: r.unread as number,
    total: r.total as number
  }
}

export function listFolders(accountId: string): Folder[] {
  return (db.prepare('SELECT * FROM folders WHERE account_id = ? ORDER BY name COLLATE NOCASE').all(accountId) as Row[]).map(toFolder)
}

export function getFolder(accountId: string, folderId: string): Folder | null {
  const r = db.prepare('SELECT * FROM folders WHERE account_id = ? AND id = ?').get(accountId, folderId) as Row | undefined
  return r ? toFolder(r) : null
}

export function folderByRole(accountId: string, role: FolderRole): Folder | null {
  const r = db.prepare('SELECT * FROM folders WHERE account_id = ? AND role = ? LIMIT 1').get(accountId, role) as Row | undefined
  return r ? toFolder(r) : null
}

export function getFolderState(accountId: string, folderId: string): string | null {
  const r = db.prepare('SELECT sync_state FROM folders WHERE account_id = ? AND id = ?').get(accountId, folderId) as Row | undefined
  return (r?.sync_state as string) ?? null
}

// ---------------------------------------------------------------- sync

/**
 * Changes made here that the server hasn't been told about yet (src/main/pending.ts). A sync must not undo
 * them: a message moved or deleted here stays out of its old folder, and changed flags keep their new value.
 */
const hidden = new Set<string>()
const heldFlags = new Map<string, { read?: boolean; flagged?: boolean }>()
export function hide(keys: string[]): void {
  for (const k of keys) hidden.add(k)
}
export function unhide(keys: string[]): void {
  for (const k of keys) hidden.delete(k)
}
export function holdFlags(keys: string[], flags: { read?: boolean; flagged?: boolean }): void {
  for (const k of keys) heldFlags.set(k, { ...heldFlags.get(k), ...flags })
}
export function releaseFlags(keys: string[]): void {
  for (const k of keys) heldFlags.delete(k)
}
/** Unread and flagged as the server says, unless a change made here is still on its way there */
function withHeld(key: string, unread: boolean, flagged: boolean): [boolean, boolean] {
  const h = heldFlags.get(key)
  if (!h) return [unread, flagged]
  return [h.read === undefined ? unread : !h.read, h.flagged === undefined ? flagged : h.flagged]
}

function writeSummaries(accountId: string, folderId: string, upserts: RemoteSummary[]): void {
  // A summary that doesn't say whether it was answered (null) keeps what's known
  // Categories: a summary without them (IMAP: null) keeps what's known; Microsoft's always says ([] for none)
  const upsert = db.prepare(`INSERT INTO messages (key, account_id, folder_id, remote_id, subject, from_json, to_json, date, preview, unread, flagged, has_attachments, message_id, thread_id, answered, categories)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET subject = excluded.subject, from_json = excluded.from_json, to_json = excluded.to_json,
    date = excluded.date, preview = excluded.preview, unread = excluded.unread, flagged = excluded.flagged, has_attachments = excluded.has_attachments,
    message_id = excluded.message_id, thread_id = excluded.thread_id, answered = COALESCE(excluded.answered, messages.answered),
    categories = COALESCE(excluded.categories, messages.categories)`)
  const delSearch = db.prepare('DELETE FROM search WHERE key = ?')
  const addSearch = db.prepare('INSERT INTO search (key, subject, people, body) VALUES (?, ?, ?, ?)')
  const sent = getFolder(accountId, folderId)?.role === 'sent'
  for (const m of upserts) {
    const key = messageKey(accountId, folderId, m.remoteId)
    if (hidden.has(key)) continue
    const [unread, flagged] = withHeld(key, m.unread, m.flagged)
    upsert.run(key, accountId, folderId, m.remoteId, m.subject, m.from ? JSON.stringify(m.from) : null, JSON.stringify(m.to), m.date,
      m.preview, unread ? 1 : 0, flagged ? 1 : 0, m.hasAttachments ? 1 : 0, m.messageId, m.threadId, m.answered ?? null, m.categories ? JSON.stringify(m.categories) : null)
    const people = [m.from, ...m.to].filter(Boolean).map((a) => `${a!.name} ${a!.address}`).join(' ')
    delSearch.run(key)
    addSearch.run(key, m.subject, people, m.preview)
    // Autocomplete: people you write to rank far above people who write to you
    if (sent) for (const a of m.to) noteContact(a, 5, m.date)
    else if (m.from) noteContact(m.from, 1, m.date)
  }
}

/** Apply one folder sync in a single transaction, so a failed sync leaves the old state intact */
export function applySync(accountId: string, folderId: string, sync: FolderSync): void {
  tx(() => {
    if (sync.reset) clearFolderMessages(accountId, folderId)
    deleteKeys(sync.deletes.map((id) => messageKey(accountId, folderId, id)))
    if (sync.existing) {
      const keep = new Set(sync.existing)
      const local = db.prepare('SELECT key, remote_id FROM messages WHERE account_id = ? AND folder_id = ?').all(accountId, folderId) as Row[]
      deleteKeys(local.filter((r) => !keep.has(r.remote_id as string)).map((r) => r.key as string))
    }
    writeSummaries(accountId, folderId, sync.upserts)
    const flags = db.prepare('UPDATE messages SET unread = ?, flagged = ?, answered = COALESCE(?, answered) WHERE key = ?')
    for (const u of sync.flagUpdates) {
      const key = messageKey(accountId, folderId, u.remoteId)
      const [unread, flagged] = withHeld(key, u.unread, u.flagged)
      flags.run(unread ? 1 : 0, flagged ? 1 : 0, u.answered ?? null, key)
    }
    db.prepare('UPDATE folders SET sync_state = ? WHERE account_id = ? AND id = ?').run(sync.state, accountId, folderId)
  })
}

/** Older messages paged in on demand */
export function applyOlder(accountId: string, folderId: string, upserts: RemoteSummary[], state: string): void {
  tx(() => {
    writeSummaries(accountId, folderId, upserts)
    db.prepare('UPDATE folders SET sync_state = ? WHERE account_id = ? AND id = ?').run(state, accountId, folderId)
  })
}

/**
 * Remove mail older than `since` from this computer (it stays on the server). Flagged messages and drafts stay.
 * Returns the folders that lost messages, with the oldest message each still has.
 */
export function pruneOlderThan(since: number): { accountId: string; folderId: string; oldest: { remoteId: string; date: number } | null }[] {
  return tx(() => {
    const hit = db
      .prepare(`SELECT DISTINCT m.account_id, m.folder_id FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id
        WHERE m.date < ? AND m.flagged = 0 AND f.role != 'drafts'`)
      .all(since) as Row[]
    const out: ReturnType<typeof pruneOlderThan> = []
    for (const r of hit) {
      const [accountId, folderId] = [r.account_id as string, r.folder_id as string]
      const keys = db.prepare('SELECT key FROM messages WHERE account_id = ? AND folder_id = ? AND date < ? AND flagged = 0').all(accountId, folderId, since) as Row[]
      deleteKeys(keys.map((k) => k.key as string))
      out.push({ accountId, folderId, oldest: oldestIn(accountId, folderId) })
    }
    return out
  })
}

/** The oldest message stored for a folder */
export function oldestIn(accountId: string, folderId: string): { remoteId: string; date: number } | null {
  const r = db.prepare('SELECT remote_id, date FROM messages WHERE account_id = ? AND folder_id = ? ORDER BY date ASC LIMIT 1').get(accountId, folderId) as Row | undefined
  return r ? { remoteId: r.remote_id as string, date: r.date as number } : null
}

export function setFolderState(accountId: string, folderId: string, state: string): void {
  db.prepare('UPDATE folders SET sync_state = ? WHERE account_id = ? AND id = ?').run(state, accountId, folderId)
}

/** Messages since `since` whose full text isn't on this computer yet, newest first (inbox first on equal dates) */
export function missingBodies(since: number, limit: number): { key: string; accountId: string; folderId: string; remoteId: string }[] {
  return (
    db
      .prepare(
        `SELECT m.key, m.account_id, m.folder_id, m.remote_id FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id
         WHERE m.date >= ? AND f.role NOT IN ('junk', 'trash') AND NOT EXISTS (SELECT 1 FROM bodies b WHERE b.key = m.key)
         ORDER BY m.date DESC LIMIT ?`
      )
      .all(since, limit) as Row[]
  ).map((r) => ({ key: r.key as string, accountId: r.account_id as string, folderId: r.folder_id as string, remoteId: r.remote_id as string }))
}

/** For Settings: how much mail is stored */
export function cacheCounts(): { messages: number; bodies: number; oldest: number | null } {
  const m = db.prepare('SELECT COUNT(*) AS n, MIN(date) AS oldest FROM messages').get() as Row
  const b = db.prepare('SELECT COUNT(*) AS n FROM bodies').get() as Row
  return { messages: Number(m.n), bodies: Number(b.n), oldest: (m.oldest as number) ?? null }
}

// ---------------------------------------------------------------- reading

export interface Cursor {
  date: number
  key: string
}

/**
 * Messages in one folder, or across all inboxes when folderId is '*inbox', newest first.
 * In conversation mode each conversation appears once, as its newest message in the folder,
 * with a count of the whole conversation (copies in other folders counted once).
 */
export function listMessages(accountId: string | null, folderId: string, limit: number, before?: Cursor, conversations = false): MessageSummary[] {
  const c = before ?? { date: Number.MAX_SAFE_INTEGER, key: '' }
  const unified = folderId === '*inbox'
  const scope = unified
    ? `m.folder_id IN (SELECT id FROM folders f WHERE f.account_id = m.account_id AND f.role = 'inbox')`
    : `m.account_id = :account AND m.folder_id = :folder`
  const page = `(m.date < :date OR (m.date = :date AND m.key < :key))`
  // node:sqlite rejects named parameters a query doesn't use, so only pass the folder ones when needed
  const params = { ...(unified ? {} : { account: accountId ?? '', folder: folderId }), date: c.date, key: c.key, limit }
  const pinned = pinnedSql(conversations)
  const sql = conversations
    ? `SELECT m.*${MARKS(true)},
         (SELECT COUNT(DISTINCT t.message_id) FROM messages t WHERE t.account_id = m.account_id AND t.thread_id = m.thread_id) AS thread_count,
         (SELECT COUNT(DISTINCT t.message_id) FROM messages t WHERE t.account_id = m.account_id AND t.thread_id = m.thread_id AND t.unread = 1) AS thread_unread
       FROM messages m
       WHERE ${scope} AND {page} AND NOT EXISTS (
         SELECT 1 FROM messages n WHERE n.account_id = m.account_id AND n.folder_id = m.folder_id AND n.thread_id = m.thread_id
           AND (n.date > m.date OR (n.date = m.date AND n.key > m.key)))
       ORDER BY m.date DESC, m.key DESC LIMIT :limit`
    : `SELECT m.*${MARKS()} FROM messages m WHERE ${scope} AND {page} ORDER BY m.date DESC, m.key DESC LIMIT :limit`
  // Pinned mail first (on the first page only), then the rest by date
  const rest = (db.prepare(sql.replace('{page}', `${page} AND NOT ${pinned}`)).all(params) as Row[]).map(toSummary)
  if (before) return rest
  const { date: _d, key: _k, limit: _l, ...top } = params
  const pins = (db.prepare(sql.replace('{page}', pinned).replace('LIMIT :limit', 'LIMIT 50')).all(top) as Row[]).map(toSummary)
  return [...pins, ...rest]
}

/**
 * Every message in a conversation, oldest first, each copy listed once. Messages in Trash and
 * Junk are left out unless the conversation is being read from there.
 */
export function thread(key: string): MessageSummary[] {
  const m = getMessage(key)
  if (!m) return []
  const here = getFolder(m.accountId, m.folderId)?.role
  const hide = here === 'trash' || here === 'junk' ? [] : ['trash', 'junk']
  const rows = db
    .prepare(
      `SELECT m.* FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id
       WHERE m.account_id = ? AND m.thread_id = ? AND f.role NOT IN (${hide.map(() => '?').join(',') || "''"})
       ORDER BY m.date ASC`
    )
    .all(m.accountId, m.threadId, ...hide) as Row[]
  // The same message can sit in Inbox and All Mail (Gmail): prefer the copy in the folder being read
  const byId = new Map<string, MessageSummary>()
  for (const s of rows.map(toSummary)) {
    const prev = byId.get(s.messageId)
    if (!prev || s.folderId === m.folderId) byId.set(s.messageId, s)
  }
  return [...byId.values()].sort((a, b) => a.date - b.date)
}

/**
 * Every mail in a message's conversation, from all of the account's folders (Sent, Archive, Trash and Junk
 * too), oldest first: right-click → Show conversation. A copy in two folders shows once, preferring one
 * that isn't in Trash or Junk, then the folder the message was opened from.
 */
export function conversation(key: string): MessageSummary[] {
  const m = getMessage(key)
  if (!m) return []
  const rows = db
    .prepare(`SELECT m.*${MARKS()}, f.role AS folder_role FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id WHERE m.account_id = ? AND m.thread_id = ? ORDER BY m.date ASC`)
    .all(m.accountId, m.threadId) as Row[]
  const rank = (r: Row) => (r.folder_role === 'trash' || r.folder_role === 'junk' ? 0 : 2) + (r.folder_id === m.folderId ? 1 : 0)
  const best = new Map<string, Row>()
  for (const r of rows) {
    const id = (r.message_id as string) || (r.key as string)
    const prev = best.get(id)
    if (!prev || rank(r) > rank(prev)) best.set(id, r)
  }
  return [...best.values()].map(toSummary).sort((a, b) => a.date - b.date)
}

/**
 * Search what's stored on this computer. Words become prefix matches, so "inv acme" finds "Invoice from ACME Ltd";
 * from:, to:, has:attachment, is:unread, dates, folders and mailboxes narrow it down (see shared/search.ts).
 * `accountIds` / `folders` ("accountId\u0000folderId") limit where to look; null means anywhere.
 */
export function search(q: SearchQuery, limit: number, where: { accountIds: string[] | null; folders: string[] | null } = { accountIds: null, folders: null }): MessageSummary[] {
  const fts = (w: string) => {
    // Single words match as prefixes; phrases match as written
    const parts = w.match(/[\p{L}\p{N}@._-]+/gu) ?? []
    if (!parts.length) return null
    const text = parts.join(' ').replace(/"/g, '""')
    return parts.length > 1 ? `"${text}"` : `"${text}"*`
  }
  const match = [...q.words.map(fts), ...q.subject.map((s) => (fts(s) ? `subject : ${fts(s)}` : null))].filter((x): x is string => !!x)
  const conds: string[] = []
  const args: (string | number)[] = []
  if (match.length) {
    conds.push('m.key IN (SELECT key FROM search WHERE search MATCH ?)')
    args.push(match.join(' AND '))
  } else if (q.words.length || q.subject.length) return [] // only punctuation typed
  for (const f of q.from) {
    conds.push('lower(m.from_json) LIKE ?')
    args.push(`%${f.toLowerCase()}%`)
  }
  for (const t of q.to) {
    conds.push('lower(m.to_json) LIKE ?')
    args.push(`%${t.toLowerCase()}%`)
  }
  if (q.attachment) conds.push('m.has_attachments = 1')
  if (q.unread !== undefined) conds.push(`m.unread = ${q.unread ? 1 : 0}`)
  if (q.flagged) conds.push('m.flagged = 1')
  if (q.after !== undefined) (conds.push('m.date >= ?'), args.push(q.after))
  if (q.before !== undefined) (conds.push('m.date < ?'), args.push(q.before))
  if (where.accountIds) {
    if (!where.accountIds.length) return []
    conds.push(`m.account_id IN (${where.accountIds.map(() => '?').join(',')})`)
    args.push(...where.accountIds)
  }
  if (where.folders) {
    if (!where.folders.length) return []
    conds.push(`(m.account_id || char(0) || m.folder_id) IN (${where.folders.map(() => '?').join(',')})`)
    args.push(...where.folders)
  }
  if (!conds.length) return []
  const rows = db.prepare(`SELECT m.*${MARKS()} FROM messages m WHERE ${conds.join(' AND ')} ORDER BY m.date DESC LIMIT ?`).all(...args, limit) as Row[]
  return rows.map(toSummary)
}

/** Add messages found by searching the server (older than what's been synced), so they can be opened */
export function saveFound(accountId: string, folderId: string, found: RemoteSummary[]): void {
  if (!found.length || !getFolder(accountId, folderId)) return
  tx(() => writeSummaries(accountId, folderId, found))
}

export function getMessage(key: string): MessageSummary | null {
  const r = db.prepare(`SELECT m.*${MARKS()} FROM messages m WHERE key = ?`).get(key) as Row | undefined
  return r ? toSummary(r) : null
}

// ---------------------------------------------------------------- encrypted message text (Settings → General)

/**
 * With "Encrypt mail on this computer" on, message text is stored sealed with AES-256-GCM under a key kept in
 * the system keyring, and isn't put in the search index. Subjects and senders stay readable, for the list.
 * Without the key (keyring locked), sealed text reads as not downloaded: it's fetched from the server again.
 */
let bodyKey: Buffer | null = null
let sealBodies = false
const SEALED = 'enc1:'

export function setBodyEncryption(on: boolean, key: Buffer | null): void {
  sealBodies = on
  bodyKey = key
}

export function seal(text: string, key: Buffer): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return SEALED + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64')
}

/** Null when it can't be opened (no key, the wrong key, or damaged) */
export function unseal(stored: string, key: Buffer | null): string | null {
  if (!stored.startsWith(SEALED)) return stored
  if (!key) return null
  try {
    const raw = Buffer.from(stored.slice(SEALED.length), 'base64')
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    d.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- S/MIME certificates of people who wrote to us

/** A correspondent's certificate, from a signed message of theirs: the newest one wins */
export function saveCertificate(address: string, pem: string, notAfter: number): void {
  db.prepare(
    `INSERT INTO smime_certs (address, pem, not_after, updated) VALUES (?, ?, ?, ?)
     ON CONFLICT(address) DO UPDATE SET pem = excluded.pem, not_after = excluded.not_after, updated = excluded.updated WHERE excluded.not_after >= smime_certs.not_after`
  ).run(address.toLowerCase(), pem, notAfter, Date.now())
}

/** Certificates still valid for these addresses (missing ones are left out) */
export function certificatesFor(addresses: string[], now = Date.now()): Map<string, string> {
  const get = db.prepare('SELECT pem FROM smime_certs WHERE address = ? AND not_after > ?')
  const out = new Map<string, string>()
  for (const a of addresses) {
    const r = get.get(a.toLowerCase(), now) as Row | undefined
    if (r) out.set(a.toLowerCase(), r.pem as string)
  }
  return out
}

/** The stored text as it is on disk (sealed or not): for tests */
export function rawBodyForTest(key: string): string | null {
  return ((db.prepare('SELECT json FROM bodies WHERE key = ?').get(key) as Row | undefined)?.json as string) ?? null
}

const searchText = (body: MessageBody) => (body.text ?? body.html?.replace(/<[^>]+>/g, ' ') ?? '').slice(0, 200_000)

/**
 * Mail that arrived encrypted (S/MIME) is never stored readable: with encryption here off, only this marker is
 * kept (so it isn't downloaded again and again in the background), and it's decrypted again when opened.
 */
const ENCRYPTED_STUB = 'stub:encrypted'

export function getCachedBody(key: string): MessageBody | null {
  const r = db.prepare('SELECT json FROM bodies WHERE key = ?').get(key) as Row | undefined
  const json = r ? unseal(r.json as string, bodyKey) : null
  return json && json !== ENCRYPTED_STUB ? (JSON.parse(json) as MessageBody) : null
}

export function cacheBody(body: MessageBody): void {
  if (body.smime?.encrypted && !sealBodies) {
    db.prepare('INSERT OR REPLACE INTO bodies (key, json) VALUES (?, ?)').run(body.key, ENCRYPTED_STUB)
    return
  }
  if (sealBodies) {
    // No key (keyring locked): keep nothing rather than keep it readable
    if (!bodyKey) return
    db.prepare('INSERT OR REPLACE INTO bodies (key, json) VALUES (?, ?)').run(body.key, seal(JSON.stringify(body), bodyKey))
    return
  }
  db.prepare('INSERT OR REPLACE INTO bodies (key, json) VALUES (?, ?)').run(body.key, JSON.stringify(body))
  // Index the full text for search now that we have it
  db.prepare('UPDATE search SET body = ? WHERE key = ?').run(searchText(body), body.key)
}

/**
 * Brings stored text in line with the setting, a batch at a time: seals readable text (and takes it out of the
 * search index), or opens sealed text (and indexes it). Returns how many were changed; 0 when done.
 * Sealed text that can't be opened is dropped, to be downloaded again.
 */
export function convertBodies(batch = 200): number {
  const rows = (
    sealBodies
      ? db.prepare(`SELECT key, json FROM bodies WHERE json NOT LIKE '${SEALED}%' LIMIT ?`).all(batch)
      : db.prepare(`SELECT key, json FROM bodies WHERE json LIKE '${SEALED}%' LIMIT ?`).all(batch)
  ) as Row[]
  if (sealBodies && !bodyKey) return 0
  tx(() => {
    const put = db.prepare('UPDATE bodies SET json = ? WHERE key = ?')
    const drop = db.prepare('DELETE FROM bodies WHERE key = ?')
    const index = db.prepare('UPDATE search SET body = ? WHERE key = ?')
    for (const r of rows) {
      const key = r.key as string
      if (sealBodies) {
        put.run(seal(r.json as string, bodyKey!), key)
        index.run('', key)
        continue
      }
      const json = unseal(r.json as string, bodyKey)
      if (json === null) {
        drop.run(key)
        continue
      }
      const body = json === ENCRYPTED_STUB ? null : (JSON.parse(json) as MessageBody)
      // Mail that came encrypted goes back to the marker, not readable text
      if (!body || body.smime?.encrypted) {
        put.run(ENCRYPTED_STUB, key)
        continue
      }
      put.run(json, key)
      index.run(searchText(body), key)
    }
  })
  return rows.length
}

// ---------------------------------------------------------------- local changes

/**
 * Update flags locally. Folder unread counts come from the server (we only
 * cache recent messages), so adjust them by the change rather than recounting.
 */
export function setLocalFlags(keys: string[], flags: { read?: boolean; flagged?: boolean }): void {
  const get = db.prepare('SELECT account_id, folder_id, unread FROM messages WHERE key = ?')
  const r = db.prepare('UPDATE messages SET unread = ? WHERE key = ?')
  const f = db.prepare('UPDATE messages SET flagged = ? WHERE key = ?')
  const count = db.prepare('UPDATE folders SET unread = MAX(0, unread + ?) WHERE account_id = ? AND id = ?')
  tx(() => {
    for (const k of keys) {
      const m = get.get(k) as Row | undefined
      if (!m) continue
      if (flags.read !== undefined) {
        const wasUnread = !!m.unread
        if (wasUnread === flags.read) count.run(flags.read ? -1 : 1, m.account_id as string, m.folder_id as string)
        r.run(flags.read ? 0 : 1, k)
      }
      if (flags.flagged !== undefined) f.run(flags.flagged ? 1 : 0, k)
    }
  })
}

/** Everything in a folder is now read (after the server confirmed it). Returns what changed, to undo on failure. */
export function markFolderReadLocal(accountId: string, folderId: string): { keys: string[]; unread: number } {
  return tx(() => {
    const keys = (db.prepare('SELECT key FROM messages WHERE account_id = ? AND folder_id = ? AND unread = 1').all(accountId, folderId) as Row[]).map((r) => r.key as string)
    const unread = (getFolder(accountId, folderId)?.unread ?? 0) as number
    db.prepare('UPDATE messages SET unread = 0 WHERE account_id = ? AND folder_id = ? AND unread = 1').run(accountId, folderId)
    db.prepare('UPDATE folders SET unread = 0 WHERE account_id = ? AND id = ?').run(accountId, folderId)
    return { keys, unread }
  })
}

export function undoMarkFolderRead(accountId: string, folderId: string, was: { keys: string[]; unread: number }): void {
  tx(() => {
    const m = db.prepare('UPDATE messages SET unread = 1 WHERE key = ?')
    for (const k of was.keys) m.run(k)
    db.prepare('UPDATE folders SET unread = ? WHERE account_id = ? AND id = ?').run(was.unread, accountId, folderId)
  })
}

/** Drop the cached copy of a folder's messages (after emptying it on the server) */
export function clearFolder(accountId: string, folderId: string): void {
  tx(() => {
    clearFolderMessages(accountId, folderId)
    db.prepare('UPDATE folders SET unread = 0, total = 0 WHERE account_id = ? AND id = ?').run(accountId, folderId)
  })
}

/** Cached inbox messages whose sender matches, across all accounts (for blocking a sender) */
export function inboxKeysFrom(match: (address: string) => boolean): string[] {
  const rows = db
    .prepare(`SELECT m.key AS key, m.from_json AS from_json FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id WHERE f.role = 'inbox'`)
    .all() as Row[]
  return rows.filter((r) => r.from_json && match((JSON.parse(r.from_json as string) as Address).address ?? '')).map((r) => r.key as string)
}

/** Take messages out of the cache straight away (moved or deleted). Returns them so a failed server call can put them back. */
export function removeLocal(keys: string[]): { message: MessageSummary; body: MessageBody | null }[] {
  return tx(() => {
    const out = keys.flatMap((k) => {
      const message = getMessage(k)
      return message ? [{ message, body: getCachedBody(k) }] : []
    })
    const count = db.prepare('UPDATE folders SET unread = MAX(0, unread - ?), total = MAX(0, total - 1) WHERE account_id = ? AND id = ?')
    for (const { message } of out) count.run(message.unread ? 1 : 0, message.accountId, message.folderId)
    deleteKeys(out.map((o) => o.message.key))
    return out
  })
}

export function restoreLocal(items: { message: MessageSummary; body: MessageBody | null }[]): void {
  tx(() => {
    for (const { message: m, body } of items) {
      writeSummaries(m.accountId, m.folderId, [m])
      if (body) cacheBody(body)
      db.prepare('UPDATE folders SET unread = unread + ?, total = total + 1 WHERE account_id = ? AND id = ?').run(m.unread ? 1 : 0, m.accountId, m.folderId)
    }
  })
}

/** A folder's message count changed here before the server says so (a draft saved or thrown away) */
export function adjustTotal(accountId: string, folderId: string, delta: number): void {
  db.prepare('UPDATE folders SET total = MAX(0, total + ?) WHERE account_id = ? AND id = ?').run(delta, accountId, folderId)
}

export function removeAccountData(accountId: string): void {
  tx(() => {
    // All its mail at once (also any whose folder is already gone)
    const keys = db.prepare('SELECT key FROM messages WHERE account_id = ?').all(accountId) as Row[]
    deleteKeys(keys.map((k) => k.key as string))
    db.prepare('DELETE FROM folders WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM events WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM calendars WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM reminders WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM pins WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM mutes WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM activity WHERE account_id = ?').run(accountId)
    db.prepare('DELETE FROM counted WHERE account_id = ?').run(accountId)
  })
}

// ---- Mail history (src/main/activity.ts) ----

export function addActivity(rows: Omit<ActivityEntry, 'id'>[]): void {
  const ins = db.prepare(
    'INSERT INTO activity (at, account_id, message_id, subject, sender, action, from_folder, to_folder, cause, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
  tx(() => {
    for (const r of rows) ins.run(r.at, r.accountId, r.messageId, r.subject, r.sender, r.action, r.fromFolder, r.toFolder, r.cause, r.detail ?? null)
  })
}

const toActivity = (r: Row): ActivityEntry => ({
  id: r.id as number,
  at: r.at as number,
  accountId: r.account_id as string,
  messageId: r.message_id as string,
  subject: r.subject as string,
  sender: r.sender as string,
  action: r.action as ActivityAction,
  fromFolder: (r.from_folder as string | null) ?? null,
  toFolder: (r.to_folder as string | null) ?? null,
  cause: r.cause as string,
  ...(r.detail ? { detail: r.detail as string } : {})
})

/** Which causes each filter of Mail history shows */
const CAUSES: Record<NonNullable<ActivityFilter['kind']>, string> = {
  all: '1',
  you: "cause = 'you'",
  rules: "(cause LIKE 'rule:%' OR cause LIKE 'server-rule:%' OR cause = 'server')",
  auto: "cause IN ('blocked', 'mute', 'snooze')"
}

export function listActivity(f: ActivityFilter): ActivityEntry[] {
  const conds = [CAUSES[f.kind ?? 'all']]
  const args: (string | number)[] = []
  if (f.accountId) conds.push('account_id = ?'), args.push(f.accountId)
  if (f.before) conds.push('id < ?'), args.push(f.before)
  if (f.since) conds.push('at >= ?'), args.push(f.since)
  const text = f.text?.trim().toLowerCase()
  if (text) conds.push("(LOWER(subject) LIKE ? ESCAPE '\\' OR LOWER(sender) LIKE ? ESCAPE '\\')"), args.push(...Array(2).fill(`%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`))
  const rows = db.prepare(`SELECT * FROM activity WHERE ${conds.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args, f.limit ?? 200) as Row[]
  return rows.map(toActivity)
}

/** How many things each cause did since `since` */
export function activityStats(since: number, accountId: string | null): { cause: string; count: number }[] {
  const rows = db
    .prepare(`SELECT cause, COUNT(*) AS n FROM activity WHERE at >= ? ${accountId ? 'AND account_id = ?' : ''} GROUP BY cause ORDER BY n DESC`)
    .all(...[since, ...(accountId ? [accountId] : [])]) as Row[]
  return rows.map((r) => ({ cause: r.cause as string, count: r.n as number }))
}

/** One message's history, oldest first */
export function activityFor(accountId: string, messageId: string): ActivityEntry[] {
  return (db.prepare('SELECT * FROM activity WHERE account_id = ? AND message_id = ? ORDER BY id ASC').all(accountId, messageId) as Row[]).map(toActivity)
}

/** Where a message is now, for opening it from Mail history (a copy outside Trash and Junk first) */
export function whereIsMessage(accountId: string, messageId: string): string | null {
  const r = db
    .prepare(
      `SELECT m.key AS key FROM messages m JOIN folders f ON f.account_id = m.account_id AND f.id = m.folder_id
       WHERE m.account_id = ? AND (m.message_id = ? OR m.key = ?) ORDER BY f.role IN ('trash', 'junk') LIMIT 1`
    )
    .get(accountId, messageId, messageId) as Row | undefined
  return (r?.key as string) ?? null
}

export function pruneActivity(before: number): void {
  db.prepare('DELETE FROM activity WHERE at < ?').run(before)
}

export function clearActivity(): void {
  db.prepare('DELETE FROM activity').run()
}

/** Mail of accounts that are no longer set up (a removal cut short, e.g. by quitting): removed at start */
export function removeOrphans(accountIds: string[]): string[] {
  // No accounts at all may mean the account list couldn't be read: never take that as "remove everything"
  if (!accountIds.length) return []
  const known = new Set(accountIds)
  const ids = (db.prepare('SELECT DISTINCT account_id FROM messages UNION SELECT DISTINCT account_id FROM folders').all() as Row[]).map((r) => r.account_id as string)
  const orphans = ids.filter((id) => !known.has(id))
  for (const id of orphans) removeAccountData(id)
  return orphans
}

// ---------------------------------------------------------------- calendars

export function saveCalendars(accountId: string, calendars: Omit<CalendarInfo, 'accountId'>[]): void {
  const keep = new Set(calendars.map((c) => c.id))
  tx(() => {
    const up = db.prepare(`INSERT INTO calendars (account_id, id, name, color, read_only, is_default) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id, id) DO UPDATE SET name = excluded.name, color = excluded.color, read_only = excluded.read_only, is_default = excluded.is_default`)
    for (const c of calendars) up.run(accountId, c.id, c.name, c.color, c.readOnly ? 1 : 0, c.isDefault ? 1 : 0)
    for (const r of db.prepare('SELECT id FROM calendars WHERE account_id = ?').all(accountId) as Row[])
      if (!keep.has(r.id as string)) {
        db.prepare('DELETE FROM events WHERE account_id = ? AND calendar_id = ?').run(accountId, r.id as string)
        db.prepare('DELETE FROM calendars WHERE account_id = ? AND id = ?').run(accountId, r.id as string)
      }
  })
}

export function listCalendars(): (CalendarInfo & { syncedFrom: number | null; syncedTo: number | null })[] {
  return (db.prepare('SELECT * FROM calendars ORDER BY account_id, is_default DESC, name COLLATE NOCASE').all() as Row[]).map((r) => ({
    accountId: r.account_id as string,
    id: r.id as string,
    name: r.name as string,
    color: r.color as string,
    readOnly: !!r.read_only,
    isDefault: !!r.is_default,
    syncedFrom: (r.synced_from as number) ?? null,
    syncedTo: (r.synced_to as number) ?? null
  }))
}

export const eventKey = (accountId: string, calendarId: string, remoteId: string, start: number): string =>
  `${accountId}\u0000${calendarId}\u0000${remoteId}\u0000${start}`

export function toCalendarEvent(accountId: string, calendarId: string, e: RemoteEvent): CalendarEvent {
  return { ...e, key: eventKey(accountId, calendarId, e.remoteId, e.start), accountId, calendarId }
}

/** Replace a calendar's events for the window just synced */
export function saveEvents(accountId: string, calendarId: string, from: number, to: number, events: RemoteEvent[]): void {
  tx(() => {
    db.prepare('DELETE FROM events WHERE account_id = ? AND calendar_id = ?').run(accountId, calendarId)
    const ins = db.prepare('INSERT OR REPLACE INTO events (key, account_id, calendar_id, start, end, uid, json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    for (const e of events) {
      const full = toCalendarEvent(accountId, calendarId, e)
      ins.run(full.key, accountId, calendarId, e.start, e.end, e.uid, JSON.stringify(full))
    }
    db.prepare('UPDATE calendars SET synced_from = ?, synced_to = ? WHERE account_id = ? AND id = ?').run(from, to, accountId, calendarId)
  })
}

export function listEvents(from: number, to: number): CalendarEvent[] {
  return (db.prepare('SELECT json FROM events WHERE start < ? AND end > ? ORDER BY start').all(to, from) as Row[]).map((r) => JSON.parse(r.json as string))
}

export function getEvent(key: string): CalendarEvent | null {
  const r = db.prepare('SELECT json FROM events WHERE key = ?').get(key) as Row | undefined
  return r ? JSON.parse(r.json as string) : null
}

export function eventByUid(accountId: string, uid: string): CalendarEvent | null {
  const r = db.prepare('SELECT json FROM events WHERE account_id = ? AND uid = ? ORDER BY start LIMIT 1').get(accountId, uid) as Row | undefined
  return r ? JSON.parse(r.json as string) : null
}

/** Events starting in [from, to), for reminders */
export function eventsStarting(from: number, to: number): CalendarEvent[] {
  return (db.prepare('SELECT json FROM events WHERE start >= ? AND start < ? ORDER BY start').all(from, to) as Row[]).map((r) => JSON.parse(r.json as string))
}

// ---------------------------------------------------------------- contacts

function noteContact(a: Address, weight: number, date: number): void {
  if (!a.address || !a.address.includes('@') || /no-?reply|do-?not-?reply|mailer-daemon/i.test(a.address)) return
  db.prepare(
    `INSERT INTO contacts (address, name, score, last) VALUES (lower(?), ?, ?, ?)
     ON CONFLICT (address) DO UPDATE SET score = score + excluded.score, last = MAX(last, excluded.last),
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE name END`
  ).run(a.address, a.name ?? '', weight, date)
}

export function addContacts(addresses: Address[]): void {
  tx(() => {
    for (const a of addresses) noteContact(a, 5, Date.now())
  })
}

/** Autocomplete: matches the start of the address or any word of the name, best-known people first */
export function suggestContacts(prefix: string, limit: number): Contact[] {
  const p = prefix.trim().toLowerCase().replace(/[%_]/g, '')
  if (!p) return []
  const rows = db
    .prepare(
      `SELECT address, name FROM contacts WHERE address LIKE ? OR lower(name) LIKE ? OR lower(name) LIKE ?
       ORDER BY score DESC, last DESC LIMIT ?`
    )
    .all(`${p}%`, `${p}%`, `% ${p}%`, limit) as Row[]
  return rows.map((r) => ({ address: r.address as string, name: r.name as string }))
}

/** Mark a message replied to or forwarded (after sending from Letterwing), adding to what it already shows */
// ---------------------------------------------------------------- snooze and follow-up reminders

/**
 * A snoozed message (waiting in the Snoozed folder until `due`, then back to `backTo`) or a follow-up
 * reminder (a notification at `due`). Messages are found by Message-ID, since a move changes their server id.
 */
export interface Reminder {
  id: string
  kind: 'snooze' | 'followup'
  accountId: string
  folderId: string
  messageId: string
  subject: string
  due: number
  backTo: string | null
}

export function addReminder(r: Reminder): void {
  db.prepare('INSERT OR REPLACE INTO reminders (id, kind, account_id, folder_id, message_id, subject, due, back_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    r.id, r.kind, r.accountId, r.folderId, r.messageId, r.subject, r.due, r.backTo
  )
}

const toReminder = (r: Row): Reminder => ({
  id: r.id as string, kind: r.kind as Reminder['kind'], accountId: r.account_id as string, folderId: r.folder_id as string,
  messageId: r.message_id as string, subject: r.subject as string, due: r.due as number, backTo: (r.back_to as string) ?? null
})

export function dueReminders(now: number): Reminder[] {
  return (db.prepare('SELECT * FROM reminders WHERE due <= ? ORDER BY due').all(now) as Row[]).map(toReminder)
}

/** Follow-ups (and snoozes) waiting, for the menu's "clear" and the list's markers */
export function remindersFor(accountId: string, messageId: string): Reminder[] {
  return (db.prepare('SELECT * FROM reminders WHERE account_id = ? AND message_id = ?').all(accountId, messageId) as Row[]).map(toReminder)
}

export function removeReminder(id: string): void {
  db.prepare('DELETE FROM reminders WHERE id = ?').run(id)
}

/** A message in a folder by its Message-ID */
export function findByMessageId(accountId: string, folderId: string | null, messageId: string): MessageSummary | null {
  const r = (folderId
    ? db.prepare('SELECT * FROM messages WHERE account_id = ? AND folder_id = ? AND message_id = ? LIMIT 1').get(accountId, folderId, messageId)
    : db.prepare('SELECT * FROM messages WHERE account_id = ? AND message_id = ? LIMIT 1').get(accountId, messageId)) as Row | undefined
  return r ? toSummary(r) : null
}

/** Category names used on an account's stored mail */
export function usedCategories(accountId: string): string[] {
  const rows = db.prepare("SELECT DISTINCT categories FROM messages WHERE account_id = ? AND categories IS NOT NULL AND categories != '[]'").all(accountId) as Row[]
  return [...new Set(rows.flatMap((r) => JSON.parse(r.categories as string) as string[]))].sort((a, b) => a.localeCompare(b))
}

/** Categories set here or found on the server; keys not stored are ignored */
export function setCategories(key: string, categories: string[]): void {
  db.prepare('UPDATE messages SET categories = ? WHERE key = ?').run(JSON.stringify(categories), key)
}

/** Categories for messages found by their server id (a lookup of every categorised message in an account) */
export function setCategoriesByRemote(accountId: string, found: Map<string, string[]>, complete: boolean): number {
  const rows = db.prepare('SELECT key, remote_id, categories FROM messages WHERE account_id = ?').all(accountId) as Row[]
  const up = db.prepare('UPDATE messages SET categories = ? WHERE key = ?')
  let changed = 0
  tx(() => {
    for (const r of rows) {
      // A complete list also clears categories removed elsewhere; a partial one only adds
      const cats = found.get(r.remote_id as string)
      if (!cats && !complete) continue
      const next = JSON.stringify(cats ?? [])
      if ((r.categories ?? '[]') === next) continue
      up.run(next, r.key as string)
      changed++
    }
  })
  return changed
}

export function setAnswered(key: string, kind: 'reply' | 'forward'): MessageSummary['answered'] {
  const row = db.prepare('SELECT answered FROM messages WHERE key = ?').get(key) as Row | undefined
  if (!row) return undefined
  const was = row.answered as string | null
  const next = !was || was === kind ? kind : 'both'
  db.prepare('UPDATE messages SET answered = ? WHERE key = ?').run(next, key)
  return next as MessageSummary['answered']
}
