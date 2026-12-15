import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  /** A bar above the list (Show conversation: what's shown, and ✕ to go back) */
  banner?: React.ReactNode
  /** Each row's folder name, when the list mixes folders (Show conversation) */
  folderOf?: (m: MessageSummary) => string | undefined
  /** A search that found nothing gets the binoculars (a little surprise) */
  noResults?: boolean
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

type Item = { kind: 'day'; key: string; label: string; group: MessageSummary[] } | { kind: 'msg'; key: string; m: MessageSummary }

const DAY_H = 28
/** Rows drawn above and below what's on screen, in pixels */
const OVERSCAN = 800

/**
 * Only the rows on screen (and a little either side) are drawn: a folder with tens of thousands of
 * loaded messages scrolls as easily as a short one. Row heights are measured as they're drawn.
 */
export function MessageList(props: Props) {
  const { messages, primary, selected, accounts, showAccount, loadingMore, onEndReached, notice, categoryColors, banner, folderOf, noResults } = props
  const listRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [shut, setShut] = useState(loadGroups)
  const saveShut = (next: Set<string>) => {
    localStorage.setItem(GROUPS, JSON.stringify([...next]))
    setShut(next)
  }
  // A conversation from several folders is in date order only: no Pinned group
  const groups = useMemo(() => groupByDay(messages, !folderOf), [messages, !folderOf])
  // Handlers through a ref, so rows only redraw when their own message changes
  const live = useRef(props)
  live.current = props

  const items = useMemo(() => {
    const out: Item[] = []
    for (const [label, group] of groups) {
      out.push({ kind: 'day', key: `day:${label}`, label, group })
      if (!shut.has(label)) for (const m of group) out.push({ kind: 'msg', key: m.key, m })
    }
    return out
  }, [groups, shut])

  // Measured heights; rows not drawn yet use the average
  const heights = useRef(new Map<string, number>())
  const [measured, setMeasured] = useState(0)
  const [view, setView] = useState({ top: 0, height: 800 })
  const layout = useMemo(() => {
    let sum = 0
    let n = 0
    for (const [k, h] of heights.current) if (!k.startsWith('day:')) (sum += h), n++
    const guess = n ? sum / n : 64
    const offsets = new Float64Array(items.length + 1)
    for (let i = 0; i < items.length; i++) offsets[i + 1] = offsets[i] + (heights.current.get(items[i].key) ?? (items[i].kind === 'day' ? DAY_H : guess))
    return offsets
  }, [items, measured])
  const total = layout[items.length]

  // First item whose bottom is below `y`
  const indexAt = (y: number): number => {
    let lo = 0
    let hi = items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (layout[mid + 1] <= y) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const first = indexAt(Math.max(0, view.top - OVERSCAN))
  const last = Math.min(items.length, indexAt(view.top + view.height + OVERSCAN) + 1)
  const shown = items.slice(first, last)
  // The group the top of the screen is in: its heading stays pinned while its own heading is scrolled away
  const topIndex = indexAt(view.top)
  let pin: Extract<Item, { kind: 'day' }> | null = null
  for (let i = Math.min(topIndex, items.length - 1); i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'day') {
      pin = it
      break
    }
  }

  // Where the list was scrolled to, while it could be seen: hiding it (the Calendar) sets it back to the top
  const scrolledTo = useRef(0)
  const readView = () => {
    const el = listRef.current
    // Hidden: nothing to read, and what it would say (no height, scrolled to the top) isn't where the list is
    if (!el || !el.clientHeight) return
    scrolledTo.current = el.scrollTop
    const top = el.scrollTop - (innerRef.current?.offsetTop ?? 0)
    setView((v) => (v.top === top && v.height === el.clientHeight ? v : { top, height: el.clientHeight }))
  }
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    // A frame later, so the redraw it causes isn't inside the resize notification (that warns of a loop)
    let frame = 0
    let wasHidden = !el.clientHeight
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const hidden = !el.clientHeight
        // Shown again: back to where it was
        if (wasHidden && !hidden && el.scrollTop !== scrolledTo.current) el.scrollTop = scrolledTo.current
        wasHidden = hidden
        readView()
      })
    })
    ro.observe(el)
    readView()
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [messages.length > 0])

  // Measure what was drawn. Not while the list is hidden (the Calendar is open): everything measures 0 then, and those
  // heights would stay, leaving the list drawn in the wrong place until a restart.
  useLayoutEffect(() => {
    if (!listRef.current?.clientHeight) return
    let changed = false
    for (const el of innerRef.current?.querySelectorAll<HTMLElement>(':scope > [data-vkey]') ?? []) {
      const h = el.getBoundingClientRect().height
      const k = el.dataset.vkey!
      if (h < 1) continue
      if (Math.abs((heights.current.get(k) ?? -1) - h) > 0.5) {
        heights.current.set(k, h)
        changed = true
      }
    }
    if (changed) setMeasured((n) => n + 1)
  })

  // Moving onto a message (arrow keys, a notification) in a collapsed group opens the group
  useEffect(() => {
    const g = groups.find(([, list]) => list.some((m) => m.key === primary))
    if (g && shut.has(g[0])) {
      const next = new Set(shut)
      next.delete(g[0])
      saveShut(next)
    }
  }, [primary])

  // Keep the keyboard selection in view (it may not be drawn yet, so this works from the layout)
  useEffect(() => {
    const el = listRef.current
    const i = items.findIndex((it) => it.key === primary)
    if (!el || i < 0) return
    const base = innerRef.current?.offsetTop ?? 0
    const top = base + layout[i] - DAY_H // room for the pinned heading
    const bottom = base + layout[i + 1]
    if (top < el.scrollTop) el.scrollTop = top
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
  }, [primary, items])

  // A short list that doesn't fill the pane can't be scrolled, so ask for more straight away
  useEffect(() => {
    const el = listRef.current
    if (el && messages.length && el.scrollHeight <= el.clientHeight) onEndReached()
  }, [messages.length])

  if (!messages.length)
    return (
      <div className="message-list empty">
        {banner}
        {notice ? <div className="list-notice">{notice}</div> : null}
        {loadingMore ? 'Loading…' : notice?.startsWith('Searching') ? '' : noResults ? <NoResults /> : 'Nothing here.'}
      </div>
    )

  const toggleGroup = (label: string) => {
    const next = new Set(shut)
    next.has(label) ? next.delete(label) : next.add(label)
    saveShut(next)
  }
  const toggleAll = () => {
    const anyOpen = groups.some(([l]) => !shut.has(l))
    saveShut(anyOpen ? new Set([...shut, ...groups.map(([l]) => l)]) : new Set([...shut].filter((l) => !groups.some(([g]) => g === l))))
  }
  const head = (it: Extract<Item, { kind: 'day' }>, vkey?: string) => (
    <DayHead key={vkey ? it.key : 'pin'} vkey={vkey} label={it.label} group={it.group} closed={shut.has(it.label)} onToggle={toggleGroup} onAll={toggleAll} />
  )

  return (
    <div
      className="message-list"
      ref={listRef}
      role="listbox"
      aria-label="Messages"
      aria-multiselectable="true"
      onScroll={(e) => {
        const el = e.currentTarget
        readView()
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) onEndReached()
      }}
    >
      {banner}
      {notice && <div className="list-notice">{notice}</div>}
      <div ref={innerRef} className="vlist" style={{ height: total }}>
        {pin && first > items.indexOf(pin) && <div className="day-pin">{head(pin)}</div>}
        <div style={{ height: layout[first] }} aria-hidden="true" />
        {shown.map((it) =>
          it.kind === 'day' ? (
            head(it, it.key)
          ) : (
            <Row
              key={it.key}
              m={it.m}
              acct={showAccount ? accounts[it.m.accountId] : undefined}
              active={selected.has(it.key)}
              primary={it.key === primary}
              colors={categoryColors?.[it.m.accountId]}
              folder={folderOf?.(it.m)}
              live={live}
            />
          )
        )}
      </div>
      {loadingMore && <div className="day">Loading older messages…</div>}
    </div>
  )
}

function DayHead({ vkey, label, group, closed, onToggle, onAll }: { vkey?: string; label: string; group: MessageSummary[]; closed: boolean; onToggle(l: string): void; onAll(): void }) {
  const unreadHere = closed ? group.filter((m) => (m.threadUnread !== undefined ? m.threadUnread > 0 : m.unread)).length : 0
  return (
    <button
      className="day"
      data-vkey={vkey}
      aria-expanded={!closed}
      title={closed ? 'Show these messages (right-click: all groups)' : 'Hide these messages (right-click: all groups)'}
      onClick={() => onToggle(label)}
      onContextMenu={(e) => {
        // Right-click: all groups at once
        e.preventDefault()
        onAll()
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
  )
}

interface RowProps {
  m: MessageSummary
  acct: Account | undefined
  active: boolean
  primary: boolean
  colors: Record<string, string> | undefined
  /** Which folder it's in, when the list mixes folders */
  folder?: string
  live: React.RefObject<Props>
}

const Row = memo(function Row({ m, acct, active, primary, colors, folder, live }: RowProps) {
  const unread = m.threadUnread !== undefined ? m.threadUnread > 0 : m.unread
  const p = () => live.current!
  return (
    <div
      className={`msg ${unread ? 'unread' : ''} ${active ? 'active' : ''} ${primary ? 'primary' : ''}`}
      role="option"
      aria-selected={active}
      aria-label={`${unread ? 'Unread, ' : ''}${who(m.from)}, ${m.subject}, ${shortDate(m.date)}${m.flagged ? ', flagged' : ''}${m.hasAttachments ? ', has attachments' : ''}`}
      draggable
      onDragStart={(e) => {
        const sel = p().selected
        const keys = sel.has(m.key) ? [...sel] : [m.key]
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
      onClick={(e) => p().onSelect(m, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single')}
      onDoubleClick={() => p().onOpen(m)}
      onContextMenu={(e) => p().onMenu(e, m)}
      data-key={m.key}
      data-vkey={m.key}
    >
      <div className="avatar" aria-hidden="true" style={{ ['--h' as string]: hue(m.from?.address ?? '') }}>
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
          {m.muted && (
            <span className="mark-muted" title="Muted: new mail in this conversation arrives read, with no notification">
              🔕
            </span>
          )}
          {m.pinned && (
            <span className="mark-pinned" title="Pinned to the top">
              📌
            </span>
          )}
          {folder && (
            <span className="folder-tag" title={`In ${folder}`}>
              {folder}
            </span>
          )}
          <span className="date">{shortDate(m.date)}</span>
        </div>
        <div className="subject">
          {m.categories?.map((c) => (
            <span key={c} className="category" style={{ ['--cat' as string]: colors?.[c] ?? '#7a7a7a' }} title={`Category: ${c}`}>
              {c}
            </span>
          ))}
          {m.subject}
        </div>
        {m.preview && <div className="preview">{m.preview}</div>}
      </div>
      <div className="msg-side">
        {acct && (
          <span className="badge small" style={{ ['--acct' as string]: acct.color }} title={acct.name}>
            {acct.label}
          </span>
        )}
        <button
          className={`flag ${m.flagged ? 'on' : ''}`}
          title={m.flagged ? 'Unflag' : 'Flag'}
          aria-label={m.flagged ? 'Unflag' : 'Flag'}
          aria-pressed={m.flagged}
          onClick={(e) => {
            e.stopPropagation()
            p().onFlag(m)
          }}
        >
          ⚑
        </button>
      </div>
    </div>
  )
})

function groupByDay(messages: MessageSummary[], pinGroup = true): [string, MessageSummary[]][] {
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
    // Pinned mail comes first in a folder, so it forms one group at the top (search results stay in date order)
    const l = pinGroup && m.pinned && (!out.length || out[out.length - 1][0] === 'Pinned') ? 'Pinned' : label(m.date)
    if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1].push(m)
    else out.push([l, [m]])
  }
  return out
}

/** No results (a little surprise): the envelope looks for it through binoculars */
function NoResults() {
  return (
    <div className="no-results">
      <svg width="84" height="64" viewBox="0 0 84 64" aria-hidden="true">
        <rect className="env" x="14" y="26" width="56" height="36" rx="6" />
        <path className="env-flap" d="M17 29 L 42 46 L 67 29" />
        <g className="look">
          <rect className="bino" x="22" y="6" width="17" height="22" rx="6" />
          <rect className="bino" x="45" y="6" width="17" height="22" rx="6" />
          <rect className="bino" x="37" y="12" width="10" height="8" rx="2" />
          <circle className="lens" cx="30.5" cy="11" r="5" />
          <circle className="lens" cx="53.5" cy="11" r="5" />
        </g>
      </svg>
      <span>No letters found. Maybe they're still on the wing.</span>
    </div>
  )
}
