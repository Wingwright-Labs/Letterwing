import { useState } from 'react'
import { prefKey, type Account, type Folder, type FolderPref, type FolderRole, type SyncStatus } from '@shared/types'
import type { View } from '../App'
import { DRAG_TYPE } from './MessageList'
import { accountKey, FAVOURITES, folderKey, parentsOf, setCollapsed, useCollapsed } from '../folderTree'

const ORDER: FolderRole[] = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash']
const ICON: Record<FolderRole, string> = { inbox: '📥', drafts: '📝', sent: '📤', archive: '🗄', junk: '⚠', trash: '🗑', other: '📁' }

interface Props {
  accounts: Account[]
  folders: Record<string, Folder[]>
  status: Record<string, SyncStatus>
  /** Favourites and colours */
  prefs: Record<string, FolderPref>
  /** Narrower layouts: the sidebar is a drawer, slid in when this is true */
  drawerOpen: boolean
  /** Messages waiting to be sent; the Outbox shows only while there are some */
  outboxCount: number
  view: View
  onView(v: View): void
  onAddAccount(): void
  /** Messages dropped onto a folder */
  onDropMessages(keys: string[], accountId: string, folderId: string): void
  /** Right-click (or the menu key) on a folder, an account heading or All inboxes */
  onFolderMenu(e: React.MouseEvent, account: Account, folder: Folder): void
  onAccountMenu(e: React.MouseEvent, account: Account): void
  onUnifiedMenu(e: React.MouseEvent): void
  /** Pin a folder to Favourites (or unpin it) */
  onFavourite(account: Account, folder: Folder, on: boolean): void
}

export function Sidebar({ accounts, folders, status, prefs, drawerOpen, outboxCount, view, onView, onAddAccount, onDropMessages, onFolderMenu, onAccountMenu, onUnifiedMenu, onFavourite }: Props) {
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const collapsed = useCollapsed()
  const totalUnread = accounts.reduce((n, a) => n + (folders[a.id]?.find((f) => f.role === 'inbox')?.unread ?? 0), 0)

  // Favourites from every account, in the order they were added (or rearranged)
  const favourites = accounts
    .flatMap((a) => (folders[a.id] ?? []).map((f) => ({ a, f, order: prefs[prefKey(a.id, f.id)]?.favourite })))
    .filter((x): x is { a: Account; f: Folder; order: number } => x.order !== undefined)
    .sort((x, y) => x.order - y.order)

  const folderButton = (a: Account, f: Folder, depth: number, where: 'fav' | 'tree', tree?: { parent: boolean; inside: number }) => {
    const id = `${where}${a.id}${f.id}`
    const color = prefs[prefKey(a.id, f.id)]?.color
    const key = folderKey(prefKey(a.id, f.id))
    const shut = !!tree?.parent && collapsed.has(key)
    return (
      <button
        key={id}
        aria-expanded={tree?.parent ? !shut : undefined}
        onKeyDown={(e) => {
          if (!tree?.parent) return
          if (e.key === 'ArrowLeft' && !shut) (e.preventDefault(), setCollapsed([key], true))
          if (e.key === 'ArrowRight' && shut) (e.preventDefault(), setCollapsed([key], false))
        }}
        className={`folder ${view.accountId === a.id && view.folderId === f.id ? 'active' : ''} ${dropTarget === id ? 'drop' : ''} ${color ? 'colored' : ''}`}
        style={{ paddingLeft: 14 + depth * 14, ...(color ? { ['--fc' as string]: color } : {}) }}
        title={where === 'fav' ? `${f.name} · ${a.email}` : undefined}
        onClick={() => onView({ accountId: a.id, folderId: f.id })}
        onContextMenu={(e) => onFolderMenu(e, a, f)}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropTarget(id)
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => {
          setDropTarget(null)
          const raw = e.dataTransfer.getData(DRAG_TYPE)
          if (raw) onDropMessages(JSON.parse(raw) as string[], a.id, f.id)
        }}
      >
        {where === 'tree' && (
          <span
            className={`twisty ${tree?.parent ? '' : 'leaf'}`}
            title={tree?.parent ? (shut ? 'Show subfolders' : 'Hide subfolders') : undefined}
            onClick={(e) => {
              if (!tree?.parent) return
              e.stopPropagation()
              setCollapsed([key], !shut)
            }}
          >
            {tree?.parent ? (shut ? '▸' : '▾') : ''}
          </span>
        )}
        <span className="ficon">{ICON[f.role]}</span>
        <span className="fname">{f.name}</span>
        {where === 'fav' && accounts.length > 1 && (
          <span className="badge small" style={{ ['--acct' as string]: a.color }}>
            {a.label}
          </span>
        )}
        {f.unread > 0 && f.role !== 'sent' && f.role !== 'trash' && <span className="count">{f.unread}</span>}
        {(() => {
          const pinned = prefs[prefKey(a.id, f.id)]?.favourite !== undefined
          return (
            <span
              className={`pin ${pinned ? 'on' : ''}`}
              role="button"
              title={pinned ? 'Remove from Favourites' : 'Pin to Favourites'}
              onClick={(e) => {
                e.stopPropagation()
                onFavourite(a, f, !pinned)
              }}
            >
              {pinned ? '★' : '☆'}
            </span>
          )
        })()}
        {shut && tree!.inside > 0 && (
          <span className="count inside" title={`${tree!.inside} unread in subfolders`}>
            +{tree!.inside}
          </span>
        )}
      </button>
    )
  }

  return (
    <nav className={`sidebar ${drawerOpen ? 'open' : ''}`}>
      <button className={`folder unified ${view.folderId === '*inbox' ? 'active' : ''}`} onClick={() => onView({ accountId: null, folderId: '*inbox' })} onContextMenu={onUnifiedMenu}>
        <span className="ficon">📬</span>
        <span className="fname">All inboxes</span>
        {totalUnread > 0 && <span className="count">{totalUnread}</span>}
      </button>
      {(outboxCount > 0 || view.folderId === '*outbox') && (
        <button className={`folder outbox-link ${view.folderId === '*outbox' ? 'active' : ''}`} onClick={() => onView({ accountId: null, folderId: '*outbox' })}>
          <span className="ficon">📤</span>
          <span className="fname">Outbox</span>
          {outboxCount > 0 && <span className="count">{outboxCount}</span>}
        </button>
      )}

      {favourites.length === 0 && accounts.length > 0 && (
        <section className="favourites">
          <div className="section-head">★ Favourites</div>
          <p className="hint fav-hint">Point at any folder and click ☆ to pin it here, for every mailbox.</p>
        </section>
      )}
      {favourites.length > 0 && (
        <section className="favourites">
          <button className="section-head" aria-expanded={!collapsed.has(FAVOURITES)} onClick={() => setCollapsed([FAVOURITES], !collapsed.has(FAVOURITES))}>
            <span className="twisty">{collapsed.has(FAVOURITES) ? '▸' : '▾'}</span>★ Favourites
          </button>
          {!collapsed.has(FAVOURITES) && favourites.map(({ a, f }) => folderButton(a, f, 0, 'fav'))}
        </section>
      )}

      {accounts.map((a) => {
        const all = folders[a.id] ?? []
        const list = sortFolders(all)
        const parents = parentsOf(all)
        const st = status[a.id]
        const shutAccount = collapsed.has(accountKey(a.id))
        // Unread inside each folder's subfolders, for collapsed folders
        const byParent = new Map<string, Folder[]>()
        for (const f of all) if (f.parentId) byParent.set(f.parentId, [...(byParent.get(f.parentId) ?? []), f])
        const inside = (id: string): number => (byParent.get(id) ?? []).reduce((n, c) => n + (c.role === 'sent' || c.role === 'trash' ? 0 : c.unread) + inside(c.id), 0)
        // Leave out everything under a collapsed folder
        const shown: { folder: Folder; depth: number }[] = []
        let hideBelow = Infinity
        for (const item of list) {
          if (item.depth > hideBelow) continue
          hideBelow = Infinity
          shown.push(item)
          if (parents.has(item.folder.id) && collapsed.has(folderKey(prefKey(a.id, item.folder.id)))) hideBelow = item.depth
        }
        return (
          <section key={a.id} className="account" style={{ ['--acct' as string]: a.color }}>
            <button className="account-head" aria-expanded={!shutAccount} onClick={() => setCollapsed([accountKey(a.id)], !shutAccount)} onContextMenu={(e) => onAccountMenu(e, a)}>
              <span className="twisty">{shutAccount ? '▸' : '▾'}</span>
              <span className="badge">{a.label}</span>
              {/* The address tells accounts apart (three Gmail accounts would all be called "Gmail") */}
              <span className="aname" title={a.name}>
                {a.email}
              </span>
              <span className={`dot ${st?.state ?? 'idle'}`} title={st?.message ?? st?.state ?? ''} />
            </button>
            {!shutAccount && shown.map(({ folder: f, depth }) => folderButton(a, f, depth, 'tree', { parent: parents.has(f.id), inside: parents.has(f.id) ? inside(f.id) : 0 }))}
          </section>
        )
      })}

      <button className="add-account" onClick={onAddAccount}>
        + Add account
      </button>
    </nav>
  )
}

/** Special folders first in a fixed order (with their subfolders under them), then the rest as a tree */
export function sortFolders(folders: Folder[]): { folder: Folder; depth: number }[] {
  const special = ORDER.flatMap((r) => folders.filter((f) => f.role === r))
  const rest = folders.filter((f) => f.role === 'other')
  const children = new Map<string | null, Folder[]>()
  const ids = new Set(folders.map((f) => f.id))
  for (const f of rest) {
    const parent = f.parentId && ids.has(f.parentId) ? f.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), f])
  }
  const out: { folder: Folder; depth: number }[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, depth: number): void => {
    for (const f of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
      if (seen.has(f.id)) continue // a loop in the server's folder list
      seen.add(f.id)
      out.push({ folder: f, depth })
      walk(f.id, depth + 1)
    }
  }
  for (const f of special) {
    out.push({ folder: f, depth: 0 })
    seen.add(f.id)
    walk(f.id, 1)
  }
  walk(null, 0)
  // Anything only reachable through a loop still shows
  for (const f of rest) if (!seen.has(f.id)) out.push({ folder: f, depth: 0 })
  return out
}
