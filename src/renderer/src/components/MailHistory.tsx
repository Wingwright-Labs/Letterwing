import { useEffect, useState } from 'react'
import type { Account, ActivityEntry, ActivityFilter, MessageSummary, Settings } from '@shared/types'
import { api } from '../api'
import { Card, Row } from './settingsUi'

/** Who or what did it, in words */
export function causeLabel(cause: string): string {
  if (cause === 'you') return 'You'
  if (cause.startsWith('rule:')) return `Rule “${cause.slice(5)}” (Run now)`
  if (cause.startsWith('server-rule:')) return `Rule “${cause.slice(12)}” (probably)`
  if (cause === 'server') return 'Filed on the server (rule unknown, or another app)'
  if (cause === 'blocked') return 'Blocked sender'
  if (cause === 'mute') return 'Muted conversation'
  if (cause === 'snooze') return 'Snooze'
  return cause
}

/** The chart groups Run now and server lines of the same rule together */
const chartKey = (cause: string) => (cause.startsWith('rule:') ? `Rule “${cause.slice(5)}”` : cause.startsWith('server-rule:') ? `Rule “${cause.slice(12)}”` : cause === 'server' ? 'Server, rule unknown' : causeLabel(cause))
const causeKind = (cause: string) => (cause === 'you' ? 'you' : cause === 'blocked' || cause === 'mute' || cause === 'snooze' ? 'auto' : 'rule')

const ICON: Record<ActivityEntry['action'], string> = {
  move: '📂',
  archive: '🗄',
  delete: '🗑',
  junk: '⚠',
  notjunk: '✓',
  phishing: '🎣',
  read: '📖',
  unread: '✉',
  flag: '🚩',
  unflag: '🏳',
  copy: '📄',
  categorise: '🏷',
  importance: '❗',
  arrived: '📥'
}

/** What happened, in words: "Inbox → Newsletters" */
export function whatHappened(e: ActivityEntry): string {
  const from = e.fromFolder ?? 'a folder'
  const to = e.toFolder ?? 'a folder'
  switch (e.action) {
    case 'move':
      return `Moved: ${from} → ${to}`
    case 'archive':
      return `Archived: ${from} → ${to}`
    case 'delete':
      return e.toFolder ? `Deleted: ${from} → ${to}` : `Deleted for good from ${from}`
    case 'junk':
      return `To Junk: ${from} → ${to}`
    case 'notjunk':
      return `Not junk: ${from} → ${to}`
    case 'phishing':
      return `Reported as phishing (${from})`
    case 'read':
      return `Marked read (${from})`
    case 'unread':
      return `Marked unread (${from})`
    case 'flag':
      return `Flagged (${from})`
    case 'unflag':
      return `Flag cleared (${from})`
    case 'copy':
      return `Copied: ${from} → ${to}`
    case 'categorise':
      return `Categorised (${from})`
    case 'importance':
      return `Importance changed (${from})`
    case 'arrived':
      return `Arrived in ${to}`
  }
}

const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Line({ e, accounts, showSubject = true }: { e: ActivityEntry; accounts: Record<string, Account>; showSubject?: boolean }) {
  const [gone, setGone] = useState(false)
  const acct = accounts[e.accountId]
  return (
    <li className="history-line">
      <span className="history-icon" aria-hidden="true">
        {ICON[e.action]}
      </span>
      <div className="history-main">
        {showSubject && (
          <button
            className="link history-subject"
            title={gone ? 'This message is no longer on this computer' : 'Open this message'}
            disabled={gone}
            onClick={() => void api.openActivity(e.accountId, e.messageId).then((ok) => !ok && setGone(true))}
          >
            {e.subject || '(no subject)'}
          </button>
        )}
        <div className="history-what">
          {whatHappened(e)}
          {e.detail && <span className="hint"> · {e.detail}</span>}
        </div>
        <div className="hint history-meta">
          {when(e.at)}
          {showSubject && e.sender && <> · {e.sender}</>}
          {acct && (
            <>
              {' '}
              ·{' '}
              <span className="badge small" style={{ ['--acct' as string]: acct.color }}>
                {acct.label}
              </span>
            </>
          )}
        </div>
      </div>
      <span className={`history-cause by-${causeKind(e.cause)}`} title={e.cause.startsWith('server') ? 'Microsoft 365 rules run on the server: Letterwing works out which one it was from where the mail went and what the rule looks for.' : undefined}>
        {causeLabel(e.cause)}
      </span>
    </li>
  )
}

/** The Mail history view (History, next to Mail and Calendar): what happened to mail, and which rules did the most */
export function MailHistory({ settings, accounts, onChange }: { settings: Settings; accounts: Account[]; onChange(p: Partial<Settings>): void }) {
  const byId = Object.fromEntries(accounts.map((a) => [a.id, a]))
  const [days, setDays] = useState(7)
  const [kind, setKind] = useState<NonNullable<ActivityFilter['kind']>>('all')
  const [accountId, setAccountId] = useState<string>('')
  const [text, setText] = useState('')
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  const [more, setMore] = useState(false)
  const [stats, setStats] = useState<{ cause: string; count: number }[]>([])
  const [tick, setTick] = useState(0)
  const PAGE = 100

  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      void api.listActivity({ kind, accountId: accountId || null, text, limit: PAGE }).then((list) => live && (setEntries(list), setMore(list.length === PAGE)))
      void api.activityStats(days, accountId || null).then((s) => live && setStats(s))
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [kind, accountId, text, days, tick])

  // The chart: one bar per rule (Run now and on the server together), You, and the automatic ones
  const bars = [...stats.reduce((m, s) => m.set(chartKey(s.cause), (m.get(chartKey(s.cause)) ?? 0) + s.count), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const top = Math.max(1, ...bars.map(([, n]) => n))

  return (
    <>
      <Card
        title="What handled your mail"
        aside={
          <select aria-label="Chart period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        }
        note="Moves, deletes and read marks: done by you, by a rule, by a blocked sender, or by muting a conversation."
      >
        {bars.length === 0 ? (
          <p className="hint history-empty">Nothing recorded yet. Mail history starts with this version: what happens to your mail from now on shows here.</p>
        ) : (
          <ul className="history-chart" aria-label="Actions by cause">
            {bars.map(([label, n]) => (
              <li key={label}>
                <span className="history-bar-label" title={label}>
                  {label}
                </span>
                <span className="history-bar-track">
                  <span className="history-bar" style={{ width: `${(n / top) * 100}%` }} />
                </span>
                <span className="history-bar-n">{n}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="History">
        <div className="history-filters">
          <span className="segmented" role="group" aria-label="Show">
            {(
              [
                ['all', 'All'],
                ['rules', 'Rules'],
                ['you', 'You'],
                ['auto', 'Automatic']
              ] as const
            ).map(([k, l]) => (
              <button key={k} className={kind === k ? 'active' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {l}
              </button>
            ))}
          </span>
          {accounts.length > 1 && (
            <select aria-label="Mailbox" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">All mailboxes</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </select>
          )}
          <input type="search" placeholder="Subject or sender" aria-label="Find in Mail history" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {entries === null ? (
          <p className="hint">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="hint history-empty">Nothing here{text.trim() ? ` for “${text.trim()}”` : ''}.</p>
        ) : (
          <ul className="history-list">
            {entries.map((e) => (
              <Line key={e.id} e={e} accounts={byId} />
            ))}
          </ul>
        )}
        {more && entries && (
          <button
            className="ghost small"
            onClick={() =>
              void api.listActivity({ kind, accountId: accountId || null, text, limit: PAGE, before: entries[entries.length - 1].id }).then((list) => {
                setEntries([...entries, ...list])
                setMore(list.length === PAGE)
              })
            }
          >
            Show older
          </button>
        )}
      </Card>

      <Card title="Keeping it">
        <Row name="Keep history for" help="Kept on this computer only, with your cached mail. Never sent anywhere, and not in the diagnostics file.">
          <select value={settings.historyDays} onChange={(e) => onChange({ historyDays: Number(e.target.value) })}>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={365}>A year</option>
          </select>
        </Row>
        <Row name="Clear history" as="div">
          <button
            className="ghost small"
            onClick={() =>
              void api.confirm({ message: 'Clear all of Mail history?', detail: "Your mail isn't touched, only the record of what happened to it.", ok: 'Clear history' }).then(async (ok) => {
                if (!ok) return
                await api.clearActivity()
                setTick((t) => t + 1)
              })
            }
          >
            Clear history…
          </button>
        </Row>
      </Card>
    </>
  )
}

/** History of this message: how it got where it is, and why it's read */
export function HistoryDialog({ message, accounts, onClose }: { message: MessageSummary; accounts: Record<string, Account>; onClose(): void }) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null)
  useEffect(() => {
    void api.messageHistory(message.key).then(setEntries, () => setEntries([]))
  }, [message.key])
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose())
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog history-dialog" role="dialog" aria-modal="true" aria-label="History of this message">
        <h2>History of this message</h2>
        <p className="history-dialog-subject">
          <b>{message.subject || '(no subject)'}</b>
          {message.from && <span className="hint"> · {message.from.address}</span>}
        </p>
        {entries === null ? (
          <p className="hint">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="hint">
            Nothing recorded for this message. Mail history starts with Letterwing 0.1.47, and records what happens while Letterwing is running (mail filed by a server rule
            is noticed at the next sync).
          </p>
        ) : (
          <ul className="history-list">
            {entries.map((e) => (
              <Line key={e.id} e={e} accounts={accounts} showSubject={false} />
            ))}
          </ul>
        )}
        <div className="actions">
          <button className="primary" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
