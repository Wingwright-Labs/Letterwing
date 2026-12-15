import { useEffect, useId, useRef, useState } from 'react'
import type { Settings } from '@shared/types'
import { lateNight, season, surpriseOn } from '@shared/surprises'
import { onSurprise } from '../surprise'

/**
 * The Letterwing logo, drawn in the theme's colours (styles.css, .lw-logo): the wing is the accent, lighter at
 * the tip; the envelope is light in dark themes and white with an outline in light ones. `gold` is the
 * 5,000-mails milestone's wing, `hat` December's.
 */
export function LogoSvg({ width, gold = false, hat = false }: { width: number; gold?: boolean; hat?: boolean }) {
  // Each logo has its own gradient: several can be on screen at once
  const wing = `lw-wing-${useId().replace(/:/g, '')}`
  return (
    <svg className={`lw-logo${gold ? ' gold' : ''}`} viewBox="130 220 760 560" width={width} height={Math.round((width * 560) / 760)} aria-hidden="true">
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

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The logo gliding in the empty reading pane, with the little surprises that live there: five clicks loop the
 * loop (a sixth sends it off and back), a moon late at night, a Santa hat and snow in December, a wrong-way wing
 * on 1 April, and a flight across when the Inbox is emptied. Still for anyone who has reduced motion turned on.
 */
export function EmptyLogo({ settings }: { settings: Settings | null }) {
  const now = new Date()
  const night = surpriseOn(settings, 'night') && lateNight(now)
  const when = surpriseOn(settings, 'seasonal') ? season(now) : null
  const pet = surpriseOn(settings, 'pet')
  const [trick, setTrick] = useState<'loop' | 'away' | 'zero' | null>(null)
  const clicks = useRef<number[]>([])
  const looped = useRef(0)

  // Inbox zero (App says when): fly across, with a word
  useEffect(() => onSurprise('inboxZero', () => setTrick('zero')), [])
  useEffect(() => {
    if (!trick) return
    const t = window.setTimeout(() => setTrick(null), trick === 'zero' ? 5200 : trick === 'away' ? 2700 : 1700)
    return () => window.clearTimeout(t)
  }, [trick])

  const click = () => {
    if (!pet || trick || reducedMotion()) return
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

  return (
    <>
      {when === 'december' && (
        <div className="empty-snow" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} style={{ left: `${(i * 37 + 11) % 100}%`, animationDelay: `-${(i * 1.7) % 9}s`, animationDuration: `${7 + (i % 4)}s` }} />
          ))}
        </div>
      )}
      <div className={`empty-logo${night ? ' night' : ''}${when ? ` ${when}` : ''}${trick ? ` trick-${trick}` : ''}`} aria-hidden="true" onClick={click}>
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
          <div className="empty-logo-fly">
            <LogoSvg width={220} hat={when === 'december'} />
          </div>
        </div>
        <div className="empty-logo-shadow" />
        {trick === 'zero' ? <p className="empty-logo-note">✓ All clear: nothing left in your Inbox.</p> : night && <p className="empty-logo-note">Even mail needs sleep.</p>}
      </div>
    </>
  )
}
