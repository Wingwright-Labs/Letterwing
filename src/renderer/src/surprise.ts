/**
 * Little surprises, told between parts of a window: inbox zero (App → the empty reading pane), the Shift + Send
 * flutter (the editor → App's layer, which draws the feathers) and milestones (main → App's layer). Window
 * events, so a screen test can start one too.
 */
export type SurpriseEvent = { kind: 'inboxZero' } | { kind: 'flutter'; x: number; y: number } | { kind: 'milestone'; n: number }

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
