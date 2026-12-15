import { cleanBody, hasOwnColours, imagesAllowed, lookCss, wrapEmoji, type MailLook } from '../mailHtml'
import { printMessages } from '../print'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { previewKind } from '@shared/preview'
import type { Account, Attachment, CalendarEvent, Invite, MessageBody, MessageSummary, Settings, SmimeInfo } from '@shared/types'
import { whenLabel } from './calendar/dates'
import { api } from '../api'
import { EmptyLogo } from './EmptyLogo'
import { bytes, fullDate, hue, initials, shortDate, who, whoFull } from '../format'
import type { ReplyKind } from '../replies'

export interface ReaderActions {
  reply(kind: ReplyKind, message: MessageSummary, body?: MessageBody): void
  archive(): void
  remove(): void
  move(): void
  toggleFlag(): void
  toggleRead(): void
  editDraft(message: MessageSummary): void
  respondInvite(message: MessageSummary, answer: 'accepted' | 'tentative' | 'declined'): void
  /** Show a message in the app's notice bar */
  status(message: string, error?: boolean): void
  /** Start a server rule from this message (where the account has rules) */
  createRule?(message: MessageSummary): void
  /** Reply with a saved template already written in */
  quickReply?(message: MessageSummary, templateId: string): void
  /** Every mail in the conversation, from all folders, in the message list */
  showConversation?(message: MessageSummary): void
  /** What was done to this mail, and by what */
  showHistory?(message: MessageSummary): void
}

interface Props {
  message: MessageSummary | null
  /** How many messages are selected in the list; the toolbar acts on all of them */
  selectedCount: number
  accounts: Record<string, Account>
  settings: Settings
  isDraft: boolean
  /** Bumped by the "Load remote images" shortcut */
  imagesRequest: number
  actions: ReaderActions
  /** One pane at a time: go back to the list */
  onBack?: () => void
  /** Shown in its own window: no "open in new window" */
  popout?: boolean
}

/** Email bodies in a dark palette, for "Dark" while the app itself is light */
const DARK_LOOK: MailLook = { dark: true, bg: '#0b0d12', text: '#dfe4ee', link: '#6c8cff', muted: '#9aa3b5', border: '#232937' }

export function Reader({ message, selectedCount, accounts, settings, isDraft, imagesRequest, actions, onBack, popout }: Props) {
  const [thread, setThread] = useState<MessageSummary[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [allowImages, setAllowImages] = useState(false)
  /** The toolbar's Light/Dark switch for this message; null follows Settings */
  const [bodyView, setBodyView] = useState<'light' | 'dark' | null>(null)
  const themeLook = useMailLook(true)!
  const settingsLook = settings.mailColors !== 'original' ? themeLook : null
  const look = bodyView === 'light' ? null : bodyView === 'dark' ? (themeLook.dark ? themeLook : DARK_LOOK) : settingsLook
  const showingDark = !!look?.dark

  useEffect(() => {
    setAllowImages(false)
    setBodyView(null)
    if (!message) {
      setThread([])
      return
    }
    let live = true
    const load = settings.conversations ? api.getThread(message.key) : Promise.resolve([message])
    load.then((t) => {
      if (!live) return
      const all = t.length ? t : [message]
      const newest = all.reduce((a, b) => (b.date > a.date ? b : a))
      // "Only its newest message": no conversation list, just the latest mail in it
      const list = settings.threadView === 'newest' ? [newest] : all
      setThread(list)
      // Open the newest, the one clicked and anything unread (or everything); collapse the rest
      setExpanded(new Set(list.filter((m) => settings.threadView !== 'conversation' || m.key === newest.key || m.key === message.key || m.unread).map((m) => m.key)))
    })
    return () => {
      live = false
    }
  }, [message?.key, message?.threadCount, settings.conversations, settings.threadView])

  useEffect(() => {
    if (imagesRequest > 0) setAllowImages(true)
  }, [imagesRequest])
  // Remember it for printing (only web images you chose to see get printed)
  useEffect(() => {
    if (allowImages && message) for (const m of thread.length ? thread : [message]) imagesAllowed.add(m.key)
  }, [allowImages, thread, message?.key])

  if (!message)
    return (
      <div className="reader empty">
        {onBack && (
          <button className="ghost" onClick={onBack}>
            ← Back to the list
          </button>
        )}
        {selectedCount <= 1 && <EmptyLogo settings={settings} />}
        {selectedCount > 1 ? `${selectedCount} messages selected` : 'Select a message to read it.'}
      </div>
    )

  const multi = selectedCount > 1
  /** Opened from a saved .eml / .msg file: it's in no mailbox, so nothing can move, flag or delete it */
  const fromFile = message.key.startsWith('file:')
  const printMenu = async () => {
    const whole = thread.length > 1
    const pick = await api.showMenu([
      { id: 'one', label: 'Print this message…' },
      { id: 'onePdf', label: 'Save this message as PDF…' },
      ...(whole
        ? [{ type: 'separator' as const }, { id: 'all', label: `Print the conversation (${thread.length})…` }, { id: 'allPdf', label: 'Save the conversation as PDF…' }]
        : [])
    ])
    if (!pick) return
    const which = pick.startsWith('all') ? thread : [message]
    void printMessages(which, { pdf: pick.endsWith('Pdf'), loadRemoteImages: settings.loadRemoteImages }).catch((e: Error) => actions.status(e.message, true))
  }
  const moreMenu = async () => {
    const pick = await api.showMenu([
      ...(actions.quickReply && settings.templates.length && !fromFile
        ? [{ label: 'Quick reply', submenu: settings.templates.map((t) => ({ id: `quick:${t.id}`, label: t.name })) }, { type: 'separator' as const }]
        : []),
      ...(fromFile ? [] : [{ id: 'resend', label: 'Resend this message…' }]),
      ...(popout ? [] : [{ id: 'popout', label: 'Open in new window' }]),
      ...(actions.createRule && message.from && !fromFile ? [{ id: 'rule', label: `Create rule for mail from ${message.from.address}…` }] : []),
      ...(actions.showConversation && !fromFile ? [{ id: 'conversation', label: 'Show conversation' }] : []),
      ...(actions.showHistory && !fromFile ? [{ id: 'history', label: 'History of this message…' }] : []),
      { type: 'separator' as const },
      { id: 'copyFrom', label: 'Copy sender address', enabled: !!message.from },
      { id: 'copySubject', label: 'Copy subject' }
    ])
    if (pick?.startsWith('quick:')) actions.quickReply?.(message, pick.slice(6))
    if (pick === 'resend') actions.reply('resend', message)
    if (pick === 'rule') actions.createRule?.(message)
    if (pick === 'conversation') actions.showConversation?.(message)
    if (pick === 'history') actions.showHistory?.(message)
    if (pick === 'popout') void api.popOut(message.key).catch((e: Error) => actions.status(e.message, true))
    if (pick === 'copyFrom' && message.from) void api.copyText(message.from.address)
    if (pick === 'copySubject') void api.copyText(message.subject)
  }
  return (
    <div className="reader">
      <div className="reader-toolbar">
        {onBack && (
          <button className="ghost back" onClick={onBack} title="Back to the list (Esc)">
            ← Back
          </button>
        )}
        {/* Answering first and most visible: it's what you most often do next */}
        {selectedCount <= 1 && (
          <span className="reply-group">
            <button className="primary" onClick={() => actions.reply('reply', message)} title="Reply to the sender">
              ↩ Reply
            </button>
            <button className="ghost strong" onClick={() => actions.reply('replyAll', message)} title="Reply to everyone on the message">
              ↩↩ Reply all
            </button>
            <button className="ghost strong" onClick={() => actions.reply('forward', message)} title="Forward to someone else">
              ↪ Forward
            </button>
          </span>
        )}
        {!fromFile && (
          <>
            <button className="ghost" onClick={actions.archive} title="Archive">
              🗄 Archive
            </button>
            <button className="ghost" onClick={actions.remove} title="Delete">
              🗑 Delete
            </button>
            <button className="ghost" onClick={actions.move} title="Move to folder">
              📁 Move
            </button>
            <button className="ghost" onClick={actions.toggleRead}>
              {message.unread ? 'Mark read' : 'Mark unread'}
            </button>
            <button className={`ghost ${message.flagged ? 'flag-on' : ''}`} onClick={actions.toggleFlag}>
              ⚑ {message.flagged ? 'Unflag' : 'Flag'}
            </button>
          </>
        )}
        <button className="ghost" title="Print or save as PDF (Ctrl+P prints)" onClick={() => void printMenu()}>
          🖨 Print
        </button>
        <button
          className="ghost"
          title={showingDark ? 'Show the email on a light background, as it was sent' : 'Show the email in dark colours'}
          onClick={() => setBodyView(showingDark ? 'light' : 'dark')}
        >
          {showingDark ? '☀ Light' : '☾ Dark'}
        </button>
        <button className="ghost" title="More actions" onClick={() => void moreMenu()}>
          Actions ▾
        </button>
        {multi && <span className="multi-note">{selectedCount} selected</span>}
      </div>
      <div className="reader-scroll">
        <h2 className="reader-subject">{message.subject}</h2>
        {isDraft && (
          <div className="notice">
            This is a draft.{' '}
            <button className="link" onClick={() => actions.editDraft(message)}>
              Continue editing
            </button>
          </div>
        )}
        {/* Newest on top: the latest reply is what you came to read */}
        {[...thread].reverse().map((m) => (
          <MessageCard
            key={m.key}
            message={m}
            account={accounts[m.accountId]}
            expanded={expanded.has(m.key)}
            onToggle={() =>
              setExpanded((s) => {
                const next = new Set(s)
                if (next.has(m.key)) next.delete(m.key)
                else next.add(m.key)
                return next
              })
            }
            remoteImages={settings.loadRemoteImages || allowImages}
            onAllowImages={() => setAllowImages(true)}
            look={look}
            textSize={settings.readingTextSize ?? 100}
            onReply={actions.reply}
            onRespond={actions.respondInvite}
            onStatus={actions.status}
          />
        ))}
      </div>
    </div>
  )
}

function MessageCard(props: {
  message: MessageSummary
  account?: Account
  expanded: boolean
  onToggle(): void
  remoteImages: boolean
  onAllowImages(): void
  /** The theme's colours for the email body, or null to show it as sent */
  look: MailLook | null
  /** Settings → Reading: the email's size in percent */
  textSize: number
  onReply(kind: ReplyKind, message: MessageSummary, body: MessageBody): void
  onRespond(message: MessageSummary, answer: 'accepted' | 'tentative' | 'declined'): void
  onStatus(text: string, error?: boolean): void
}) {
  const { message: m, account, expanded, onToggle, remoteImages } = props
  const [body, setBody] = useState<MessageBody | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unsub, setUnsub] = useState<{ busy?: boolean; done?: string; error?: string }>({})
  /** The picture open in the viewer, by its place among this message's pictures */
  const [viewing, setViewing] = useState<number | null>(null)
  const attRef = useRef<HTMLDivElement>(null)
  const unsubscribe = async () => {
    const who = m.from?.name || m.from?.address || 'this sender'
    const how = body?.unsubscribe
    if (!how) return
    const ok = await api.confirm({
      message: `Unsubscribe from ${who}?`,
      detail: how.oneClick ? 'Letterwing tells the sender straight away.' : how.mailto ? `Letterwing sends an unsubscribe email to ${how.mailto.to} from this account.` : "The sender's unsubscribe page opens in your browser.",
      ok: 'Unsubscribe'
    })
    if (!ok) return
    setUnsub({ busy: true })
    try {
      const done = await api.unsubscribe(m.key)
      setUnsub({
        done:
          done === 'oneClick'
            ? `Unsubscribed. It can take the sender a few days to stop.`
            : done === 'email'
              ? 'Unsubscribe email sent. It can take the sender a few days to stop.'
              : "The sender's unsubscribe page opened in your browser: finish there."
      })
    } catch (e) {
      setUnsub({ error: (e as Error).message })
    }
  }

  useEffect(() => {
    if (!expanded || body) return
    let live = true
    api.getBody(m.key).then(
      (b) => live && setBody(b),
      (e: Error) => live && setError(e.message)
    )
    return () => {
      live = false
    }
  }, [expanded, m.key])

  if (!expanded)
    return (
      <div className="card collapsed" role="button" tabIndex={0} aria-expanded={false} aria-label={`${who(m.from)}, ${shortDate(m.date)}: show this message`} onClick={onToggle} onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onToggle()
        }
      }}>
        <div className="avatar" style={{ ['--h' as string]: hue(m.from?.address ?? '') }}>
          {initials(m.from)}
        </div>
        <span className={`card-from ${m.unread ? 'unread' : ''}`}>{who(m.from)}</span>
        <span className="card-preview">{m.preview}</span>
        {m.hasAttachments && (
          <span className="card-clip" title="Has attachments">
            📎
          </span>
        )}
        <span className="date">{shortDate(m.date)}</span>
      </div>
    )

  const files = body?.attachments.filter((a) => !a.inline) ?? []
  const pictures = files.filter((a) => previewKind(a.filename, a.contentType) === 'image')
  const fail = (e: Error) => props.onStatus(e.message, true)
  /** Pictures show in the window, PDFs and attached mail in a window of their own; anything else opens in its app */
  const show = async (a: Attachment) => {
    const kind = previewKind(a.filename, a.contentType)
    if (kind === 'image') return setViewing(pictures.indexOf(a))
    if (kind && (await api.previewAttachment(m.key, a.id))) return
    await api.openAttachment(m.key, a.id)
  }
  const totalSize = files.reduce((n, a) => n + (a.size || 0), 0)
  const toAttachments = () => {
    attRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    attRef.current?.querySelector<HTMLButtonElement>('.chip-open')?.focus({ preventScroll: true })
  }
  const saveAll = async () => {
    const n = await api.saveAllAttachments(m.key)
    if (n) props.onStatus(`Saved ${n} attachment${n === 1 ? '' : 's'}.`)
  }
  return (
    <div className="card">
      <div className="card-head" role="button" tabIndex={0} aria-expanded onClick={onToggle} onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            onToggle()
          }
        }}>
        <div className="avatar big" style={{ ['--h' as string]: hue(m.from?.address ?? '') }}>
          {initials(m.from)}
        </div>
        <div className="grow">
          <div className="from">{m.from ? whoFull(m.from) : '(unknown sender)'}</div>
          <div className="meta">
            To {m.to.map(whoFull).join(', ') || '(undisclosed)'}
            {body && body.cc.length > 0 && <> · Cc {body.cc.map(whoFull).join(', ')}</>}
          </div>
        </div>
        <div className="meta right">
          {files.length > 0 && (
            <button
              className="ghost small clip-jump"
              title="Go to the attachments"
              aria-label={`${files.length} attachment${files.length === 1 ? '' : 's'}: go to them`}
              onClick={(e) => {
                e.stopPropagation()
                toAttachments()
              }}
            >
              📎 {files.length}
            </button>
          )}
          {account && (
            <span className="badge small" style={{ ['--acct' as string]: account.color }}>
              {account.label}
            </span>
          )}
          <div>{fullDate(m.date)}</div>
        </div>
      </div>
      {body?.smime && <SmimeBar info={body.smime} />}
      {body?.unsubscribe && (
        <div className="unsubscribe-bar">
          {unsub.done ? (
            <span>✓ {unsub.done}</span>
          ) : (
            <>
              <span className="hint">From a mailing list.</span>
              <button className="ghost small" disabled={unsub.busy} onClick={() => void unsubscribe()}>
                {unsub.busy ? 'Unsubscribing…' : 'Unsubscribe'}
              </button>
              {unsub.error && <span className="error-text">{unsub.error}</span>}
            </>
          )}
        </div>
      )}
      {body?.security && (body.security.level === 'danger' || body.security.level === 'warn') && (
        <div className={`security-banner ${body.security.level}`} role="alert">
          <b>{body.security.level === 'danger' ? '⚠ Be careful with this message.' : '⚠ This message may not be what it seems.'}</b>{' '}
          {body.security.reasons.join(' ')} Don't click links, open attachments or reply with personal details unless you're sure it's genuine.
        </div>
      )}
      {body?.invite && <InviteCard invite={body.invite} onRespond={(a) => props.onRespond(m, a)} />}
      {body?.hasRemoteContent && !remoteImages && (
        <div className="notice">
          Remote images are blocked to stop senders tracking when you read this.{' '}
          <button className="link" onClick={props.onAllowImages}>
            Load images
          </button>
        </div>
      )}
      {body?.fromFile && (
        <div className="notice file-notice">
          Opened from the file “{body.fromFile}”. It isn't in any of your mailboxes, and Letterwing can't check who really sent a saved message.
        </div>
      )}
      {files.length > 0 && (
        <div className="attachments" ref={attRef} role="group" aria-label="Attachments">
          <div className="att-head">
            <span>
              📎 {files.length} attachment{files.length === 1 ? '' : 's'} · {bytes(totalSize)}
            </span>
            {files.length > 1 && (
              <button className="ghost small save-all" onClick={() => void saveAll().catch(fail)}>
                Save all…
              </button>
            )}
          </div>
          <div className="att-list">
          {files.map((a) => {
            const kind = previewKind(a.filename, a.contentType)
            return (
              <span
                key={a.id}
                className="chip attachment"
                title={`${a.contentType} · ${kind === 'message' ? 'click to open in Letterwing' : kind ? 'click to preview' : 'click to open'}`}
                onContextMenu={async (e) => {
                  e.preventDefault()
                  const pick = await api.showMenu([
                    ...(kind ? [{ id: 'preview', label: kind === 'message' ? 'Open in Letterwing' : 'Preview' }] : []),
                    { id: 'open', label: kind ? 'Open with another app' : 'Open' },
                    { id: 'save', label: 'Save as…' }
                  ])
                  const run = pick === 'preview' ? show(a) : pick === 'open' ? api.openAttachment(m.key, a.id) : pick === 'save' ? api.saveAttachment(m.key, a.id) : null
                  void run?.catch(fail)
                }}
              >
                <button className="chip-open" onClick={() => void show(a).catch(fail)}>
                  <span className="att-icon" aria-hidden="true">
                    {kind === 'image' ? '🖼' : kind === 'pdf' ? '📄' : kind === 'message' ? '✉' : '📎'}
                  </span>
                  <span className="att-text">
                    <span className="att-name">{a.filename}</span>
                    <small>{bytes(a.size)}</small>
                  </span>
                </button>
                <button className="chip-x" title="Save as…" aria-label={`Save ${a.filename}`} onClick={() => void api.saveAttachment(m.key, a.id).catch(fail)}>
                  ⤓
                </button>
              </span>
            )
          })}
          </div>
        </div>
      )}
      {viewing !== null && pictures[viewing] && (
        <ImageViewer messageKey={m.key} pictures={pictures} start={viewing} onClose={() => setViewing(null)} onError={fail} />
      )}
      {error ? (
        <div className="reader-error">Couldn't load this message: {error}</div>
      ) : !body ? (
        <div className="reader-loading">Loading…</div>
      ) : (
        <MailFrame body={body} remoteImages={remoteImages} look={props.look} textSize={props.textSize} />
      )}
    </div>
  )
}

/** Meeting request / update / cancellation: what, when, clashes, and the answer buttons */
function InviteCard({ invite: i, onRespond }: { invite: Invite; onRespond(a: 'accepted' | 'tentative' | 'declined'): void }) {
  const [clashes, setClashes] = useState<CalendarEvent[]>([])
  useEffect(() => {
    if (i.method !== 'REQUEST') return
    let live = true
    api.listEvents(i.start, i.end).then(
      (list) => live && setClashes(list.filter((e) => e.uid !== i.uid && !e.allDay && e.myStatus !== 'declined' && e.showAs !== 'free')),
      () => {}
    )
    return () => {
      live = false
    }
  }, [i.uid, i.start])

  const answered = i.myStatus === 'accepted' || i.myStatus === 'tentative' || i.myStatus === 'declined'
  return (
    <div className={`invite ${i.method === 'CANCEL' ? 'cancelled' : ''}`}>
      <div className="invite-when">
        <div className="invite-day">{new Date(i.start).toLocaleDateString([], { weekday: 'short' })}</div>
        <div className="invite-date">{new Date(i.start).getDate()}</div>
        <div className="invite-day">{new Date(i.start).toLocaleDateString([], { month: 'short' })}</div>
      </div>
      <div className="grow">
        <div className="invite-title">
          {i.method === 'CANCEL' ? 'Cancelled: ' : ''}
          {i.title}
          {i.recurring && <small> · repeats</small>}
        </div>
        <div className="meta">
          {whenLabel(i.start, i.end, i.allDay)}
          {i.location && <> · {i.location}</>}
        </div>
        {i.organizer && <div className="meta">Organizer: {whoFull(i.organizer)}</div>}
        {clashes.length > 0 && (
          <div className="invite-clash">
            Conflicts with{' '}
            {clashes
              .slice(0, 2)
              .map((c) => c.title)
              .join(', ')}
            {clashes.length > 2 ? ` and ${clashes.length - 2} more` : ''}
          </div>
        )}
        {i.method === 'REQUEST' && (
          <div className="invite-actions">
            {answered && <span className="dim">You answered: {i.myStatus === 'accepted' ? 'Yes' : i.myStatus === 'tentative' ? 'Maybe' : 'No'} · </span>}
            {(['accepted', 'tentative', 'declined'] as const).map((a) => (
              <button key={a} className={`ghost small ${i.myStatus === a ? 'chosen' : ''}`} onClick={() => onRespond(a)}>
                {a === 'accepted' ? '✓ Accept' : a === 'tentative' ? '? Tentative' : '✕ Decline'}
              </button>
            ))}
          </div>
        )}
        {i.method === 'REPLY' && <div className="meta">This is a reply to a meeting you organised.</div>}
      </div>
    </div>
  )
}

/**
 * The email itself, in a sandboxed iframe sized to its content. No allow-scripts, so the mail can
 * never run code; allow-same-origin only lets us measure its height. Links open in the browser.
 */
function MailFrame({ body, remoteImages, look, textSize }: { body: MessageBody; remoteImages: boolean; look: MailLook | null; textSize: number }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const doc = useMemo(() => renderDoc(body, remoteImages, look, textSize), [body, remoteImages, look, textSize])
  const [height, setHeight] = useState(120)

  useEffect(() => {
    const f = frame.current
    if (!f) return
    let ro: ResizeObserver | null = null
    const measure = () => {
      const d = f.contentDocument
      if (d?.documentElement) setHeight(Math.max(60, d.documentElement.scrollHeight))
    }
    const onLoad = () => {
      measure()
      const d = f.contentDocument
      if (d?.body) {
        ro = new ResizeObserver(measure)
        ro.observe(d.body)
      }
    }
    f.addEventListener('load', onLoad)
    return () => {
      f.removeEventListener('load', onLoad)
      ro?.disconnect()
    }
  }, [doc])

  return (
    <iframe
      ref={frame}
      className="mail-frame"
      title="Message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
      style={{ height }}
    />
  )
}

/**
 * The theme's colours for email bodies, read from the app's CSS variables (so custom theme colours count
 * too) and read again when the theme or its colours change. Null when emails should look as sent.
 */
function useMailLook(enabled: boolean): MailLook | null {
  const read = (): MailLook => {
    const css = getComputedStyle(document.documentElement)
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
    return {
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      bg: v('--bg-0', '#ffffff'),
      text: v('--text', '#1a1d24'),
      link: v('--accent', '#2563eb'),
      muted: v('--text-dim', '#555555'),
      border: v('--border', '#c8cdd6')
    }
  }
  const [look, setLook] = useState<MailLook>(read)
  useEffect(() => {
    const update = () =>
      setLook((prev) => {
        const next = read()
        return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
      })
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', update)
    // Custom theme colours are set as inline styles on <html>
    const mo = new MutationObserver(update)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] })
    return () => {
      mq.removeEventListener('change', update)
      mo.disconnect()
    }
  }, [])
  return enabled ? look : null
}

function renderDoc(body: MessageBody, remoteImages: boolean, look: MailLook | null, textSize: number): string {
  // A flipped (dark) email: emoji flipped back to their real colours
  const content = look?.dark && hasOwnColours(body.html) ? wrapEmoji(cleanBody(body)) : cleanBody(body)
  const csp = `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: cid:${remoteImages ? ' https: http:' : ''}; font-src data:`
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank">
<style>
  html { overflow-y: hidden; overflow-x: auto;${textSize !== 100 ? ` zoom: ${textSize / 100};` : ''} }
  body { margin: 0; padding: 16px 20px; font: 14px/normal system-ui, sans-serif; color: #1a1d24; background: #fff; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table img { max-width: none; }
  pre.plain { white-space: pre-wrap; font: 13px/1.5 ui-monospace, monospace; margin: 0; }
  blockquote { border-left: 3px solid #c8cdd6; margin: 0 0 0 4px; padding-left: 12px; color: #555; }
  a { color: #2563eb; }${remoteImages ? '' : "\n  img[src^='http:'], img[src^='https:'] { visibility: hidden; }"}${lookCss(look, body.html)}
</style></head><body>${content}</body></html>`
}

/**
 * Pictures attached to a message, over the whole window: one at a time, fitted to the window or at full size
 * (click it), with the arrow keys for the others. Esc closes.
 */
function ImageViewer({ messageKey, pictures, start, onClose, onError }: { messageKey: string; pictures: Attachment[]; start: number; onClose(): void; onError(e: Error): void }) {
  const [index, setIndex] = useState(start)
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [full, setFull] = useState(false)
  const a = pictures[index]
  const step = (d: number) => setIndex((i) => (i + d + pictures.length) % pictures.length)

  useEffect(() => {
    let live = true
    setSrc(null)
    setFailed(false)
    setFull(false)
    api.previewAttachment(messageKey, a.id).then(
      (r) => live && (r?.kind === 'image' ? setSrc(r.dataUrl) : setFailed(true)),
      (e: Error) => live && (setFailed(true), onError(e))
    )
    return () => {
      live = false
    }
  }, [messageKey, a.id])

  // Keys belong to the viewer while it's open (the app's own shortcuts wait)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' && pictures.length > 1) step(1)
      else if (e.key === 'ArrowLeft' && pictures.length > 1) step(-1)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [pictures.length, onClose])

  return createPortal(
    <div className="image-viewer" role="dialog" aria-label={`Picture: ${a.filename}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="image-viewer-bar">
        <span className="image-viewer-name" title={a.filename}>
          {a.filename} <small>{bytes(a.size)}{pictures.length > 1 ? ` · ${index + 1} of ${pictures.length}` : ''}</small>
        </span>
        <button className="ghost small" onClick={() => setFull((f) => !f)} disabled={!src}>
          {full ? 'Fit to window' : 'Full size'}
        </button>
        <button className="ghost small" onClick={() => void api.openAttachment(messageKey, a.id).catch(onError)}>
          Open with another app
        </button>
        <button className="ghost small" onClick={() => void api.saveAttachment(messageKey, a.id).catch(onError)}>
          Save as…
        </button>
        <button className="ghost small" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className={`image-viewer-stage ${full ? 'full' : ''}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
        {src ? (
          <img src={src} alt={a.filename} onClick={() => setFull((f) => !f)} onError={() => setFailed(true)} style={failed ? { display: 'none' } : undefined} />
        ) : null}
        {failed ? <div className="image-viewer-msg">Letterwing can't show this picture. Try “Open with another app”.</div> : !src && <div className="image-viewer-msg">Loading…</div>}
      </div>
      {pictures.length > 1 && (
        <>
          <button className="image-viewer-nav prev" aria-label="Previous picture" title="Previous (←)" onClick={() => step(-1)}>
            ‹
          </button>
          <button className="image-viewer-nav next" aria-label="Next picture" title="Next (→)" onClick={() => step(1)}>
            ›
          </button>
        </>
      )}
    </div>,
    document.body
  )
}

/** Signed and/or encrypted (S/MIME): by whom, and whether to trust it */
function SmimeBar({ info }: { info: SmimeInfo }) {
  const s = info.signed
  const tone = s?.status === 'bad' ? 'bad' : s?.status === 'warning' || info.locked ? 'warning' : 'good'
  const parts: string[] = []
  if (info.encrypted) parts.push(info.locked ? '🔒 Encrypted' : '🔒 Encrypted: only you and the other recipients could read it')
  if (s)
    parts.push(
      s.status === 'good'
        ? `🔏 Signed by ${s.by}${s.issuer ? ` (certificate from ${s.issuer})` : ''}: it's from them and wasn't changed`
        : s.status === 'warning'
          ? `⚠ Signed by ${s.by}, but ${s.reason}`
          : `✖ Don't trust this signature: ${s.reason}`
    )
  return (
    <div className={`smime-bar ${tone}`} role={tone === 'good' ? 'note' : 'alert'}>
      {parts.map((p) => (
        <div key={p}>{p}</div>
      ))}
    </div>
  )
}
