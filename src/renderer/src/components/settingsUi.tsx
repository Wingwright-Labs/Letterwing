import { useId, useState, type ReactNode } from 'react'

/**
 * The pieces every Settings section is built from: titled cards of rows, one setting per row (name on the left,
 * control on the right, at most one short line of help), switches for on/off, and a "What this changes" link
 * for the longer explanations.
 */

export function Card({ title, aside, note, children }: { title?: ReactNode; aside?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-card">
      {(title || aside) && (
        <div className="set-card-head">
          {title && <h3>{title}</h3>}
          {aside && <div className="set-card-aside">{aside}</div>}
        </div>
      )}
      {note && <p className="set-card-note">{note}</p>}
      {children}
    </section>
  )
}

/**
 * One setting. As a <label> by default, so clicking the name works the control; `as="div"` for rows holding
 * several controls or a list. `wide` puts the control under the name, for editors and lists.
 */
export function Row(props: { name: ReactNode; help?: ReactNode; more?: ReactNode; children?: ReactNode; as?: 'label' | 'div'; wide?: boolean; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  const moreId = useId()
  const Tag = props.as ?? 'label'
  return (
    <div className={`set-row ${props.wide ? 'wide' : ''} ${props.disabled ? 'disabled' : ''} ${props.className ?? ''}`}>
      <Tag className="set-row-line">
        <span className="set-name">
          <span className="set-title">{props.name}</span>
          {(props.help || props.more) && (
            <small className="set-help">
              {props.help}
              {props.more && (
                <>
                  {props.help ? ' ' : ''}
                  {/* A span, not a <button>: a label takes the first button inside it as its control, and the
                      row's name belongs to the setting. preventDefault keeps the click from working the setting. */}
                  <span
                    role="button"
                    tabIndex={0}
                    className="link set-more-link"
                    aria-expanded={open}
                    aria-controls={moreId}
                    onClick={(e) => {
                      e.preventDefault()
                      setOpen(!open)
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return
                      e.preventDefault()
                      setOpen(!open)
                    }}
                  >
                    {open ? 'Hide details' : 'What this changes'}
                  </span>
                </>
              )}
            </small>
          )}
        </span>
        {props.children !== undefined && <span className="set-control">{props.children}</span>}
      </Tag>
      {props.more && open && (
        <div className="set-more" id={moreId}>
          {props.more}
        </div>
      )}
    </div>
  )
}

/** On/off: a checkbox drawn as a switch, announced as one */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange(on: boolean): void; disabled?: boolean; label?: string }) {
  return <input type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
}

/** Marks what can't wait for Save: server rules, signing in, removing an account, files */
export function AtOnce({ children = 'Applies at once' }: { children?: ReactNode }) {
  return (
    <span className="at-once" title="This happens straight away, without Save, and Cancel doesn't undo it">
      ⚡ {children}
    </span>
  )
}
