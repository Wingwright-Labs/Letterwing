import type { ReactNode } from 'react'

/** **bold**, *italic* and `code` within a line, as React elements (no HTML from the text is ever run) */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|`(.+?)`|\*(.+?)\*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(m[1] !== undefined ? <strong key={m.index}>{m[1]}</strong> : m[2] !== undefined ? <code key={m.index}>{m[2]}</code> : <em key={m.index}>{m[3]}</em>)
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** The changelog's Markdown: paragraphs, bold lines as headings, and "- " lists */
function Notes({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let list: string[] = []
  const flush = () => {
    if (list.length)
      blocks.push(
        <ul key={blocks.length}>
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>
      )
    list = []
  }
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (t.startsWith('- ')) list.push(t.slice(2))
    else {
      flush()
      if (/^\*\*[^*]+\*\*$/.test(t)) blocks.push(<h4 key={blocks.length}>{t.slice(2, -2)}</h4>)
      else if (t) blocks.push(<p key={blocks.length}>{inline(t)}</p>)
    }
  }
  flush()
  return <>{blocks}</>
}

/** After an update: what changed since the version you had. "Got it" until the next update; "Later" asks again next start. */
export function WhatsNew({ notes, onGotIt, onLater }: { notes: { version: string; text: string }[]; onGotIt(): void; onLater(): void }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onLater()}>
      <div className="dialog wide whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
        <h2 id="whats-new-title">What's new in Letterwing {notes[0]?.version}</h2>
        <div className="whats-new-body">
          {notes.map((n) => (
            <section key={n.version}>
              {notes.length > 1 && <h3>{n.version}</h3>}
              <Notes text={n.text} />
            </section>
          ))}
        </div>
        <div className="actions">
          <button className="ghost" onClick={onLater}>
            Show me later
          </button>
          <button className="primary" onClick={onGotIt} autoFocus>
            Got it
          </button>
        </div>
      </div>
    </div>
  )
}
