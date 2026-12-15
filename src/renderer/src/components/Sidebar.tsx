import { useState } from 'react'
import { prefKey, type Account, type Folder, type FolderPref, type SavedSearch, type SyncStatus } from '@shared/types'
import { FolderIcon } from './FolderIcon'
import type { View } from '../App'
import { DRAG_TYPE } from './MessageList'
import { accountKey, FAVOURITES, SAVED, folderKey, parentsOf, setCollapsed, sortFolders, useCollapsed } from '../folderTree'

export { sortFolders }

const FOLDER_DRAG = 'application/x-letterwing-folder'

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
  /** A folder dragged onto another in the same list: put it in that one's place */
  onReorder(where: 'fav' | 'tree', moved: { account: Account; folder: Folder }, target: { account: Account; folder: Folder }): void
  /** A folder dropped onto the middle of another folder (or the account heading: the top level) goes inside it */
  onMoveInto(account: Account, folder: Folder, parent: Folder | null): void
  savedSearches: SavedSearch[]
  /** The search running now, to show which saved one it is */
  activeQuery: string
  onSavedSearch(s: SavedSearch): void
  onSavedSearchMenu(e: React.MouseEvent, s: SavedSearch): void
}

export function Sidebar({ accounts, folders, status, prefs, drawerOpen, outboxCount, view, onView, onAddAccount, onDropMessages, onFolderMenu, onAccountMenu, onUnifiedMenu, onFavourite, onReorder, onMoveInto, savedSearches, activeQuery, onSavedSearch, onSavedSearchMenu }: Props) {
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /** Dropping on a folder's middle puts the dragged folder inside it; its top and bottom edges reorder */
  const [dropInto, setDropInto] = useState(false)
  /** Mailboxes whose hidden folders are on show, to find or unhide them */
  const [showHidden, setShowHidden] = useState<Set<string>>(new Set())
  /** The folder being dragged to a new place, and which list it's in (folders only move among their siblings) */
  const [dragging, setDragging] = useState<{ where: 'fav' | 'tree'; account: Account; folder: Folder; group: string } | null>(null)
  const orderOf = (accountId: string) => (f: Folder) => prefs[prefKey(accountId, f.id)]?.order
  const collapsed = useCollapsed()
  const totalUnread = accounts.reduce((n, a) => n + (folders[a.id]?.find((f) => f.role === 'inbox')?.unread ?? 0), 0)

  // Favourites from every account, in the order they were added (or rearranged)
  const favourites = accounts
    .flatMap((a) => (folders[a.id] ?? []).map((f) => ({ a, f, order: prefs[prefKey(a.id, f.id)]?.favourite })))
    .filter((x): x is { a: Account; f: Folder; order: number } => x.order !== undefined)
    .sort((x, y) => x.order - y.order)

  /** Can the folder being dragged go inside this one? Not into itself, a folder inside it, or where it already is */
  const canNest = (a: Account, into: Folder | null): boolean => {
    if (!dragging || dragging.where !== 'tree' || dragging.account.id !== a.id || dragging.folder.role !== 'other') return false
    if ((into?.id ?? null) === dragging.folder.parentId) return false
    const all = folders[a.id] ?? []
    for (let p: string | null = into?.id ?? null; p; p = all.find((x) => x.id === p)?.parentId ?? null) if (p === dragging.folder.id) return false
    return true
  }
  /** The middle half of a row, rather than its top or bottom edge */
  const middle = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return e.clientY > r.top + r.height / 4 && e.clientY < r.bottom - r.height / 4
  }

  const folderButton = (a: Account, f: Folder, depth: number, where: 'fav' | 'tree', tree?: { parent: boolean; inside: number; group: string; hidden?: boolean }) => {
    const id = `${where}${a.id}${f.id}`
    // Favourites all share one list; folders only among their siblings in the same mailbox
    const group = where === 'fav' ? 'fav' : `${a.id}\u0000${tree?.group ?? ''}`
    const canDropFolder = !!dragging && dragging.group === group && dragging.folder.id !== f.id
    const canMoveInto = where === 'tree' && canNest(a, f)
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
        className={`folder ${view.accountId === a.id && view.folderId === f.id ? 'active' : ''} ${dropTarget === id ? (dragging && !dropInto ? 'drop-place' : 'drop') : ''} ${color ? 'colored' : ''} ${tree?.hidden ? 'is-hidden' : ''}`}
        style={{ paddingLeft: 14 + depth * 14, ...(color ? { ['--fc' as string]: color } : {}) }}
        data-role={f.role}
        data-account={a.id}
        title={where === 'fav' ? `${a.name} (${a.email}) · ${f.name}` : undefined}
        onClick={() => onView({ accountId: a.id, folderId: f.id })}
        onContextMenu={(e) => onFolderMenu(e, a, f)}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(FOLDER_DRAG, f.id)
          e.dataTransfer.effectAllowed = 'move'
          setDragging({ where, account: a, folder: f, group })
        }}
        onDragEnd={() => (setDragging(null), setDropTarget(null))}
        onDragOver={(e) => {
          const messages = e.dataTransfer.types.includes(DRAG_TYPE)
          const folder = e.dataTransfer.types.includes(FOLDER_DRAG)
          const into = folder && canMoveInto && (!canDropFolder || middle(e))
          if (!messages && !(folder && (canDropFolder || into))) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropTarget(id)
          setDropInto(into)
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => {
          setDropTarget(null)
          const raw = e.dataTransfer.getData(DRAG_TYPE)
          if (raw) return onDropMessages(JSON.parse(raw) as string[], a.id, f.id)
          if (dragging && canMoveInto && (!canDropFolder || middle(e))) onMoveInto(dragging.account, dragging.folder, f)
          else if (dragging && canDropFolder) onReorder(where, dragging, { account: a, folder: f })
          setDragging(null)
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
        <span className="ficon">
          <FolderIcon kind={f.role} filled={!!color} />
        </span>
        {/* Favourites say which mailbox they're from: "ISS - Inbox" */}
        <span className="fname">
          {where === 'fav' && (
            <span className="fav-acct" style={{ ['--acct' as string]: a.color }}>
              {a.label} -{' '}
            </span>
          )}
          {f.name}
        </span>
        {/* Drafts are never unread: say how many there are instead, in a quieter style */}
        {f.role === 'drafts' ? (
          f.total > 0 && (
            <span className="count total" title={`${f.total} draft${f.total === 1 ? '' : 's'}`}>
              {f.total}
            </span>
          )
        ) : (
          f.unread > 0 && f.role !== 'sent' && f.role !== 'trash' && <span className="count">{f.unread}</span>
        )}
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
      {/* All inboxes, the Outbox and Favourites stay put; the rest scrolls under them */}
      <div className="sidebar-top">
      <button className={`folder unified ${view.folderId === '*inbox' ? 'active' : ''}`} onClick={() => onView({ accountId: null, folderId: '*inbox' })} onContextMenu={onUnifiedMenu}>
        <span className="ficon">
          <FolderIcon kind="all" />
        </span>
        <span className="fname">All inboxes</span>
        {totalUnread > 0 && <span className="count">{totalUnread}</span>}
      </button>
      {(outboxCount > 0 || view.folderId === '*outbox') && (
        <button className={`folder outbox-link ${view.folderId === '*outbox' ? 'active' : ''}`} onClick={() => onView({ accountId: null, folderId: '*outbox' })}>
          <span className="ficon">
            <FolderIcon kind="outbox" />
          </span>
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
          {!collapsed.has(FAVOURITES) && <div className="fav-list">{favourites.map(({ a, f }) => folderButton(a, f, 0, 'fav'))}</div>}
        </section>
      )}
      </div>

      <div className="sidebar-scroll">

      {savedSearches.length > 0 && (
        <section className="saved-searches">
          <button className="section-head" aria-expanded={!collapsed.has(SAVED)} onClick={() => setCollapsed([SAVED], !collapsed.has(SAVED))}>
            <span className="twisty">{collapsed.has(SAVED) ? '▸' : '▾'}</span>🔎 Saved searches
          </button>
          {!collapsed.has(SAVED) &&
            savedSearches.map((s) => (
              <button
                key={s.id}
                className={`folder saved-search ${activeQuery.trim() === s.query.trim() ? 'active' : ''}`}
                style={{ paddingLeft: 14 }}
                title={s.query}
                onClick={() => onSavedSearch(s)}
                onContextMenu={(e) => onSavedSearchMenu(e, s)}
              >
                <span className="ficon">
                  <FolderIcon kind="search" />
                </span>
                <span className="fname">{s.name}</span>
              </button>
            ))}
        </section>
      )}

      {accounts.map((a) => {
        const all = folders[a.id] ?? []
        const list = sortFolders(all, orderOf(a.id))
        const parents = parentsOf(all)
        const st = status[a.id]
        const shutAccount = collapsed.has(accountKey(a.id))
        // Unread inside each folder's subfolders, for collapsed folders
        const byParent = new Map<string, Folder[]>()
        for (const f of all) if (f.parentId) byParent.set(f.parentId, [...(byParent.get(f.parentId) ?? []), f])
        const inside = (id: string): number => (byParent.get(id) ?? []).reduce((n, c) => n + (c.role === 'sent' || c.role === 'trash' ? 0 : c.unread) + inside(c.id), 0)
        // Hidden folders (and everything in them) stay out unless they're on show
        const hiddenCount = all.filter((f) => prefs[prefKey(a.id, f.id)]?.hidden).length
        const isHidden = (f: Folder): boolean => {
          for (let p: Folder | undefined = f; p; p = p.parentId ? all.find((x) => x.id === p!.parentId) : undefined) if (prefs[prefKey(a.id, p.id)]?.hidden) return true
          return false
        }
        const showingHidden = showHidden.has(a.id)
        // Leave out everything under a collapsed folder
        const shown: { folder: Folder; depth: number; parent: string | null }[] = []
        let hideBelow = Infinity
        for (const item of showingHidden ? list : list.filter((x) => !isHidden(x.folder))) {
          if (item.depth > hideBelow) continue
          hideBelow = Infinity
          shown.push(item)
          if (parents.has(item.folder.id) && collapsed.has(folderKey(prefKey(a.id, item.folder.id)))) hideBelow = item.depth
        }
        return (
          <section key={a.id} className="account" style={{ ['--acct' as string]: a.color }}>
            <button
              className={`account-head ${dropTarget === `acct${a.id}` ? 'drop' : ''}`}
              aria-expanded={!shutAccount}
              onClick={() => setCollapsed([accountKey(a.id)], !shutAccount)}
              onContextMenu={(e) => onAccountMenu(e, a)}
              // A folder dropped on the mailbox's heading goes to the top level
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(FOLDER_DRAG) || !canNest(a, null)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setDropTarget(`acct${a.id}`)
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={() => {
                setDropTarget(null)
                if (dragging && canNest(a, null)) onMoveInto(dragging.account, dragging.folder, null)
                setDragging(null)
              }}
            >
              <span className="twisty">{shutAccount ? '▸' : '▾'}</span>
              <span className="badge">{a.label}</span>
              {/* The address tells accounts apart (three Gmail accounts would all be called "Gmail") */}
              <span className="aname" title={a.name}>
                {a.email}
              </span>
              <span className={`dot ${st?.state ?? 'idle'}`} title={st?.message ?? st?.state ?? ''} />
            </button>
            {!shutAccount && shown.map(({ folder: f, depth, parent }) => folderButton(a, f, depth, 'tree', { parent: parents.has(f.id), inside: parents.has(f.id) ? inside(f.id) : 0, group: parent ?? '', hidden: showingHidden && isHidden(f) }))}
            {!shutAccount && hiddenCount > 0 && (
              <button
                className="hidden-folders"
                aria-pressed={showingHidden}
                title={showingHidden ? 'Hide them again' : 'Show them, to open or unhide one (right-click → Unhide folder)'}
                onClick={() =>
                  setShowHidden((s) => {
                    const next = new Set(s)
                    if (next.has(a.id)) next.delete(a.id)
                    else next.add(a.id)
                    return next
                  })
                }
              >
                {showingHidden ? 'Hide hidden folders' : `${hiddenCount} hidden folder${hiddenCount === 1 ? '' : 's'}`}
              </button>
            )}
          </section>
        )
      })}

      <button className="add-account" onClick={onAddAccount}>
        + Add account
      </button>
      </div>
    </nav>
  )
}
