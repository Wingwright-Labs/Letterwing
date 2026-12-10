import { useEffect, useState } from 'react'

/**
 * Which parts of the folder pane are collapsed: accounts ('a:<id>'), folders with subfolders ('f:<prefKey>')
 * and the favourites ('favourites'). Kept on this computer only, like window size.
 */
const STORE = 'letterwing.collapsed'
const EVENT = 'letterwing:collapse'

export const accountKey = (accountId: string) => `a:${accountId}`
export const folderKey = (prefKey: string) => `f:${prefKey}`
export const FAVOURITES = 'favourites'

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
