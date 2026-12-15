import type { Settings } from './types'

/**
 * Little surprises (Easter eggs). None of them touches, changes or sends mail, blocks anything you're doing, or
 * moves for anyone who asks the system to reduce motion. Settings → Appearance turns them off, all or each.
 */
export type SurpriseKey = 'pet' | 'inboxZero' | 'night' | 'seasonal' | 'paperPlane' | 'about' | 'milestones' | 'flutter'

export const SURPRISES: { key: SurpriseKey; name: string; help: string }[] = [
  { key: 'pet', name: 'Pet the envelope', help: 'Click the logo in the empty reading pane five times.' },
  { key: 'inboxZero', name: 'Inbox zero', help: 'Empty your Inbox: the envelope flies across once a day.' },
  { key: 'night', name: 'Late at night', help: 'Between midnight and 04:00 the logo glides under a moon.' },
  { key: 'seasonal', name: 'Seasonal wings', help: 'A Santa hat in December, a wrong-way wing on 1 April.' },
  { key: 'paperPlane', name: 'Paper plane', help: 'Search for "paper plane".' },
  { key: 'about', name: '/about', help: 'Type /about as a subject: a note only you see.' },
  { key: 'milestones', name: 'Milestones', help: 'Your 100th, 500th, 1,000th, 2,500th and 5,000th mail sent with Letterwing.' },
  { key: 'flutter', name: 'Shift + Send', help: 'Hold Shift while you click Send: a wing flutter instead of the sent sound.' }
]

/** Sent mails (counted on this computer, from when Letterwing started counting) that get a note of their own */
export const MILESTONES = [100, 500, 1000, 2500, 5000]

/** One more mail sent: the new count, and the milestone it reaches (once only), if any */
export function countSent(state: { sent: number; milestones: number[] }): { state: { sent: number; milestones: number[] }; reached: number | null } {
  const sent = state.sent + 1
  const reached = MILESTONES.find((n) => n === sent && !state.milestones.includes(n)) ?? null
  return { state: { sent, milestones: reached ? [...state.milestones, reached] : state.milestones }, reached }
}

export function surpriseOn(s: Pick<Settings, 'surprises'> | null | undefined, key: SurpriseKey): boolean {
  return !!s && s.surprises?.on !== false && !(s.surprises?.off ?? []).includes(key)
}

/** December: a Santa hat and snow. 1 April: the wing flaps the wrong way. */
export function season(d: Date): 'december' | 'april' | null {
  if (d.getMonth() === 11) return 'december'
  if (d.getMonth() === 3 && d.getDate() === 1) return 'april'
  return null
}

/** Between midnight and 04:00 */
export const lateNight = (d: Date): boolean => d.getHours() < 4
