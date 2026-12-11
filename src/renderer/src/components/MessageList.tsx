import { useEffect, useRef, useState } from 'react'
import type { Account, MessageSummary } from '@shared/types'
import { hue, initials, shortDate, who } from '../format'

/** Drag payload when messages are dragged onto a folder */
export const DRAG_TYPE = 'application/x-letterwing-messages'

interface Props {
  messages: MessageSummary[]
  /** The message shown in the reader */
  primary: string | null
  selected: Set<string>
  accounts: Record<string, Account>
  /** Show the account badge on each row (unified inbox and search results) */
  showAccount: boolean
  loadingMore: boolean
  onSelect(m: MessageSummary, mode: 'single' | 'toggle' | 'range'): void
  onOpen(m: MessageSummary): void
  onFlag(m: MessageSummary): void
  onMenu(e: React.MouseEvent, m: MessageSummary): void
  onEndReached(): void
  /** A line above the list (search progress) */
  notice?: string | null
  /** Outlook category colours, by account and category name */
  categoryColors?: Record<string, Record<string, string>>
}

/** Date groups the user collapsed ("Today", "This week", "March 2026"...), remembered on this computer */
const GROUPS = 'letterwing.collapsedGroups'
const loadGroups = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(GROUPS) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

export function MessageList({ messages, primary, selected, accounts, showAccount, loadingMore, onSelect, onOpen, onFlag, onMenu, onEndReached, notice, categoryColors }: Props) {
  const listRef = useRef<HTMLDivElement>(null)
  const [shut, setShut] = useState(loadGroups)
  const saveShut = (next: Set<string>) => {
    localStorage.setItem(GROUPS, JSON.stringify([...next]))
    setShut(next)
  }
  const groups = groupByDay(messages)

  // Moving onto a message (arrow keys, a notification) in a collapsed group opens the group
  useEffect(() => {
    const g = groups.find(([, list]) => list.some((m) => m.key === primary))
    if (g && shut.has(g[0])) {
      const next = new Set(shut)
      next.delete(g[0])
      saveShut(next)
    }
  }, [primary])

  // Keep the keyboard selection in view
  useEffect(() => {
    listRef.current?.querySelector('.msg.primary')?.scrollIntoView({ block: 'nearest' })
  }, [primary])

  // A short list that doesn't fill the pane can't be scrolled, so ask for more straight away
  useEffect(() => {
    const el = listRef.current
    if (el && messages.length && el.scrollHeight <= el.clientHeight) onEndReached()
  }, [messages.length])

  if (!messages.length)
    return (
      <div className="message-list empty">
        {notice ? <div className="list-notice">{notice}</div> : null}
        {loadingMore ? 'Loading…' : notice?.startsWith('Searching') ? '' : 'Nothing here.'}
      </div>
    )

  return (
    <div
      className="message-list"
      ref={listRef}
      onScroll={(e) => {
        const el = e.currentTarget
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) onEndReached()
      }}
    >
      {notice && <div className="list-notice">{notice}</div>}
      {groups.map(([label, group]) => {
        const closed = shut.has(label)
        const unreadHere = group.filter((m) => (m.threadUnread !== undefined ? m.threadUnread > 0 : m.unread)).length
        return (
        <div key={label}>
          <button
            className="day"
            aria-expanded={!closed}
            title={closed ? 'Show these messages (right-click: all groups)' : 'Hide these messages (right-click: all groups)'}
            onClick={() => {
              const next = new Set(shut)
              closed ? next.delete(label) : next.add(label)
              saveShut(next)
            }}
            onContextMenu={(e) => {
              // Right-click: all groups at once
              e.preventDefault()
              const anyOpen = groups.some(([l]) => !shut.has(l))
              saveShut(anyOpen ? new Set([...shut, ...groups.map(([l]) => l)]) : new Set([...shut].filter((l) => !groups.some(([g]) => g === l))))
            }}
          >
            <span className="twisty">{closed ? '▸' : '▾'}</span>
            {label}
            {closed && (
              <span className="day-count">
                {group.length}
                {unreadHere > 0 && <b> · {unreadHere} unread</b>}
              </span>
            )}
          </button>
          {!closed && group.map((m) => {
            const acct = accounts[m.accountId]
            const unread = m.threadUnread !== undefined ? m.threadUnread > 0 : m.unread
            return (
              <div
                key={m.key}
                className={`msg ${unread ? 'unread' : ''} ${selected.has(m.key) ? 'active' : ''} ${m.key === primary ? 'primary' : ''}`}
                draggable
                onDragStart={(e) => {
                  const keys = selected.has(m.key) ? [...selected] : [m.key]
                  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(keys))
                  e.dataTransfer.effectAllowed = 'move'
                  // A small see-through label beside the pointer, not a picture of the whole row over the folders
                  const ghost = document.createElement('div')
                  ghost.className = 'drag-ghost'
                  ghost.textContent = keys.length > 1 ? `📧 ${keys.length} messages` : `📧 ${m.subject || '(no subject)'}`
                  document.body.appendChild(ghost)
                  e.dataTransfer.setDragImage(ghost, -14, -10)
                  setTimeout(() => ghost.remove(), 0)
                }}
                onClick={(e) => onSelect(m, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single')}
                onDoubleClick={() => onOpen(m)}
                onContextMenu={(e) => onMenu(e, m)}
                data-key={m.key}
              >
                <div className="avatar" style={{ ['--h' as string]: hue(m.from?.address ?? '') }}>
                  {initials(m.from)}
                </div>
                <div className="msg-main">
                  <div className="msg-top">
                    <span className="sender">{who(m.from)}</span>
                    {(m.threadCount ?? 1) > 1 && (
                      <span className="thread-count" title={`${m.threadCount} messages in this conversation`}>
                        {m.threadCount}
                      </span>
                    )}
                    {m.answered && (
                      <span className={`answered ${m.answered}`} title={m.answered === 'both' ? 'You replied and forwarded this' : m.answered === 'reply' ? 'You replied to this' : 'You forwarded this'}>
                        {m.answered === 'both' ? '↩↪' : m.answered === 'reply' ? '↩' : '↪'}
                      </span>
                    )}
                    {m.hasAttachments && <span title="Has attachments">📎</span>}
                    <span className="date">{shortDate(m.date)}</span>
                  </div>
                  <div className="subject">
                    {m.categories?.map((c) => (
                      <span key={c} className="category" style={{ ['--cat' as string]: categoryColors?.[m.accountId]?.[c] ?? '#7a7a7a' }} title={`Category: ${c}`}>
                        {c}
                      </span>
                    ))}
                    {m.subject}
                  </div>
                  {m.preview && <div className="preview">{m.preview}</div>}
                </div>
                <div className="msg-side">
                  {showAccount && acct && (
                    <span className="badge small" style={{ ['--acct' as string]: acct.color }} title={acct.name}>
                      {acct.label}
                    </span>
                  )}
                  <button
                    className={`flag ${m.flagged ? 'on' : ''}`}
                    title={m.flagged ? 'Unflag' : 'Flag'}
                    onClick={(e) => {
                      e.stopPropagation()
                      onFlag(m)
                    }}
                  >
                    ⚑
                  </button>
                </div>
              </div>
            )
          })}
        </div>
        )
      })}
      {loadingMore && <div className="day">Loading older messages…</div>}
    </div>
  )
}

function groupByDay(messages: MessageSummary[]): [string, MessageSummary[]][] {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const t = today.getTime()
  const label = (ms: number): string => {
    if (ms >= t) return 'Today'
    if (ms >= t - 86_400_000) return 'Yesterday'
    if (ms >= t - 6 * 86_400_000) return 'This week'
    if (ms >= t - 30 * 86_400_000) return 'This month'
    return new Date(ms).toLocaleDateString([], { month: 'long', year: 'numeric' })
  }
  const out: [string, MessageSummary[]][] = []
  for (const m of messages) {
    const l = label(m.date)
    if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1].push(m)
    else out.push([l, [m]])
  }
  return out
}
