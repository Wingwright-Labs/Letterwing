import { useEffect, useState, type CSSProperties } from 'react'
import type { YearReview } from '@shared/surprises'
import { LogoSvg } from './EmptyLogo'
import { burst, onSurprise } from '../surprise'

type Effect = 'confetti' | 'flock' | 'big' | 'loop' | 'gold'

/** Each milestone has its own words and its own little show */
export const MILESTONE_NOTES: Record<number, { title: string; text: string; effect: Effect }> = {
  100: {
    title: '100 letters on the wing',
    text: 'Your 100th mail sent with Letterwing. The wing is warmed up.',
    effect: 'confetti'
  },
  500: {
    title: '500 letters: a whole flock',
    text: 'Five hundred mails sent with Letterwing, flying in formation.',
    effect: 'flock'
  },
  1000: {
    title: '1,000 letters on the wing',
    text: 'A thousand mails sent with Letterwing. Thanks for flying with us.',
    effect: 'big'
  },
  2500: {
    title: '2,500 letters: frequent flyer',
    text: 'Two and a half thousand mails sent with Letterwing. That calls for a loop-the-loop.',
    effect: 'loop'
  },
  5000: {
    title: '5,000 letters: the golden wing',
    text: "Five thousand mails sent with Letterwing. You've flown further than any carrier pigeon.",
    effect: 'gold'
  }
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** Year on the wing: the note for 31 December */
export function yearNote(r: YearReview): { title: string; text: string; effect: Effect } {
  const since = r.since > `${r.year}-01-01` ? ` (counted since ${new Date(`${r.since}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })})` : ''
  const month = r.busiestMonth ? `, most of them in ${MONTHS[r.busiestMonth.month]}` : ''
  const run = r.longest > 1 ? ` Your longest run: ${r.longest} working days in a row.` : ''
  return {
    title: `Your ${r.year} on the wing`,
    text: `${r.sent.toLocaleString()} ${r.sent === 1 ? 'mail' : 'mails'} sent with Letterwing${since}${month}.${run} See you in ${r.year + 1}.`,
    effect: 'confetti'
  }
}

type Fx = { id: number; kind: 'flutter' | 'heart' | 'crumple' | 'bin'; x: number; y: number; style?: CSSProperties }

/**
 * Little surprises that show over the main window: a note when a milestone of sent mail is reached (main tells
 * us) or for the year on 31 December; feathers or a heart off the Send button; a deleted mail crumpling into
 * the bin; the bin lid when Deleted Items is emptied. Each is drawn only while it plays. They never take the focus.
 */
export function SurpriseLayer() {
  const [note, setNote] = useState<{ title: string; text: string; effect: Effect } | null>(null)
  const [fx, setFx] = useState<Fx[]>([])

  useEffect(() => {
    const play = (f: Omit<Fx, 'id'>, ms = 1600) => {
      const id = Date.now() + Math.random()
      setFx((all) => [...all, { ...f, id }])
      window.setTimeout(() => setFx((all) => all.filter((p) => p.id !== id)), ms)
    }
    const offs = [
      onSurprise('milestone', (e) => MILESTONE_NOTES[e.n] && setNote(MILESTONE_NOTES[e.n])),
      onSurprise('year', (e) => setNote(yearNote(e.review))),
      onSurprise('flutter', ({ x, y }) => play({ kind: 'flutter', x, y })),
      onSurprise('heart', ({ x, y }) => play({ kind: 'heart', x, y }, 1900)),
      onSurprise('bin', ({ x, y }) => play({ kind: 'bin', x, y }, 1300)),
      onSurprise('crumple', ({ x, y, w, h, tx, ty }) =>
        play({ kind: 'crumple', x, y, style: { '--w': `${Math.min(w, 420)}px`, '--h': `${h}px`, '--tx': `${tx === null ? 0 : tx - x}px`, '--ty': `${ty === null ? 260 : ty - y}px` } as CSSProperties }, 1000)
      )
    ]
    return () => offs.forEach((off) => off())
  }, [])
  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(null), 12_000)
    return () => window.clearTimeout(t)
  }, [note])

  return (
    <div className="surprise-layer">
      {note && (
        <>
          {/* Behind the note, so the show bursts out around it */}
          <div className={`milestone-show milestone-${note.effect}`} aria-hidden="true">
            {(note.effect === 'confetti' || note.effect === 'big') &&
              burst(note.effect === 'big' ? 28 : 14, note.effect === 'big' ? 150 : 100, 1).map((s, i) => <span key={i} className={`confetti c${i % 4}`} style={s} />)}
            {note.effect === 'gold' && [0, 1, 2].flatMap((b) => burst(12, 70, b).map((s, i) => <span key={`${b}-${i}`} className={`spark s${b}`} style={s} />))}
            {note.effect === 'flock' &&
              [0, 1, 2, 3, 4].map((i) => (
                <span key={i} className="flock" style={{ animationDelay: `${i * 0.18}s`, top: `${8 + ((i * 13) % 40)}px` }}>
                  <LogoSvg width={24} />
                </span>
              ))}
          </div>
          <div className={`milestone milestone-${note.effect}`} role="status">
            <div className="milestone-logo">
              <LogoSvg width={56} gold={note.effect === 'gold'} />
            </div>
            <div className="milestone-text">
              <strong>{note.title}</strong>
              <span>{note.text}</span>
            </div>
            <button type="button" className="ghost icon milestone-close" aria-label="Close" title="Close" onClick={() => setNote(null)}>
              ✕
            </button>
          </div>
        </>
      )}
      {fx.map((f) => (
        <div key={f.id} className={`fx fx-${f.kind}`} style={{ left: f.x, top: f.y, ...f.style }} aria-hidden="true">
          {f.kind === 'flutter' &&
            burst(7, 90, 2).map((s, i) => (
              <svg key={i} className="feather-bit" style={s} width="20" height="20" viewBox="190 255 265 270">
                <path d="M418 520 C 330 470 240 380 196 262 C 290 300 380 360 448 440 Z" />
              </svg>
            ))}
          {f.kind === 'heart' && (
            <svg className="heart" width="22" height="20" viewBox="0 0 24 22">
              <path d="M12 21 C 4 15 0 11 0 6.5 C 0 3 2.7 0.5 6 0.5 C 8.4 0.5 10.6 1.9 12 4 C 13.4 1.9 15.6 0.5 18 0.5 C 21.3 0.5 24 3 24 6.5 C 24 11 20 15 12 21 Z" />
            </svg>
          )}
          {f.kind === 'crumple' && (
            <div className="paper">
              <svg className="ball" width="28" height="28" viewBox="0 0 28 28">
                <path d="M14 1 L 22 4 L 27 12 L 24 22 L 15 27 L 6 24 L 1 15 L 4 5 Z" />
                <path className="crease" d="M4 5 L 13 12 L 22 4 M13 12 L 15 27 M13 12 L 1 15 M13 12 L 24 22" />
              </svg>
            </div>
          )}
          {f.kind === 'bin' && (
            <>
              <svg className="bin" width="26" height="28" viewBox="0 0 26 28">
                <path className="lid" d="M2 7 H 24 M9 7 V 4 H 17 V 7" />
                <path d="M5 10 L 6.5 26 H 19.5 L 21 10" />
              </svg>
              {burst(6, 22, 4).map((s, i) => (
                <span key={i} className="puff" style={s} />
              ))}
            </>
          )}
        </div>
      ))}
    </div>
  )
}

/** Snooze nightcap (a little surprise): a sleepy envelope in a nightcap, waving from the snooze note */
export function SnoozeCap() {
  return (
    <svg className="snooze-cap" width="34" height="26" viewBox="0 0 34 26" aria-hidden="true">
      <rect className="env" x="2" y="10" width="22" height="15" rx="3" />
      <path className="env-flap" d="M3 11 L 13 18 L 23 11" />
      <path className="cap" d="M4 11 Q 10 0 22 3 Q 26 4 29 9 L 22 10 Z" />
      <circle className="bobble" cx="30" cy="10" r="2.6" />
      <path className="wave" d="M24 18 Q 29 16 31 12" />
    </svg>
  )
}
