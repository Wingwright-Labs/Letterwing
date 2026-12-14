import type { FolderRole } from '@shared/types'

export type IconKind = FolderRole | 'all' | 'outbox' | 'search'

/**
 * Drawn folder icons. Unlike emoji they take a colour: a folder given a colour (right-click → Colour) has
 * its icon filled with it, and the name keeps the normal text colour.
 * body: the shape that's filled; outer: lines drawn in the icon colour; inner: lines drawn over the
 * filled shape, which turn to the background colour when it's filled so they still show.
 */
const SHAPES: Record<IconKind, { body: string; outer?: string; inner?: string }> = {
  other: { body: 'M1.5 4v8.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H7.5L6 2.5H2.5a1 1 0 0 0-1 1z' },
  inbox: { body: 'M1.5 9l2-5.5h9l2 5.5v3.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z', inner: 'M1.5 9H5l1 1.5h4L11 9h3.5' },
  all: { body: 'M1.5 10l2-5h9l2 5v3a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z', outer: 'M4 1.5h8', inner: 'M1.5 10H5l1 1.5h4l1-1.5h3.5' },
  drafts: { body: 'M3.5 1.5H10l2.5 2.5v10.5h-9z', inner: 'M5.5 7h5M5.5 9.5h5M5.5 12h3' },
  sent: { body: 'M14.5 1.5L1.5 7l5 2.5 2.5 5z', inner: 'M14.5 1.5l-8 8' },
  outbox: { body: 'M14.5 1.5L1.5 7l5 2.5 2.5 5z', inner: 'M14.5 1.5l-8 8' },
  archive: { body: 'M1.5 2.5h13v3h-13zM2.5 5.5h11v7.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z', inner: 'M6.5 8.5h3' },
  junk: { body: 'M8 1.8l6.8 12H1.2z', inner: 'M8 6v3.5M8 11.4v.2' },
  trash: { body: 'M3.5 4.5h9l-.8 9.5a.6.6 0 0 1-.6.5H4.9a.6.6 0 0 1-.6-.5z', outer: 'M2 4.5h12M6 4.5v-2h4v2', inner: 'M6.5 7v5M9.5 7v5' },
  search: { body: 'M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0z', outer: 'M10.3 10.3L14 14' }
}

export function FolderIcon({ kind, filled }: { kind: IconKind; filled?: boolean }) {
  const s = SHAPES[kind]
  return (
    <svg className={`folder-icon ${filled ? 'filled' : ''}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round">
      <path d={s.body} fill={filled ? 'currentColor' : 'none'} />
      {s.outer && <path d={s.outer} />}
      {s.inner && <path d={s.inner} stroke={filled ? 'var(--bg-1)' : 'currentColor'} />}
    </svg>
  )
}
