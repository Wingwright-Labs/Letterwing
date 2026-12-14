import { useId } from 'react'

/**
 * The Letterwing logo gliding in the empty reading pane: the envelope floats, its wing feathers flap one after
 * another and a soft shadow follows. Drawn in the theme's colours (styles.css, .empty-logo), still for anyone
 * who has reduced motion turned on.
 */
export function EmptyLogo() {
  // Each logo has its own gradient: a pop-out window may show one too
  const wing = `empty-wing-${useId().replace(/:/g, '')}`
  return (
    <div className="empty-logo" aria-hidden="true">
      <div className="empty-logo-fly">
        <svg viewBox="130 220 760 560" width="220" height="162">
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
          </g>
        </svg>
      </div>
      <div className="empty-logo-shadow" />
    </div>
  )
}
