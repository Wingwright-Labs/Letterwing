import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import type { Contact } from '@shared/types'
import { api } from '../api'
import { insertMention, mentionBeforeCaret, mentionChoices, mentionName, typedMention } from '../mentions'

/**
 * @mentions in the message editor: a list of people under the caret while "@name" is typed. The editor calls
 * `look` when its text or caret changes and passes its key presses to `onKeyDown` first.
 */
export function useMentions(
  editor: RefObject<HTMLDivElement | null>,
  onMail: () => Contact[],
  onPick: (c: Contact) => void
): { look(): void; close(): void; onKeyDown(e: KeyboardEvent): boolean; list: ReactNode } {
  const [at, setAt] = useState<{ query: string; x: number; y: number } | null>(null)
  const [people, setPeople] = useState<Contact[]>([])
  const [active, setActive] = useState(0)
  const range = useRef<Range | null>(null)

  const close = () => {
    range.current = null
    setAt(null)
    setPeople([])
  }

  const look = () => {
    const root = editor.current
    const typed = root ? typedMention(root) : null
    if (!typed) {
      if (range.current) close()
      return
    }
    range.current = typed.range
    const r = typed.range.getBoundingClientRect()
    setAt((old) => (old && old.query === typed.query ? old : { query: typed.query, x: r.left, y: r.bottom }))
  }

  useEffect(() => {
    if (!at) return
    let live = true
    const show = (contacts: Contact[]) => {
      if (!live) return
      setPeople(mentionChoices(at.query, onMail(), contacts))
      setActive(0)
    }
    if (!at.query) {
      show([])
      return
    }
    const h = window.setTimeout(() => void api.suggestContacts(at.query).then(show, () => show([])), 100)
    return () => {
      live = false
      window.clearTimeout(h)
    }
  }, [at?.query])

  const pick = (c: Contact) => {
    if (!range.current) return
    insertMention(range.current, c)
    close()
    onPick(c)
  }

  const onKeyDown = (e: KeyboardEvent): boolean => {
    const open = !!at && people.length > 0
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(people.length - 1, i + 1) : Math.max(0, i - 1)))
      return true
    }
    if (open && (e.key === 'Enter' || e.key === 'Tab')) {
      e.preventDefault()
      pick(people[active])
      return true
    }
    if (at && e.key === 'Escape') {
      // Only the list closes, not the message
      e.preventDefault()
      e.stopPropagation()
      close()
      return true
    }
    if (e.key === 'Backspace' && editor.current) {
      const mention = mentionBeforeCaret(editor.current)
      if (mention) {
        e.preventDefault()
        mention.remove()
        return true
      }
    }
    return false
  }

  const list =
    at && people.length > 0 ? (
      <div
        className="mention-list"
        role="listbox"
        aria-label="People to mention"
        style={{ left: Math.max(8, Math.min(at.x, window.innerWidth - 340)), top: at.y + 4 }}
      >
        {people.map((c, i) => (
          <div
            key={c.address}
            role="option"
            aria-selected={i === active}
            className={`suggestion ${i === active ? 'active' : ''}`}
            onMouseDown={(e) => {
              // Keep the caret in the editor
              e.preventDefault()
              pick(c)
            }}
          >
            <span className="mention-name">{mentionName(c)}</span> <span className="mention-address">{c.address}</span>
          </div>
        ))}
      </div>
    ) : null

  return { look, close, onKeyDown, list }
}
