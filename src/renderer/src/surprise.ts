import type { CSSProperties } from 'react'
import type { YearReview } from '@shared/surprises'

/**
 * Little surprises, told between parts of a window: inbox zero (App → the empty reading pane), and the ones App's
 * surprise layer draws over the window: the Shift + Send flutter and the thank-you heart (from the editor), a
 * deleted mail crumpling into the bin and the bin lid (from App), milestones (from main) and the year's note.
 * Window events, so a screen test can start one too.
 */
export type SurpriseEvent =
  | { kind: 'inboxZero' }
  | { kind: 'flutter'; x: number; y: number }
  | { kind: 'heart'; x: number; y: number }
  /** From a message row (its centre and size) to the Deleted Items folder (tx, ty), or down and away */
  | { kind: 'crumple'; x: number; y: number; w: number; h: number; tx: number | null; ty: number | null }
  | { kind: 'bin'; x: number; y: number }
  | { kind: 'milestone'; n: number }
  | { kind: 'year'; review: YearReview }

const EVENT = 'letterwing:surprise'

export function surprise(e: SurpriseEvent): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: e }))
}

/** Listens for one kind; returns the function that stops listening */
export function onSurprise<K extends SurpriseEvent['kind']>(kind: K, fn: (e: Extract<SurpriseEvent, { kind: K }>) => void): () => void {
  const listen = (ev: Event) => {
    const d = (ev as CustomEvent<SurpriseEvent>).detail
    if (d?.kind === kind) fn(d as Extract<SurpriseEvent, { kind: K }>)
  }
  window.addEventListener(EVENT, listen)
  return () => window.removeEventListener(EVENT, listen)
}

/** Pieces flying out from a point: each with its own direction, spin and delay (CSS: --dx, --dy, --r) */
export function burst(n: number, spread: number, seed: number): CSSProperties[] {
  return Array.from({ length: n }, (_, i) => {
    const angle = ((i * 360) / n + seed * 37) * (Math.PI / 180)
    const dist = spread * (0.6 + ((i * 7 + seed) % 5) / 10)
    return {
      '--dx': `${Math.round(Math.cos(angle) * dist)}px`,
      '--dy': `${Math.round(Math.sin(angle) * dist)}px`,
      '--r': `${(i * 97 + seed * 31) % 360}deg`,
      animationDelay: `${(seed % 3) * 0.35}s`
    } as CSSProperties
  })
}

/** The sidebar's Deleted Items bin for an account (the first one showing), if it's on screen */
export function binOf(accountId: string): { x: number; y: number } | null {
  for (const el of document.querySelectorAll<HTMLElement>('.sidebar .folder[data-role="trash"]')) {
    if (el.dataset.account !== accountId) continue
    // The folder's bin icon, where there is one
    const r = (el.querySelector('svg') ?? el).getBoundingClientRect()
    if (r.width && r.height) return el.querySelector('svg') ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: r.left + 22, y: r.top + r.height / 2 }
  }
  return null
}

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
