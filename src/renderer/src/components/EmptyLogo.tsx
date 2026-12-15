import { useEffect, useId, useRef, useState } from 'react'
import type { Settings } from '@shared/types'
import { birthdayYears, lateNight, season, specialDay, surpriseOn, weekMood } from '@shared/surprises'
import { burst, onSurprise, reducedMotion } from '../surprise'
import { api } from '../api'

type Extras = { gold?: boolean; hat?: boolean; pink?: boolean; shades?: boolean; candle?: boolean; tongs?: boolean }

/**
 * The Letterwing logo, drawn in the theme's colours (styles.css, .lw-logo): the wing is the accent, lighter at
 * the tip; the envelope is light in dark themes and white with an outline in light ones. The extras are little
 * surprises: a gold wing (5,000 mails), a pink one (14 February), a Santa hat (December), sunglasses (Friday
 * afternoon), a birthday candle and braai tongs (Heritage Day).
 */
export function LogoSvg({ width, gold, hat, pink, shades, candle, tongs }: { width: number } & Extras) {
  // Each logo has its own gradient: several can be on screen at once
  const wing = `lw-wing-${useId().replace(/:/g, '')}`
  return (
    <svg className={`lw-logo${gold ? ' gold' : pink ? ' pink' : ''}`} viewBox="130 220 760 560" width={width} height={Math.round((width * 560) / 760)} aria-hidden="true">
      <defs>
        <linearGradient id={wing} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className="wing-light" />
          <stop offset="1" className="wing-dark" />
        </linearGradient>
      </defs>
      <g fill={`url(#${wing})`}>
        <path className="feather" d="M418 520 C 330 470 240 380 196 262 C 290 300 380 360 448 440 Z" />
        <path className="feather f2" d="M410 586 C 310 560 214 500 156 404 C 262 420 356 466 432 528 Z" opacity="0.85" />
        <path className="feather f3" d="M412 650 C 316 650 226 616 160 548 C 262 548 352 572 426 612 Z" opacity="0.7" />
      </g>
      <g transform="rotate(-12 600 560)">
        <rect className="envelope" x="388" y="410" width="460" height="310" rx="36" strokeWidth="5" />
        <path className="flap" d="M404 432 L 618 588 L 832 432" fill="none" strokeWidth="34" strokeLinecap="round" strokeLinejoin="round" />
        {tongs && (
          <g className="tongs">
            <ellipse cx="992" cy="632" rx="58" ry="20" fill="#9a4a2c" transform="rotate(-18 992 632)" />
            <path d="M952 640 Q 992 618 1034 616" fill="none" stroke="#c2673f" strokeWidth="5" strokeLinecap="round" />
            <g fill="none" stroke="#c3cad6" strokeWidth="18" strokeLinecap="round" strokeLinejoin="round">
              <path d="M640 676 L 940 600 L 976 604" />
              <path d="M640 676 L 948 666 L 982 652" />
            </g>
            <circle cx="640" cy="676" r="16" fill="#c3cad6" />
          </g>
        )}
        {shades && (
          <g className="shades">
            <rect x="508" y="606" width="96" height="50" rx="20" fill="#1c1f27" />
            <rect x="632" y="606" width="96" height="50" rx="20" fill="#1c1f27" />
            <path d="M600 622 Q 618 608 636 622" fill="none" stroke="#1c1f27" strokeWidth="9" />
            <path d="M524 618 L 552 618" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="7" strokeLinecap="round" />
            <path d="M648 618 L 676 618" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="7" strokeLinecap="round" />
          </g>
        )}
        {candle && (
          <g className="candle">
            <rect x="556" y="332" width="34" height="82" rx="8" fill="#ff8fb1" />
            <path d="M556 352 L 590 340 M556 380 L 590 368 M556 406 L 590 394" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="6" />
            <path d="M573 332 L 573 316" stroke="#4a4a4a" strokeWidth="4" />
            <path className="flame" d="M573 274 C 590 296 592 312 573 318 C 554 312 556 296 573 274 Z" fill="#ffb52e" />
          </g>
        )}
        {hat && (
          <g className="santa-hat">
            <path d="M716 404 Q 790 236 912 296 L 856 404 Z" fill="#d62f2f" />
            <rect x="700" y="388" width="172" height="40" rx="20" fill="#ffffff" />
            <circle cx="916" cy="298" r="28" fill="#ffffff" />
          </g>
        )}
      </g>
    </svg>
  )
}

/** When Letterwing was installed (its birthday): asked of main once per window */
let installed: Promise<number> | null = null

/**
 * The logo gliding in the empty reading pane, with the little surprises that live there: five clicks loop the
 * loop (a sixth sends it off and back), it leans towards the pointer, a moon late at night, a Santa hat and snow
 * in December, a wrong-way wing on 1 April, fireworks for the new year, a pink wing on 14 February, braai tongs
 * on Heritage Day, a birthday candle, Monday-morning coffee, Friday-afternoon sunglasses, and a flight across
 * when the Inbox is emptied. Only what's due is drawn. Still for anyone who has reduced motion turned on.
 */
export function EmptyLogo({ settings }: { settings: Settings | null }) {
  const now = new Date()
  const on = (k: Parameters<typeof surpriseOn>[1]) => surpriseOn(settings, k)
  const night = on('night') && lateNight(now)
  const when = on('seasonal') ? season(now) : null
  const special = on('specialDays') ? specialDay(now) : null
  const mood = weekMood(now)
  const coffee = mood === 'monday' && on('mondayCoffee')
  const shades = mood === 'friday' && on('fridayShades')
  const birthdayOn = on('birthday')
  const tilt = on('tilt')
  const [years, setYears] = useState(0)
  const [trick, setTrick] = useState<'loop' | 'away' | 'zero' | null>(null)
  const clicks = useRef<number[]>([])
  const looped = useRef(0)
  const box = useRef<HTMLDivElement>(null)
  const lean = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!birthdayOn) return setYears(0)
    installed ??= api.surpriseStats().then((s) => s.installed)
    let live = true
    void installed.then((t) => live && setYears(birthdayYears(new Date(), t)))
    return () => void (live = false)
  }, [birthdayOn])

  // Inbox zero (App says when): fly across, with a word
  useEffect(() => onSurprise('inboxZero', () => setTrick('zero')), [])
  useEffect(() => {
    if (!trick) return
    const t = window.setTimeout(() => setTrick(null), trick === 'zero' ? 5200 : trick === 'away' ? 2700 : 1700)
    return () => window.clearTimeout(t)
  }, [trick])

  // Follows the pointer: leans a little towards it (once a frame at most; styles only, no redraws)
  useEffect(() => {
    const pane = box.current?.parentElement
    const el = lean.current
    if (!tilt || !pane || !el || reducedMotion()) return
    let frame = 0
    let x = 0
    let y = 0
    const apply = () => {
      frame = 0
      const r = el.getBoundingClientRect()
      const dx = Math.max(-1, Math.min(1, (x - (r.left + r.width / 2)) / (pane.clientWidth / 2)))
      const dy = Math.max(-1, Math.min(1, (y - (r.top + r.height / 2)) / (pane.clientHeight / 2)))
      el.style.transform = `translate(${(dx * 12).toFixed(1)}px, ${(dy * 8).toFixed(1)}px) rotate(${(dx * 7).toFixed(1)}deg)`
    }
    const move = (e: MouseEvent) => {
      x = e.clientX
      y = e.clientY
      frame ||= requestAnimationFrame(apply)
    }
    const leave = () => {
      cancelAnimationFrame(frame)
      frame = 0
      el.style.transform = ''
    }
    pane.addEventListener('mousemove', move, { passive: true })
    pane.addEventListener('mouseleave', leave)
    return () => {
      cancelAnimationFrame(frame)
      pane.removeEventListener('mousemove', move)
      pane.removeEventListener('mouseleave', leave)
    }
  }, [tilt])

  const click = () => {
    if (!on('pet') || trick || reducedMotion()) return
    const at = Date.now()
    // A sixth click soon after the loop: off it goes, and back
    if (looped.current && at - looped.current < 6000) {
      looped.current = 0
      return setTrick('away')
    }
    clicks.current = [...clicks.current.filter((t) => at - t < 2500), at]
    if (clicks.current.length >= 5) {
      clicks.current = []
      looped.current = at
      setTrick('loop')
    }
  }

  const fireworks = special === 'newYearsEve' || special === 'newYear'
  const note =
    trick === 'zero'
      ? '✓ All clear: nothing left in your Inbox.'
      : night
        ? 'Even mail needs sleep.'
        : special
          ? { newYearsEve: 'Nearly a new year.', newYear: 'Happy New Year!', valentine: "Happy Valentine's Day.", heritage: "Happy Heritage Day. The braai's on." }[special]
          : years
            ? `${years === 1 ? 'One year' : `${years} years`} on the wing. Happy birthday, Letterwing.`
            : coffee
              ? 'Coffee first.'
              : shades
                ? 'Nearly the weekend.'
                : null

  return (
    <>
      {when === 'december' && (
        <div className="empty-snow" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} style={{ left: `${(i * 37 + 11) % 100}%`, animationDelay: `-${(i * 1.7) % 9}s`, animationDuration: `${7 + (i % 4)}s` }} />
          ))}
        </div>
      )}
      {fireworks && (
        <div className="empty-fireworks" aria-hidden="true">
          {[
            [24, 22],
            [74, 16],
            [52, 34]
          ].map(([left, top], b) => (
            <div key={b} className="firework" style={{ left: `${left}%`, top: `${top}%` }}>
              {burst(14, 80, b).map((s, i) => (
                <span key={i} className={`spark s${(i + b) % 3}`} style={{ ...s, animationDelay: `${b * 0.8}s` }} />
              ))}
            </div>
          ))}
        </div>
      )}
      <div ref={box} className={`empty-logo${night ? ' night' : ''}${when ? ` ${when}` : ''}${trick ? ` trick-${trick}` : ''}`} aria-hidden="true" onClick={click}>
        {night && (
          <div className="empty-night">
            <svg className="empty-moon" width="44" height="44" viewBox="0 0 64 64">
              <circle cx="32" cy="32" r="26" fill="#f3d77a" />
              <circle cx="44" cy="24" r="23" className="moon-cut" />
            </svg>
            {[0, 1, 2].map((i) => (
              <span key={i} className="empty-z" style={{ animationDelay: `${i * 1.5}s`, fontSize: 13 + i * 4 }}>
                z
              </span>
            ))}
          </div>
        )}
        <div className="empty-logo-trick">
          <div ref={lean} className="empty-logo-lean">
            <div className="empty-logo-fly">
              <LogoSvg
                width={220}
                hat={when === 'december'}
                pink={special === 'valentine'}
                tongs={special === 'heritage'}
                candle={years > 0}
                shades={shades && !night}
              />
            </div>
          </div>
        </div>
        {coffee && (
          <svg className="empty-coffee" width="46" height="54" viewBox="0 0 46 54">
            <path className="steam" d="M14 18 C 10 13 18 10 14 4" />
            <path className="steam s2" d="M22 18 C 18 13 26 10 22 4" />
            <path className="steam s3" d="M30 18 C 26 13 34 10 30 4" />
            <path d="M6 22 H 36 V 42 Q 36 50 28 50 H 14 Q 6 50 6 42 Z" className="cup" />
            <path d="M36 27 Q 45 27 44 35 Q 43 42 36 41" fill="none" className="cup-handle" strokeWidth="4" />
          </svg>
        )}
        <div className="empty-logo-shadow" />
        {note && <p className="empty-logo-note">{note}</p>}
      </div>
    </>
  )
}
