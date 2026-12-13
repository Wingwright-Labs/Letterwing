import { useEffect, useState } from 'react'
import type { Folder, FolderRole } from '@shared/types'

/**
 * Which parts of the folder pane are collapsed: accounts ('a:<id>'), folders with subfolders ('f:<prefKey>')
 * and the favourites ('favourites'). Kept on this computer only, like window size.
 */
const STORE = 'letterwing.collapsed'
const EVENT = 'letterwing:collapse'

export const accountKey = (accountId: string) => `a:${accountId}`
export const folderKey = (prefKey: string) => `f:${prefKey}`
export const FAVOURITES = 'favourites'
/** The Saved searches section, when collapsed */
export const SAVED = 'saved-searches'

function load(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]') as unknown
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Collapse (true) or expand (false) some parts; the sidebar follows */
export function setCollapsed(keys: string[], collapse: boolean): void {
  const s = load()
  for (const k of keys) collapse ? s.add(k) : s.delete(k)
  localStorage.setItem(STORE, JSON.stringify([...s]))
  window.dispatchEvent(new Event(EVENT))
}

export function useCollapsed(): Set<string> {
  const [set, setSet] = useState(load)
  useEffect(() => {
    const on = () => setSet(load())
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  return set
}

/** Folders (by id) that have subfolders */
export function parentsOf(folders: { id: string; parentId: string | null }[]): Set<string> {
  const ids = new Set(folders.map((f) => f.id))
  return new Set(folders.filter((f) => f.parentId && ids.has(f.parentId)).map((f) => f.parentId!))
}

/** Like Outlook: Inbox at the top, your own folders, then the rest of the special folders at the bottom */
const TOP: FolderRole[] = ['inbox']
const BOTTOM: FolderRole[] = ['drafts', 'sent', 'archive', 'junk', 'trash']

/**
 * The folder tree, like Outlook: Inbox first, then your own folders A to Z, then Drafts, Sent, Archive, Junk and
 * Deleted at the bottom; subfolders under their folder. Folders you've dragged into your own order (`orderOf`)
 * keep it among their siblings. `parent` is the folder each one is listed under (null at the top level).
 */
export function sortFolders(folders: Folder[], orderOf: (f: Folder) => number | undefined = () => undefined): { folder: Folder; depth: number; parent: string | null }[] {
  const rest = folders.filter((f) => f.role === 'other')
  const children = new Map<string | null, Folder[]>()
  const ids = new Set(folders.map((f) => f.id))
  for (const f of rest) {
    const parent = f.parentId && ids.has(f.parentId) ? f.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), f])
  }
  const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name)
  const top = [
    ...TOP.flatMap((r) => folders.filter((f) => f.role === r)),
    ...(children.get(null) ?? []).sort(byName),
    ...BOTTOM.flatMap((r) => folders.filter((f) => f.role === r))
  ]
  children.set(null, top)
  // Your own order wins; folders you haven't placed yet keep the usual order, after the placed ones
  const arranged = (list: Folder[]): Folder[] => {
    const placed = list.filter((f) => orderOf(f) !== undefined).sort((a, b) => orderOf(a)! - orderOf(b)!)
    return [...placed, ...list.filter((f) => orderOf(f) === undefined)]
  }
  const out: { folder: Folder; depth: number; parent: string | null }[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, depth: number): void => {
    const list = children.get(parent) ?? []
    for (const f of arranged(parent === null ? list : [...list].sort(byName))) {
      if (seen.has(f.id)) continue // a loop in the server's folder list
      seen.add(f.id)
      out.push({ folder: f, depth, parent })
      walk(f.id, depth + 1)
    }
  }
  walk(null, 0)
  // Anything only reachable through a loop still shows
  for (const f of rest) if (!seen.has(f.id)) out.push({ folder: f, depth: 0, parent: null })
  return out
}
