import { forwardRef, useEffect, useRef, useState } from 'react'
import type { Account } from '@shared/types'
import { emptyQuery, formatQuery, parseDay, parseQuery, type SearchQuery } from '@shared/search'

export type SearchScope = 'all' | 'folder'

interface Props {
  query: string
  onQuery(q: string): void
  scope: SearchScope
  onScope(s: SearchScope): void
  /** The folder being shown, for "This folder"; null in All inboxes */
  folderName: string | null
  accounts: Account[]
  /** Keep what's typed as a saved search in the folder list; absent when it already is one */
  onSave?(): void
  /** Little surprises: a paper plane when the search is "paper plane" */
  paperPlane?: boolean
}

const day = (ms?: number) => {
  if (ms === undefined) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The search box, with where to look and a panel that writes the search words (from:, has:attachment...) */
export const SearchBox = forwardRef<HTMLInputElement, Props>(function SearchBox({ query, onQuery, scope, onScope, folderName, accounts, onSave, paperPlane = false }, ref) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<SearchQuery>(emptyQuery())
  const panel = useRef<HTMLDivElement>(null)

  // The panel starts from what's typed
  useEffect(() => {
    if (open) setDraft(parseQuery(query))
  }, [open])

  // Click outside closes the panel
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('.search-filters-btn')) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const set = (patch: Partial<SearchQuery>) => setDraft((d) => ({ ...d, ...patch }))
  const list = (s: string) => (s.trim() ? [s.trim()] : [])
  const apply = () => {
    onQuery(formatQuery(draft))
    setOpen(false)
  }

  // Search for "paper plane" (a little surprise): one flies off the search bar
  const [flight, setFlight] = useState(0)
  const planeWord = paperPlane && query.trim().toLowerCase() === 'paper plane'
  useEffect(() => {
    if (planeWord) setFlight((n) => n + 1)
  }, [planeWord])

  return (
    <div className="search-wrap">
      {planeWord && flight > 0 && (
        <svg key={flight} className="paper-plane" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2.5 11.2 L21 3 L15.5 21 L11.2 13.4 Z" fill="currentColor" />
        </svg>
      )}
      <input
        ref={ref}
        className="search"
        placeholder={scope === 'folder' && folderName ? `Search ${folderName}` : 'Search all mail'}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && query) {
            e.stopPropagation()
            onQuery('')
          }
        }}
        title="Search words: from:  to:  subject:  has:attachment  is:unread  is:flagged  after:2026-01-31  before:  in:folder  mailbox:ISS"
      />
      {folderName && (
        <select className="search-scope" value={scope} onChange={(e) => onScope(e.target.value as SearchScope)} title="Where to search">
          <option value="all">All mail</option>
          <option value="folder">This folder</option>
        </select>
      )}
      {query.trim() && onSave && (
        <button type="button" className="ghost search-save" title="Keep this search in the folder list" onClick={onSave}>
          ☆ Save
        </button>
      )}
      <button type="button" className={`ghost search-filters-btn ${open ? 'on' : ''}`} title="Search by sender, attachment, date…" onClick={() => setOpen(!open)}>
        Filters ▾
      </button>
      {open && (
        <div className="search-panel" ref={panel} onKeyDown={(e) => e.key === 'Enter' && apply()}>
          <label>
            From
            <input value={draft.from[0] ?? ''} placeholder="name, address or @company.com" onChange={(e) => set({ from: list(e.target.value) })} autoFocus />
          </label>
          <label>
            To or Cc
            <input value={draft.to[0] ?? ''} placeholder="name or address" onChange={(e) => set({ to: list(e.target.value) })} />
          </label>
          <label>
            Subject has
            <input value={draft.subject[0] ?? ''} onChange={(e) => set({ subject: list(e.target.value) })} />
          </label>
          <label>
            Words anywhere
            <input value={draft.words.join(' ')} placeholder="in the subject, people or text" onChange={(e) => set({ words: e.target.value.split(/\s+/).filter(Boolean) })} />
          </label>
          <div className="row">
            <label>
              From date
              <input type="date" value={day(draft.after)} onChange={(e) => set({ after: parseDay(e.target.value) })} />
            </label>
            <label>
              Up to date
              <input
                type="date"
                // Shown as the last day included; stored as the day after (before: is exclusive)
                value={draft.before !== undefined ? day(draft.before - 86_400_000) : ''}
                onChange={(e) => {
                  const d = parseDay(e.target.value)
                  set({ before: d === undefined ? undefined : d + 86_400_000 })
                }}
              />
            </label>
          </div>
          <div className="search-checks">
            <label className="check">
              <input type="checkbox" checked={!!draft.attachment} onChange={(e) => set({ attachment: e.target.checked || undefined })} />
              Has attachments
            </label>
            <label className="check">
              <input type="checkbox" checked={draft.unread === true} onChange={(e) => set({ unread: e.target.checked ? true : undefined })} />
              Unread
            </label>
            <label className="check">
              <input type="checkbox" checked={!!draft.flagged} onChange={(e) => set({ flagged: e.target.checked || undefined })} />
              Flagged
            </label>
          </div>
          {accounts.length > 1 && (
            <label>
              Mailbox
              <select value={draft.mailbox ?? ''} onChange={(e) => set({ mailbox: e.target.value || undefined })}>
                <option value="">All mailboxes</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.email}>
                    {a.name} ({a.email})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Folder <small className="hint">(a name or part of one, e.g. Sent)</small>
            <input value={draft.folder ?? ''} placeholder="Every folder" onChange={(e) => set({ folder: e.target.value.trim() || undefined })} />
          </label>
          <div className="row search-panel-buttons">
            <button type="button" className="ghost" onClick={() => setDraft(emptyQuery())}>
              Clear
            </button>
            <span className="grow" />
            <button type="button" className="primary" onClick={apply}>
              Search
            </button>
          </div>
          <p className="hint">
            You can also type these in the search box: <code>from:</code> <code>to:</code> <code>subject:</code> <code>has:attachment</code> <code>is:unread</code> <code>is:flagged</code>{' '}
            <code>after:2026-01-31</code> <code>before:</code> <code>in:Sent</code>
          </p>
        </div>
      )}
    </div>
  )
})
