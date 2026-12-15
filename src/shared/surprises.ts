import type { Settings } from './types'

/**
 * Little surprises (Easter eggs). None of them touches, changes or sends mail, blocks anything you're doing, or
 * moves for anyone who asks the system to reduce motion. Settings → Appearance turns them off, all or each.
 * They're kept light: no pictures or sound files (each is a few lines of SVG and CSS), nothing drawn that
 * isn't due, and no timers running in the background.
 */
export type SurpriseKey =
  | 'pet'
  | 'tilt'
  | 'night'
  | 'seasonal'
  | 'specialDays'
  | 'birthday'
  | 'mondayCoffee'
  | 'fridayShades'
  | 'inboxZero'
  | 'paperPlane'
  | 'noResults'
  | 'about'
  | 'flutter'
  | 'thanks'
  | 'crumple'
  | 'bin'
  | 'snooze'
  | 'milestones'
  | 'flightLog'
  | 'yearReview'

export const SURPRISE_GROUPS = ['The empty reading pane', 'As you work', 'Your numbers'] as const

export const SURPRISES: { key: SurpriseKey; name: string; help: string; group: 0 | 1 | 2 }[] = [
  { key: 'pet', group: 0, name: 'Pet the envelope', help: 'Click the logo five times.' },
  { key: 'tilt', group: 0, name: 'Follows the pointer', help: 'The logo leans towards your pointer.' },
  { key: 'night', group: 0, name: 'Late at night', help: 'Between midnight and 04:00 the logo glides under a moon.' },
  { key: 'seasonal', group: 0, name: 'Seasonal wings', help: 'A Santa hat in December, a wrong-way wing on 1 April.' },
  { key: 'specialDays', group: 0, name: 'Special days', help: 'Fireworks for the new year, a pink wing on 14 February, braai tongs on Heritage Day.' },
  { key: 'birthday', group: 0, name: "Letterwing's birthday", help: 'A candle on the envelope for a week, each year from the day you installed it.' },
  { key: 'mondayCoffee', group: 0, name: 'Monday coffee', help: 'Before 09:00 on a Monday, a coffee beside the logo.' },
  { key: 'fridayShades', group: 0, name: 'Friday sunglasses', help: 'From 16:00 on a Friday, the logo wears sunglasses.' },
  { key: 'inboxZero', group: 1, name: 'Inbox zero', help: 'Empty your Inbox: the envelope flies across, once a day.' },
  { key: 'paperPlane', group: 1, name: 'Paper plane', help: 'Search for "paper plane".' },
  { key: 'noResults', group: 1, name: 'No results', help: 'A search that finds nothing: the envelope gets out its binoculars.' },
  { key: 'about', group: 1, name: '/about', help: 'Type /about as a subject: a note only you see.' },
  { key: 'flutter', group: 1, name: 'Shift + Send', help: 'Hold Shift while you click Send: a wing flutter instead of the sent sound.' },
  { key: 'thanks', group: 1, name: 'Thank-you heart', help: 'Send a mail that says thank you or thanks: a heart floats off Send.' },
  { key: 'crumple', group: 1, name: 'Crumpled paper', help: 'Delete a mail: it scrunches into a ball and drops into Deleted Items.' },
  { key: 'bin', group: 1, name: 'Bin lid', help: 'Empty Deleted Items: the bin lid flaps shut with a puff.' },
  { key: 'snooze', group: 1, name: 'Snooze nightcap', help: 'Snooze a mail: an envelope in a nightcap waves from the note.' },
  { key: 'milestones', group: 2, name: 'Milestones', help: 'Your 100th, 500th, 1,000th, 2,500th and 5,000th mail sent with Letterwing.' },
  { key: 'flightLog', group: 2, name: 'Flight log', help: 'Your mail numbers, here in Settings and in /about.' },
  { key: 'yearReview', group: 2, name: 'Year on the wing', help: 'On 31 December, a note with your year in mail.' }
]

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

export type SpecialDay = 'newYearsEve' | 'newYear' | 'valentine' | 'heritage'

/** New Year's Eve from 20:00 and New Year's Day: fireworks. 14 February: a pink wing. 24 September: braai tongs. */
export function specialDay(d: Date): SpecialDay | null {
  const m = d.getMonth()
  const day = d.getDate()
  if (m === 11 && day === 31 && d.getHours() >= 20) return 'newYearsEve'
  if (m === 0 && day === 1) return 'newYear'
  if (m === 1 && day === 14) return 'valentine'
  if (m === 8 && day === 24) return 'heritage'
  return null
}

/** Monday before 09:00: coffee. Friday from 16:00: sunglasses. */
export function weekMood(d: Date): 'monday' | 'friday' | null {
  if (d.getDay() === 1 && d.getHours() < 9) return 'monday'
  if (d.getDay() === 5 && d.getHours() >= 16) return 'friday'
  return null
}

const DAY = 86_400_000

/** Letterwing's birthday: how many years since it was installed, during the week from each anniversary; else 0 */
export function birthdayYears(d: Date, installed: number): number {
  if (!installed) return 0
  const first = new Date(installed)
  for (const year of [d.getFullYear(), d.getFullYear() - 1]) {
    const anniversary = new Date(year, first.getMonth(), first.getDate())
    const into = (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - anniversary.getTime()) / DAY
    if (into >= 0 && into < 7) return Math.max(0, year - first.getFullYear())
  }
  return 0
}

/** Sent mails (counted on this computer, from when Letterwing started counting) that get a note of their own */
export const MILESTONES = [100, 500, 1000, 2500, 5000]

/** Sent mail, counted on this computer (main keeps it in surprises.json): for milestones and the flight log */
export interface SentLog {
  sent: number
  milestones: number[]
  /** Mails sent each day ('2026-12-15'), for the last 400 days */
  days: Record<string, number>
  /** Mails sent each month ('2026-12') */
  months: Record<string, number>
  /** The busiest day ever */
  busiest: { day: string; n: number } | null
  /** The longest run of working days with mail sent */
  longest: number
  /** The day counting started */
  since: string
  /** The year the year-on-the-wing note was last shown */
  yearShown: number
  /** Mail received in every mailbox (Junk and Deleted left out), each message once */
  received: Tally
  /** The day counting received mail started */
  receivedSince: string
  /** Each mailbox's sent and received mail, by account id */
  boxes: Record<string, { sent: Tally; received: Tally }>
}

/** Mail counted, each message once: the total, the last 400 days, each month and the busiest day */
export interface Tally {
  n: number
  days: Record<string, number>
  months: Record<string, number>
  busiest: { day: string; n: number } | null
}

export const emptyTally = (): Tally => ({ n: 0, days: {}, months: {}, busiest: null })

export const emptySentLog = (now: Date): SentLog => ({
  sent: 0,
  milestones: [],
  days: {},
  months: {},
  busiest: null,
  longest: 0,
  since: dayKey(now),
  yearShown: 0,
  received: emptyTally(),
  receivedSince: dayKey(now),
  boxes: {}
})

/** These mails, on the days they're dated, added to a tally (days older than 400 days are let go) */
export function addTo(t: Tally, dates: Date[], now: Date): Tally {
  const cutoff = dayKey(new Date(now.getTime() - 400 * DAY))
  const days: Record<string, number> = {}
  for (const [k, v] of Object.entries(t.days)) if (k >= cutoff) days[k] = v
  const months = { ...t.months }
  let busiest = t.busiest
  for (const d of dates) {
    const at = d.getTime() > now.getTime() ? now : d
    const day = dayKey(at)
    if (day < cutoff) continue
    days[day] = (days[day] ?? 0) + 1
    months[monthKey(at)] = (months[monthKey(at)] ?? 0) + 1
    if (!busiest || days[day] > busiest.n) busiest = { day, n: days[day] }
  }
  return { n: t.n + dates.length, days, months, busiest }
}

const box = (log: SentLog, accountId: string) => log.boxes[accountId] ?? { sent: emptyTally(), received: emptyTally() }

/** Mail that just arrived in a mailbox (already checked to be new, and not in Junk or Deleted) */
export function countReceived(log: SentLog, accountId: string, dates: Date[], now: Date): SentLog {
  if (!dates.length) return log
  const b = box(log, accountId)
  return { ...log, received: addTo(log.received, dates, now), boxes: { ...log.boxes, [accountId]: { ...b, received: addTo(b.received, dates, now) } } }
}

const pad = (n: number) => String(n).padStart(2, '0')
export const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const monthKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

/**
 * Working days in a row with mail sent, up to today. Weekends neither break a run nor add to it, and today
 * doesn't break one until it's over.
 */
export function streak(days: Record<string, number>, now: Date): number {
  let n = 0
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  for (let i = 0; i < 400; i++, d.setDate(d.getDate() - 1)) {
    const weekend = d.getDay() === 0 || d.getDay() === 6
    if (weekend) continue
    if (days[dayKey(d)]) n++
    else if (i > 0) break
  }
  return n
}

/** One more mail sent: the new log, and the milestone it reaches (once only), if any */
export function countSent(log: SentLog, now: Date, accountId?: string): { state: SentLog; reached: number | null } {
  const sent = log.sent + 1
  const reached = MILESTONES.find((n) => n === sent && !log.milestones.includes(n)) ?? null
  const today = dayKey(now)
  const cutoff = dayKey(new Date(now.getTime() - 400 * DAY))
  const days: Record<string, number> = {}
  for (const [k, v] of Object.entries(log.days)) if (k >= cutoff) days[k] = v
  days[today] = (days[today] ?? 0) + 1
  const month = monthKey(now)
  const months = { ...log.months, [month]: (log.months[month] ?? 0) + 1 }
  const busiest = !log.busiest || days[today] > log.busiest.n ? { day: today, n: days[today] } : log.busiest
  const state = { ...log, sent, days, months, busiest, longest: Math.max(log.longest, streak(days, now)), milestones: reached ? [...log.milestones, reached] : log.milestones }
  if (accountId) {
    const b = box(log, accountId)
    state.boxes = { ...log.boxes, [accountId]: { ...b, sent: addTo(b.sent, [now], now) } }
  }
  return { state, reached }
}

/** The flight log (Settings and /about): what's been sent, and when */
export interface FlightLog {
  sent: number
  since: string
  busiest: { day: string; n: number } | null
  longest: number
  current: number
  thisMonth: number
  /** Mails sent each of the last 30 days, oldest first */
  last30: number[]
  /** Mail received in every mailbox, counted from receivedSince */
  received: MailCounts
  receivedSince: string
  /** Each mailbox's own numbers (mail sent before 0.1.56 isn't in a mailbox's numbers) */
  boxes: { accountId: string; sent: MailCounts; received: MailCounts }[]
}

/** A tally as the flight log shows it */
export interface MailCounts {
  total: number
  thisMonth: number
  busiest: { day: string; n: number } | null
  /** Each of the last 30 days, oldest first */
  last30: number[]
}

const last30 = (days: Record<string, number>, now: Date) => Array.from({ length: 30 }, (_, i) => days[dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29 + i))] ?? 0)

export const mailCounts = (t: Tally, now: Date): MailCounts => ({ total: t.n, thisMonth: t.months[monthKey(now)] ?? 0, busiest: t.busiest, last30: last30(t.days, now) })

export function flightLog(log: SentLog, now: Date): FlightLog {
  return {
    sent: log.sent,
    since: log.since,
    busiest: log.busiest,
    longest: log.longest,
    current: streak(log.days, now),
    thisMonth: log.months[monthKey(now)] ?? 0,
    last30: last30(log.days, now),
    received: mailCounts(log.received, now),
    receivedSince: log.receivedSince,
    boxes: Object.entries(log.boxes).map(([accountId, b]) => ({ accountId, sent: mailCounts(b.sent, now), received: mailCounts(b.received, now) }))
  }
}

/** Year on the wing (31 December): the year's mail, from the months counted */
export interface YearReview {
  year: number
  sent: number
  busiestMonth: { month: number; n: number } | null
  longest: number
  since: string
}

export function yearReview(log: SentLog, now: Date): YearReview {
  const year = now.getFullYear()
  let sent = 0
  let busiestMonth: YearReview['busiestMonth'] = null
  for (let m = 0; m < 12; m++) {
    const n = log.months[`${year}-${pad(m + 1)}`] ?? 0
    sent += n
    if (n && (!busiestMonth || n > busiestMonth.n)) busiestMonth = { month: m, n }
  }
  return { year, sent, busiestMonth, longest: log.longest, since: log.since }
}
