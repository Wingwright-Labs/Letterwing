import { useEffect, useRef, useState, type RefObject } from 'react'
import { EmojiPicker } from './EmojiPicker'

const FONTS = ['Aptos', 'Calibri', 'Arial', 'Segoe UI', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New']
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48]

/**
 * Bold, italic, fonts, sizes, colours, alignment, lists and links for a contentEditable: the mail editor and the
 * signature editors. Lists and pickers take the focus away, so the selection in the editor is kept and put back
 * before each change.
 */
export function FormatBar({ target, onChange, className = '' }: { target: RefObject<HTMLElement | null>; onChange(): void; className?: string }) {
  const saved = useRef<Range | null>(null)
  const [linking, setLinking] = useState<string | null>(null)

  // Remember where the cursor was in the editor, for when a list or a picker has the focus
  const keep = () => {
    const sel = window.getSelection()
    const el = target.current
    if (sel?.rangeCount && el && el.contains(sel.getRangeAt(0).commonAncestorContainer)) saved.current = sel.getRangeAt(0).cloneRange()
  }
  useEffect(() => {
    document.addEventListener('selectionchange', keep)
    return () => document.removeEventListener('selectionchange', keep)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  /** Focus the editor with its selection back */
  const restore = () => {
    const el = target.current
    if (!el) return false
    el.focus()
    const sel = window.getSelection()
    if (saved.current && el.contains(saved.current.commonAncestorContainer)) {
      sel?.removeAllRanges()
      sel?.addRange(saved.current)
    }
    return true
  }

  const exec = (cmd: string, value?: string, css = true) => {
    if (!restore()) return
    document.execCommand('styleWithCSS', false, String(css))
    document.execCommand(cmd, false, value)
    onChange()
  }

  /** Sizes in points, as Outlook has them: the browser only knows sizes 1-7, so mark with 7 and swap for the real size */
  const fontSize = (pt: string) => {
    const el = target.current
    if (!pt || !el || !restore()) return
    document.execCommand('styleWithCSS', false, 'false')
    document.execCommand('fontSize', false, '7')
    for (const f of el.querySelectorAll('font[size="7"]')) {
      const span = document.createElement('span')
      span.style.fontSize = `${pt}pt`
      // A size set inside wins over the new one: take those off
      for (const inner of f.querySelectorAll<HTMLElement>('[style*="font-size"]')) inner.style.fontSize = ''
      span.append(...f.childNodes)
      f.replaceWith(span)
    }
    onChange()
  }

  const button = (title: string, label: React.ReactNode, cmd: string, value?: string) => (
    <button type="button" title={title} aria-label={title.replace(/ \(.*\)$/, '')} onMouseDown={(e) => (e.preventDefault(), exec(cmd, value))}>
      {label}
    </button>
  )

  return (
    <>
      <div className={`toolbar format-bar ${className}`} role="toolbar" aria-label="Formatting">
        <select
          className="format-font"
          aria-label="Font"
          title="Font"
          value=""
          onChange={(e) => {
            exec('fontName', e.target.value)
            e.target.value = ''
          }}
        >
          <option value="" disabled>
            Font
          </option>
          {FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <select
          className="format-size"
          aria-label="Font size"
          title="Font size"
          value=""
          onChange={(e) => {
            fontSize(e.target.value)
            e.target.value = ''
          }}
        >
          <option value="" disabled>
            Size
          </option>
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <span className="format-sep" />
        {button('Bold (Ctrl+B)', <b>B</b>, 'bold')}
        {button('Italic (Ctrl+I)', <i>I</i>, 'italic')}
        {button('Underline (Ctrl+U)', <u>U</u>, 'underline')}
        {button('Strikethrough', <s>S</s>, 'strikeThrough')}
        <label className="format-colour" title="Text colour">
          <span aria-hidden>A</span>
          <input type="color" aria-label="Text colour" defaultValue="#000000" onChange={(e) => exec('foreColor', e.target.value)} />
        </label>
        <label className="format-colour highlight" title="Highlight">
          <span aria-hidden>🖍</span>
          <input type="color" aria-label="Highlight colour" defaultValue="#ffff00" onChange={(e) => exec('hiliteColor', e.target.value)} />
        </label>
        <span className="format-sep" />
        {button('Align left', '⯇', 'justifyLeft')}
        {button('Centre', '≡', 'justifyCenter')}
        {button('Align right', '⯈', 'justifyRight')}
        <span className="format-sep" />
        {button('Bulleted list', '•≡', 'insertUnorderedList')}
        {button('Numbered list', '1≡', 'insertOrderedList')}
        {button('Decrease indent', '⇤', 'outdent')}
        {button('Increase indent', '⇥', 'indent')}
        <span className="format-sep" />
        <button
          type="button"
          title="Link"
          aria-label="Link"
          aria-expanded={linking !== null}
          onMouseDown={(e) => {
            e.preventDefault()
            const a = window.getSelection()?.anchorNode?.parentElement?.closest('a')
            setLinking(linking === null ? (a?.getAttribute('href') ?? 'https://') : null)
          }}
        >
          🔗
        </button>
        {button('Clear formatting', 'T̸', 'removeFormat')}
        <span className="format-sep" />
        {/* '' is Esc: back to the editor, nothing added */}
        <EmojiPicker onOpen={keep} onPick={(e) => (e ? exec('insertText', e) : restore())} />
      </div>
      {linking !== null && (
        <form
          className="link-row"
          onSubmit={(e) => {
            e.preventDefault()
            const url = linking.trim()
            if (!/^(https?:\/\/|mailto:)\S+$/i.test(url)) return
            // Nothing selected: the address itself becomes the link text
            if (!restore()) return
            const sel = window.getSelection()
            if (sel?.isCollapsed) document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`)
            else document.execCommand('createLink', false, url)
            onChange()
            setLinking(null)
          }}
        >
          <input autoFocus aria-label="Link address" value={linking} onChange={(e) => setLinking(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setLinking(null))} />
          <button type="submit" className="primary small" disabled={!/^(https?:\/\/|mailto:)\S+$/i.test(linking.trim())}>
            Add link
          </button>
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              exec('unlink')
              setLinking(null)
            }}
          >
            Remove link
          </button>
          <button type="button" className="ghost small" onClick={() => setLinking(null)}>
            Cancel
          </button>
        </form>
      )}
    </>
  )
}
