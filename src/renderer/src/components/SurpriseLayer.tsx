import { useEffect, useState, type CSSProperties } from 'react'
import { LogoSvg } from './EmptyLogo'
import { onSurprise } from '../surprise'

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

/** Pieces flying out from a point: each with its own direction, spin and colour */
function burst(n: number, spread: number, seed: number): CSSProperties[] {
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

/**
 * Little surprises that show over the main window: a note when a milestone of sent mail is reached (main tells
 * us), and feathers off the Send button when a mail is sent with Shift held. They never take the focus.
 */
export function SurpriseLayer() {
  const [milestone, setMilestone] = useState<number | null>(null)
  const [flutters, setFlutters] = useState<{ id: number; x: number; y: number }[]>([])

  useEffect(() => {
    const offMilestone = onSurprise('milestone', (e) => MILESTONE_NOTES[e.n] && setMilestone(e.n))
    const offFlutter = onSurprise('flutter', ({ x, y }) => {
      const id = Date.now() + Math.random()
      setFlutters((f) => [...f, { id, x, y }])
      window.setTimeout(() => setFlutters((f) => f.filter((p) => p.id !== id)), 1600)
    })
    return () => (offMilestone(), offFlutter())
  }, [])
  useEffect(() => {
    if (milestone === null) return
    const t = window.setTimeout(() => setMilestone(null), 12_000)
    return () => window.clearTimeout(t)
  }, [milestone])

  const note = milestone !== null ? MILESTONE_NOTES[milestone] : null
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
                <span
                  key={i}
                  className="flock"
                  style={{
                    animationDelay: `${i * 0.18}s`,
                    top: `${8 + ((i * 13) % 40)}px`
                  }}
                >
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
            <button type="button" className="ghost icon milestone-close" aria-label="Close" title="Close" onClick={() => setMilestone(null)}>
              ✕
            </button>
          </div>
        </>
      )}
      {flutters.map((f) => (
        <div key={f.id} className="flutter" style={{ left: f.x, top: f.y }} aria-hidden="true">
          {burst(7, 90, 2).map((s, i) => (
            <svg key={i} className="feather-bit" style={s} width="20" height="20" viewBox="190 255 265 270">
              <path d="M418 520 C 330 470 240 380 196 262 C 290 300 380 360 448 440 Z" />
            </svg>
          ))}
        </div>
      ))}
    </div>
  )
}
