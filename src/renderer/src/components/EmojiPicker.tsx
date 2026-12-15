import { useEffect, useRef, useState } from 'react'
import { EMOJI_GROUPS, findEmoji, recentEmoji, rememberEmoji } from '../emoji'

/**
 * 😊 in the formatting bar: a search box and a grid of emoji by group (recently used first). Picking one puts it
 * at the cursor in the editor; Esc or a click elsewhere closes it.
 */
export function EmojiPicker({ onOpen, onPick }: { onOpen(): void; onPick(emoji: string): void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  // Opens to the right of 😊, or to its left when there's no room (😊 near the window's right edge)
  const [leftward, setLeftward] = useState(false)
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  const pick = (e: string) => {
    rememberEmoji(e)
    setOpen(false)
    setQuery('')
    onPick(e)
  }
  const cell = (e: string) => (
    <button key={e} type="button" className="emoji-cell" title={e} aria-label={e} onMouseDown={(ev) => ev.preventDefault()} onClick={() => pick(e)}>
      {e}
    </button>
  )
  const recent = recentEmoji()
  const found = findEmoji(query)

  return (
    <span className="emoji-anchor" ref={box}>
      <button
        type="button"
        title="Emoji"
        aria-label="Emoji"
        aria-expanded={open}
        aria-haspopup="dialog"
        onMouseDown={(e) => {
          e.preventDefault()
          if (!open) {
            onOpen()
            setLeftward(e.currentTarget.getBoundingClientRect().left + 330 > window.innerWidth)
          }
          setOpen(!open)
        }}
      >
        😊
      </button>
      {open && (
        <div
          className={`emoji-picker${leftward ? ' leftward' : ''}`}
          role="dialog"
          aria-label="Emoji"
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setOpen(false), onPick(''))
          }}
        >
          <input
            type="search"
            placeholder="Find an emoji"
            aria-label="Find an emoji"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) (e.preventDefault(), pick(found[0]))
            }}
          />
          <div className="emoji-scroll">
            {query.trim() ? (
              found.length ? (
                <div className="emoji-grid">{found.map(cell)}</div>
              ) : (
                <p className="hint">No emoji matches "{query.trim()}".</p>
              )
            ) : (
              <>
                {recent.length > 0 && (
                  <>
                    <h4>Recently used</h4>
                    <div className="emoji-grid">{recent.map(cell)}</div>
                  </>
                )}
                {EMOJI_GROUPS.map((g) => (
                  <div key={g.name}>
                    <h4>{g.name}</h4>
                    <div className="emoji-grid">{g.list.map(([e]) => cell(e))}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </span>
  )
}
