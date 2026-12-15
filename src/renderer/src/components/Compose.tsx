import { sendLaterChoices } from '../sendLater'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Account, Address, Contact, MailTemplate, Outgoing, OutgoingAttachment } from '@shared/types'
import { api } from '../api'
import { FormatBar } from './FormatBar'
import { autoEmoji, SMILEY_ENDS } from '../emoji'
import { cleanPastedHtml } from '../paste'
import { surprise } from '../surprise'
import { surpriseOn } from '@shared/surprises'
import { LogoSvg } from './EmptyLogo'
import { useMentions } from './Mentions'
import { bytes, whoFull } from '../format'
import { replySignature, swapSignature } from '../replies'
import { signatureFor, signaturesOf } from '@shared/signatures'
import { inertHtml, restoreRemote } from '../inert'
import { mentionsAttachment } from '@shared/attachHint'

export interface ComposeHandle {
  /** Save as a draft if anything changed, then let the caller close the view */
  flush(): Promise<void>
  send(): void
  saveDraft(): void
  /** What's in the subject line now */
  subject(): string
  /** Changed since the last save */
  dirty(): boolean
  /** The mail as it is now, with what's in the editor */
  snapshot(): Outgoing
}

interface Props {
  initial: Outgoing
  accounts: Account[]
  onClose(): void
  /** queued: no connection, so it went to the Outbox */
  onSent(result: { result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }, later: boolean): void
  onStatus(message: string, error?: boolean): void
  /** Stepped aside so another message can be read: stays open (and keeps its undo history), just not shown */
  hidden?: boolean
  /** In the main window: move this mail to a window of its own */
  onPopOut?(): void
  /** In a window of its own: the window's title follows the subject */
  ownWindow?: boolean
}

/** Idle time after the last change before the draft is saved to the server */
const AUTOSAVE_MS = 15_000

export const Compose = forwardRef<ComposeHandle, Props>(function Compose({ initial, accounts, onClose, onSent, onStatus, hidden, onPopOut, ownWindow }, ref) {
  const [out, setOut] = useState<Outgoing>(initial)
  const [showCc, setShowCc] = useState(initial.cc.length > 0)
  const [showBcc, setShowBcc] = useState(initial.bcc.length > 0)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'sending'>('idle')
  // Light or dark writing area: only how it looks here, the mail goes out as written. Until switched, it follows
  // the theme (dark in dark mode unless Settings → General shows emails as designed). The switch is for this mail
  // only: the next one follows the theme again, as the reading pane's does.
  const themeDark = () => matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.mailcolors !== 'original'
  const [bodyLook, setBodyLook] = useState<'light' | 'dark' | null>(null)
  const darkBody = bodyLook ? bodyLook === 'dark' : themeDark()
  const editor = useRef<HTMLDivElement>(null)
  const latest = useRef(out)
  const dirty = useRef(false)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<number>(0)
  const sending = useRef(false)
  latest.current = out

  // @mentions: whoever is picked is added to To, unless they're on the mail already
  const mentions = useMentions(
    editor,
    () => [...latest.current.to, ...latest.current.cc],
    (c) => {
      const o = latest.current
      const on = [...o.to, ...o.cc, ...o.bcc].some((a) => a.address.toLowerCase() === c.address.toLowerCase())
      change(on ? {} : { to: [...o.to, { name: c.name, address: c.address }] })
    }
  )

  // S/MIME: Sign and Encrypt show when the account has a certificate; signing starts as the account says
  const [hasCert, setHasCert] = useState(false)
  const [noCert, setNoCert] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void api.smimeStatus(out.accountId).then(
      (c) => {
        if (!live) return
        const acc = accounts.find((a) => a.id === out.accountId)
        setHasCert(!!c)
        setOut((o) => ({ ...o, sign: !!c && (o.sign ?? !!acc?.smimeSign), encrypt: !!c && !!o.encrypt }))
      },
      () => live && setHasCert(false)
    )
    return () => {
      live = false
    }
  }, [out.accountId])
  // Encrypting: who Letterwing has no certificate for yet
  const recipients = [...out.to, ...out.cc, ...out.bcc].map((a) => a.address).join(',')
  useEffect(() => {
    if (!out.encrypt || !recipients) return setNoCert([])
    let live = true
    void api.smimeMissing(recipients.split(',')).then((m) => live && setNoCert(m))
    return () => {
      live = false
    }
  }, [out.encrypt, recipients])

  // The editor is uncontrolled: set its HTML once, read it back on change
  useEffect(() => {
    // Drafts come back from the server as they are: made inert like quoted mail before they go into the window
    if (editor.current) editor.current.innerHTML = inertHtml(initial.html)
    const subjectEmpty = !initial.subject && initial.to.length > 0
    if (initial.to.length === 0) document.querySelector<HTMLInputElement>('.compose .recipients input')?.focus()
    else if (subjectEmpty) document.querySelector<HTMLInputElement>('.compose .subject-input')?.focus()
    else focusEditorStart()
  }, [])

  const current = (): Outgoing => ({ ...latest.current, html: editor.current ? restoreRemote(editor.current.innerHTML) : latest.current.html })

  const change = (patch: Partial<Outgoing> = {}) => {
    dirty.current = true
    if (Object.keys(patch).length) setOut((o) => ({ ...o, ...patch }))
    setState('idle')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS)
  }

  /** Saves run one after another so each replaces the previous server copy */
  const save = (): Promise<void> => {
    window.clearTimeout(timer.current)
    if (!dirty.current || sending.current) return saving.current
    dirty.current = false
    saving.current = saving.current.then(async () => {
      setState('saving')
      try {
        const saved = await api.saveDraft(current())
        setOut((o) => ({ ...o, serverDraft: saved.serverDraft, attachments: saved.attachments }))
        latest.current = { ...latest.current, serverDraft: saved.serverDraft, attachments: saved.attachments }
        setState('saved')
      } catch (e) {
        dirty.current = true
        setState('idle')
        onStatus(`Couldn't save draft: ${(e as Error).message}`, true)
      }
    })
    return saving.current
  }

  /** Where the cursor was in the mail, so a template goes there even after clicking the menu */
  const lastRange = useRef<Range | null>(null)
  useEffect(() => {
    const keep = () => {
      const sel = window.getSelection()
      if (sel?.rangeCount && editor.current?.contains(sel.anchorNode)) lastRange.current = sel.getRangeAt(0).cloneRange()
    }
    document.addEventListener('selectionchange', keep)
    return () => document.removeEventListener('selectionchange', keep)
  }, [])
  /** Templates ▾ (or Options ▾) → Save this mail as a template: the name row under the toolbar */
  const [naming, setNaming] = useState<string | null>(null)
  // Templates ▾ only shows when there are templates to use
  const [templateCount, setTemplateCount] = useState(0)
  // Settings → Writing: typed smileys become emoji
  const autoEmojiOn = useRef(true)
  // Little surprises: /about as a subject, Shift + Send
  const [aboutOn, setAboutOn] = useState(false)
  const flutterOn = useRef(false)
  const thanksOn = useRef(false)
  const sendButton = useRef<HTMLButtonElement>(null)
  // Settings → Writing: the attachment check; the hours of the quick times
  const attachmentCheck = useRef(true)
  const quickHours = useRef({ morning: 8, afternoon: 17 })
  useEffect(() => {
    void api.getSettings().then((s) => {
      setTemplateCount(s.templates.length)
      attachmentCheck.current = s.attachmentCheck !== false
      quickHours.current = { morning: s.remindMorning ?? 8, afternoon: s.remindAfternoon ?? 17 }
      autoEmojiOn.current = s.autoEmoji !== false
      setAboutOn(surpriseOn(s, 'about'))
      flutterOn.current = surpriseOn(s, 'flutter')
      thanksOn.current = surpriseOn(s, 'thanks')
    })
  }, [])

  const insertTemplate = (t: MailTemplate) => {
    const el = editor.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    if (lastRange.current && el.contains(lastRange.current.startContainer)) {
      sel?.removeAllRanges()
      sel?.addRange(lastRange.current)
    } else focusEditorStart()
    document.execCommand('insertHTML', false, t.html)
    change(!latest.current.subject.trim() && t.subject ? { subject: t.subject } : {})
  }

  /** The mail as a template: what you wrote, without the signature or the quoted original */
  const saveTemplate = async (name: string) => {
    const copy = editor.current?.cloneNode(true) as HTMLElement | undefined
    if (!copy) return
    copy.querySelectorAll('.ink-signature, .ink-reply-header, .ink-quoted').forEach((n) => n.remove())
    const s = await api.getSettings()
    const template: MailTemplate = { id: crypto.randomUUID(), name, html: restoreRemote(copy.innerHTML), ...(latest.current.subject.trim() ? { subject: latest.current.subject.trim() } : {}) }
    const templates = [...s.templates.filter((x) => x.name !== name), template]
    await api.saveSettings({ templates })
    setTemplateCount(templates.length)
    onStatus(`Saved the template "${name}". Use it from Templates ▾, or Quick reply on a message.`)
  }

  /**
   * What the user wrote: the text without the signature and the quoted mail (and the subject, unless it's a
   * reply or forward, whose subject is someone else's), to look for "attached" in
   */
  const ownWords = (): string => {
    const copy = editor.current?.cloneNode(true) as HTMLElement | undefined
    if (!copy) return ''
    const quoting = !!copy.querySelector('.ink-quoted, .ink-reply-header')
    copy.querySelectorAll('.ink-signature, .ink-reply-header, .ink-quoted').forEach((n) => n.remove())
    return `${quoting ? '' : latest.current.subject} ${copy.textContent ?? ''}`
  }

  /** Send later → Pick a date and time: the picker row under the toolbar */
  const [pickTime, setPickTime] = useState(false)
  const [pickedTime, setPickedTime] = useState('')
  const send = async (sendAt?: number, shift = false) => {
    if (sending.current) return
    const msg = current()
    if (msg.to.length + msg.cc.length + msg.bcc.length === 0) {
      onStatus('Add at least one recipient.', true)
      return
    }
    const bad = [...msg.to, ...msg.cc, ...msg.bcc].filter((a) => !isEmail(a.address))
    if (bad.length) {
      onStatus(`Check these addresses: ${bad.map((a) => a.address).join(', ')}`, true)
      return
    }
    if (!msg.subject.trim() && !confirm('Send this message without a subject?')) return
    if (
      attachmentCheck.current &&
      !msg.attachments.length &&
      mentionsAttachment(ownWords()) &&
      !(await api.confirm({ message: 'Send without an attachment?', detail: 'Your message mentions an attachment, but nothing is attached.', ok: 'Send anyway' }))
    )
      return
    sending.current = true
    window.clearTimeout(timer.current)
    await saving.current
    setState('sending')
    try {
      // Use the latest server draft (an autosave may have just finished) so it gets removed after sending
      // Shift + Send (a little surprise): a wing flutter, and feathers off the button
      const flutter = shift && flutterOn.current
      const r = sendButton.current?.getBoundingClientRect()
      if (flutter && r) surprise({ kind: 'flutter', x: r.left + r.width / 2, y: r.top + r.height / 2 })
      // Thank-you heart (a little surprise): your own words say thanks
      if (thanksOn.current && r && /\b(thank\s*you|thanks|thanx|thx)\b/i.test(ownWords())) surprise({ kind: 'heart', x: r.left + r.width / 2, y: r.top })
      const result = await api.sendMessage({ ...msg, serverDraft: latest.current.serverDraft, ...(flutter ? { flutter: true } : {}) }, sendAt)
      dirty.current = false
      onSent(result, !!sendAt)
    } catch (e) {
      sending.current = false
      setState('idle')
      onStatus(`Not sent: ${(e as Error).message}`, true)
    }
  }

  useImperativeHandle(ref, () => ({
    flush: async () => {
      if (sending.current) return
      await save()
    },
    send: () => void send(),
    saveDraft: () => {
      dirty.current = true
      void save()
    },
    subject: () => latest.current.subject,
    dirty: () => dirty.current && !sending.current,
    snapshot: current
  }))

  useEffect(() => {
    if (ownWindow) document.title = out.subject.trim() || 'New message'
  }, [ownWindow, out.subject])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const discard = async () => {
    if (!confirm('Discard this message?')) return
    sending.current = true // stops any pending autosave
    window.clearTimeout(timer.current)
    await saving.current
    await api.discardDraft(latest.current).catch(() => {})
    onClose()
  }

  const close = async () => {
    await save()
    onClose()
    if (latest.current.serverDraft) onStatus('Saved to Drafts.')
  }

  const addAttachments = (list: OutgoingAttachment[]) => {
    if (list.length) change({ attachments: [...latest.current.attachments, ...list] })
  }

  const onDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    const paths = [...e.dataTransfer.files].map((f) => window.bridge.pathForFile(f)).filter(Boolean)
    addAttachments(await api.attachPaths(paths).catch((err: Error) => (onStatus(err.message, true), [])))
  }

  // Pasted screenshots go into the message as images; compose.ts turns them into proper inline attachments
  const onPaste = (e: React.ClipboardEvent) => {
    const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
    const html = e.clipboardData.getData('text/html')
    // Formatted text: its structure, without the colours, background and fonts of the page it came from
    if (!images.length && html) {
      e.preventDefault()
      document.execCommand('insertHTML', false, cleanPastedHtml(html))
      change()
      return
    }
    if (!images.length) return
    e.preventDefault()
    for (const f of images) {
      const r = new FileReader()
      r.onload = () => {
        document.execCommand('insertImage', false, r.result as string)
        change()
      }
      r.readAsDataURL(f)
    }
  }

  const from = accounts.find((a) => a.id === out.accountId)
  const total = out.attachments.reduce((n, a) => n + a.size, 0)

  return (
    <div className="compose" style={hidden ? { display: 'none' } : undefined} onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={onDrop}>
      <div className="compose-bar">
        <span className="split-button">
          <button ref={sendButton} className="primary" onClick={(e) => void send(undefined, e.shiftKey)} disabled={state === 'sending'} title="Send (Ctrl+Enter)">
            {state === 'sending' ? 'Sending…' : 'Send'}
          </button>
          <button
            className="primary more"
            disabled={state === 'sending'}
            title="Send later"
            aria-label="Send later"
            onClick={async () => {
              const choices = sendLaterChoices(new Date(), quickHours.current)
              const pick = await api.showMenu([
                { id: 'head', label: 'Send later', enabled: false },
                ...choices.map((c) => ({ id: c.id, label: c.label })),
                { type: 'separator' as const },
                { id: 'pick', label: 'Pick a date and time…' }
              ])
              if (pick === 'pick') return setPickTime(true)
              const c = choices.find((x) => x.id === pick)
              if (c) void send(c.at)
            }}
          >
            ▾
          </button>
        </span>
        <button className="ghost" onClick={async () => addAttachments(await api.pickFiles())}>
          📎 Attach
        </button>
        <button
          className={`ghost ${out.important ? 'important-on' : ''}`}
          title="Mark as important"
          aria-pressed={!!out.important}
          onClick={() => change({ important: !out.important })}
        >
          ❗ Important
        </button>
        {hasCert && (
          <>
            <button
              className={`ghost ${out.sign ? 'important-on' : ''}`}
              title="Sign with your certificate, so people can tell it's really from you and wasn't changed"
              aria-pressed={!!out.sign}
              onClick={() => change({ sign: !out.sign })}
            >
              🔏 Sign
            </button>
            <button
              className={`ghost ${out.encrypt ? 'important-on' : ''}`}
              title="Encrypt, so only the recipients can read it (needs their certificates)"
              aria-pressed={!!out.encrypt}
              onClick={() => change({ encrypt: !out.encrypt })}
            >
              🔒 Encrypt
            </button>
          </>
        )}
        {/* Only when this mailbox has signatures to choose between */}
        {from && signaturesOf(from).list.length > 1 && (
        <button
          className="ghost"
          title="Change the signature on this mail"
          onClick={async () => {
            const acc = accounts.find((a) => a.id === out.accountId)
            if (!acc) return
            const { list } = signaturesOf(acc)
            const current = editor.current?.querySelector('.ink-signature')?.innerHTML ?? null
            const pick = await api.showMenu([
              ...(list.length
                ? list.map((s) => ({ id: `sig:${s.id}`, label: s.name || '(no name)', checked: current !== null && sameHtml(current, s.html) }))
                : [{ id: 'none-yet', label: 'No signatures yet (add them in Settings → Accounts)', enabled: false }]),
              { type: 'separator' as const },
              { id: 'off', label: 'No signature', checked: current === null }
            ])
            if (!pick || !editor.current) return
            const sig = pick === 'off' ? undefined : list.find((s) => pick === `sig:${s.id}`)?.html
            if (pick !== 'off' && sig === undefined) return
            editor.current.innerHTML = inertHtml(swapSignature(editor.current.innerHTML, sig))
            change()
          }}
        >
          ✍ Signature ▾
        </button>
        )}
        {templateCount > 0 && (
        <button
          className="ghost"
          title="Insert a saved text, or save this mail as one"
          onClick={async () => {
            const { templates } = await api.getSettings()
            const pick = await api.showMenu([
              ...(templates.length ? templates.map((t) => ({ id: `use:${t.id}`, label: t.name })) : [{ id: 'none', label: 'No templates yet', enabled: false }]),
              { type: 'separator' as const },
              { id: 'save', label: 'Save this mail as a template…' },
              ...(templates.length ? [{ label: 'Delete a template', submenu: templates.map((t) => ({ id: `del:${t.id}`, label: t.name })) }] : [])
            ])
            if (pick === 'save') return setNaming('')
            const t = templates.find((x) => pick === `use:${x.id}`)
            if (t) return insertTemplate(t)
            const gone = templates.find((x) => pick === `del:${x.id}`)
            if (gone && (await api.confirm({ message: `Delete the template "${gone.name}"?`, ok: 'Delete' }))) {
              const left = templates.filter((x) => x.id !== gone.id)
              await api.saveSettings({ templates: left })
              setTemplateCount(left.length)
            }
          }}
        >
          📋 Templates ▾
        </button>
        )}
        <button
          className="ghost"
          title="Delivery and read reports, and saving this mail as a template"
          onClick={async () => {
            const pick = await api.showMenu([
              { id: 'delivery', label: 'Ask for a delivery report', checked: !!out.deliveryReceipt },
              { id: 'read', label: 'Ask for a read report', checked: !!out.readReceipt },
              { type: 'separator' as const },
              { id: 'template', label: 'Save this mail as a template…' }
            ])
            if (pick === 'delivery') change({ deliveryReceipt: !out.deliveryReceipt })
            if (pick === 'read') change({ readReceipt: !out.readReceipt })
            if (pick === 'template') setNaming('')
          }}
        >
          Options ▾
        </button>
        <button
          className="ghost"
          title={darkBody ? 'Show the mail on a light background while you write (only here: recipients see it as written)' : 'Show the mail on a dark background while you write (only here: recipients see it as written)'}
          aria-pressed={darkBody}
          onClick={() => {
            setBodyLook(darkBody ? 'light' : 'dark')
          }}
        >
          {darkBody ? '☀ Light' : '☾ Dark'}
        </button>
        {(out.deliveryReceipt || out.readReceipt) && (
          <small className="compose-options" title="Recipients' mail programs may not send read reports">
            {[out.deliveryReceipt && 'Delivery report', out.readReceipt && 'Read report'].filter(Boolean).join(' · ')}
          </small>
        )}
        <span className="compose-state">{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Draft saved' : ''}</span>
        <span className="grow" />
        <button className="ghost" onClick={() => void discard()}>
          Discard
        </button>
        {onPopOut && (
          <button className="ghost" onClick={onPopOut} title="Write this mail in a window of its own" aria-label="Pop out">
            ⧉
          </button>
        )}
        <button className="ghost" onClick={() => void close()} title="Close and keep the draft">
          ✕
        </button>
      </div>
      {naming !== null && (
        <form
          className="send-later-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!naming.trim()) return
            void saveTemplate(naming.trim())
            setNaming(null)
          }}
        >
          <label>
            Template name
            <input value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="e.g. Thanks, will look at it" autoFocus />
          </label>
          <button className="primary" disabled={!naming.trim()}>
            Save template
          </button>
          <button type="button" className="ghost" onClick={() => setNaming(null)}>
            Cancel
          </button>
        </form>
      )}
      {pickTime && (
        <div className="send-later-row">
          <label>
            Send on
            <input
              type="datetime-local"
              value={pickedTime}
              min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)}
              onChange={(e) => setPickedTime(e.target.value)}
              autoFocus
            />
          </label>
          <button
            className="primary"
            disabled={!pickedTime || new Date(pickedTime).getTime() <= Date.now()}
            onClick={() => {
              setPickTime(false)
              void send(new Date(pickedTime).getTime())
            }}
          >
            Schedule
          </button>
          <button className="ghost" onClick={() => setPickTime(false)}>
            Cancel
          </button>
        </div>
      )}

      <div className="compose-fields">
        <div className="field">
          <span className="field-label">From</span>
          <select
            aria-label="From"
            value={out.accountId}
            onChange={(e) => {
              const next = accounts.find((a) => a.id === e.target.value)!
              if (editor.current) editor.current.innerHTML = inertHtml(swapSignature(editor.current.innerHTML, out.inReplyTo ? replySignature(next) : signatureFor(next, 'new')))
              // The draft lives in the old account's Drafts folder; drop it there and save fresh in the new one
              if (out.serverDraft) void api.discardDraft(out).catch(() => {})
              change({ accountId: next.id, serverDraft: null })
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.senderName ? `${a.senderName} <${a.email}>` : a.email} · {a.name}
              </option>
            ))}
          </select>
        </div>
        <RecipientField
          label="To"
          value={out.to}
          onChange={(to) => change({ to })}
          extra={
            <>
              {!showCc && (
                <button className="link" onClick={() => setShowCc(true)}>
                  Cc
                </button>
              )}
              {!showBcc && (
                <button className="link" onClick={() => setShowBcc(true)}>
                  Bcc
                </button>
              )}
            </>
          }
        />
        {showCc && <RecipientField label="Cc" value={out.cc} onChange={(cc) => change({ cc })} />}
        {showBcc && <RecipientField label="Bcc" value={out.bcc} onChange={(bcc) => change({ bcc })} />}
        <div className="field">
          <input className="subject-input" aria-label="Subject" placeholder="Add a subject" value={out.subject} onChange={(e) => change({ subject: e.target.value })} />
        </div>
        {aboutOn && out.subject.trim().toLowerCase() === '/about' && <AboutNote />}
        {out.encrypt && noCert.length > 0 && (
          <div className="hint error smime-missing" role="alert">
            🔒 No certificate yet for {noCert.join(', ')}, so this can't be encrypted to them. Letterwing gets one when they send you a signed message.
          </div>
        )}
      </div>

      {out.attachments.length > 0 && (
        <div className="attachments compose-attachments">
          {out.attachments.map((a) => (
            <span key={a.id} className="chip">
              📎 {a.filename} <small>{bytes(a.size)}</small>
              <button className="chip-x" title="Remove" onClick={() => change({ attachments: out.attachments.filter((x) => x.id !== a.id) })}>
                ×
              </button>
            </span>
          ))}
          {total > 20 * 1024 * 1024 && <small className="warn-text">Over 20 MB: many mail servers will refuse this.</small>}
        </div>
      )}

      <FormatBar target={editor} onChange={change} />

      <div
        ref={editor}
        className={`editor ${bodyLook === 'dark' ? 'dark-view' : bodyLook === 'light' ? 'light-view' : ''}`}
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Message"
        suppressContentEditableWarning
        spellCheck
        onInput={() => {
          change()
          mentions.look()
        }}
        onKeyDown={(e) => {
          if (mentions.onKeyDown(e)) return change()
          // :-) becomes 🙂 as the space or punctuation after it is typed
          if (autoEmojiOn.current && SMILEY_ENDS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing && editor.current) autoEmoji(editor.current)
        }}
        onKeyUp={(e) => /^(Arrow|Home|End|Page)/.test(e.key) && mentions.look()}
        onMouseUp={() => mentions.look()}
        onBlur={() => mentions.close()}
        onPaste={onPaste}
      />
      {mentions.list}
      {from && !from.smtp && from.kind === 'imap' && <div className="warn-text">This account has no SMTP server, so it can't send.</div>}
    </div>
  )

  function focusEditorStart() {
    const el = editor.current
    if (!el) return
    el.focus()
    const range = document.createRange()
    range.setStart(el, 0)
    range.collapse(true)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }
})

const isEmail = (s: string) => /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/.test(s)

/** "Jo <jo@x.com>; sam@y.com, ..." -> addresses */
export function parseAddresses(text: string): Address[] {
  return text
    .split(/[;,\n]+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(p)
      return m ? { name: m[1].trim(), address: m[2].trim() } : { name: '', address: p }
    })
}

/** Accounts whose company address book Letterwing offered to open this session (asked once, not on every key) */
const offeredDirectory = new Set<string>()

export function RecipientField({ label, value, onChange, extra }: { label: string; value: Address[]; onChange(v: Address[]): void; extra?: React.ReactNode }) {
  const [text, setText] = useState('')
  const [local, setLocal] = useState<Contact[]>([])
  // The company address book (Microsoft 365): after a pause in typing, below the people from your own mail
  const [company, setCompany] = useState<Contact[]>([])
  const [approve, setApprove] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [active, setActive] = useState(0)
  const taken = (c: Contact) => value.some((v) => v.address.toLowerCase() === c.address)
  const suggestions = text.trim().length < 2 ? [] : [...local, ...company.filter((c) => !local.some((l) => l.address === c.address))].filter((c) => !taken(c))

  useEffect(() => {
    const t = text.trim()
    if (t.length < 2) {
      setLocal([])
      setCompany([])
      setApprove(null)
      return
    }
    let live = true
    const h = window.setTimeout(() => {
      api.suggestContacts(t).then((s) => {
        if (!live) return
        setLocal(s)
        setActive(0)
      })
    }, 120)
    const d =
      t.length >= 3 && !t.includes(',')
        ? window.setTimeout(() => {
            api.searchDirectory(t).then(
              (r) => {
                if (!live) return
                setCompany(r.found)
                setApprove(r.needsApproval.find((id) => !offeredDirectory.has(id)) ?? null)
              },
              () => live && setCompany([])
            )
          }, 350)
        : 0
    return () => {
      live = false
      window.clearTimeout(h)
      window.clearTimeout(d)
    }
  }, [text, round])

  const commit = (list: Address[]) => {
    const fresh = list.filter((a) => a.address && !value.some((v) => v.address.toLowerCase() === a.address.toLowerCase()))
    if (fresh.length) onChange([...value, ...fresh])
    setText('')
    setLocal([])
    setCompany([])
  }

  return (
    <div className="field recipients">
      <span className="field-label">{label}</span>
      <div className="chips">
        {value.map((a) => (
          <span key={a.address} className={`chip ${isEmail(a.address) ? '' : 'invalid'}`} title={a.address}>
            {a.name || a.address}
            <button className="chip-x" aria-label={`Remove ${a.name || a.address}`} onClick={() => onChange(value.filter((v) => v !== a))}>
              ×
            </button>
          </span>
        ))}
        <input
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={`suggest-${label}`}
          aria-activedescendant={suggestions.length ? `suggest-${label}-${active}` : undefined}
          value={text}
          onChange={(e) => {
            const v = e.target.value
            // Typing a separator commits what's there
            if (/[;,]$/.test(v)) commit(parseAddresses(v))
            else setText(v)
          }}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text')
            if (/[;,\n]/.test(t)) {
              e.preventDefault()
              commit(parseAddresses(t))
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && suggestions.length) {
              e.preventDefault()
              setActive((i) => Math.min(suggestions.length - 1, i + 1))
            } else if (e.key === 'ArrowUp' && suggestions.length) {
              e.preventDefault()
              setActive((i) => Math.max(0, i - 1))
            } else if ((e.key === 'Enter' || e.key === 'Tab') && (suggestions.length || text.trim())) {
              // Tab commits and then moves on to the next field as usual
              if (e.key === 'Enter') e.preventDefault()
              commit(suggestions.length ? [suggestions[active]] : parseAddresses(text))
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
            else if (e.key === 'Escape' && suggestions.length) {
              e.stopPropagation()
              setLocal([])
              setCompany([])
            }
          }}
          onBlur={() => text.trim() && commit(parseAddresses(text))}
        />
      </div>
      {extra}
      {(suggestions.length > 0 || approve) && (
        <div className="suggestions" role="listbox" id={`suggest-${label}`}>
          {suggestions.map((c, i) => (
            <div
              key={c.address}
              id={`suggest-${label}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`suggestion ${i === active ? 'active' : ''} ${c.directory ? 'from-directory' : ''}`}
              title={c.directory ? 'From your company address book' : undefined}
              onMouseDown={(e) => {
                e.preventDefault()
                commit([c])
              }}
            >
              {whoFull(c)}
              {c.directory && <span className="suggestion-tag">Company</span>}
            </div>
          ))}
          {approve && (
            <div
              className="suggestion suggestion-approve"
              onMouseDown={(e) => {
                e.preventDefault()
                offeredDirectory.add(approve)
                setApprove(null)
                void api.allowDirectory(approve).then(
                  () => setRound((n) => n + 1),
                  () => {}
                )
              }}
            >
              🏢 Search your company's address book too… <small className="hint">(asks Microsoft once, in your browser)</small>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Whether a signature in the editor is this saved one: same words and pictures (the editor rewrites some markup) */
function sameHtml(a: string, b: string): boolean {
  const key = (html: string) => {
    // DOMParser documents are inert: no pictures load while comparing
    const d = new DOMParser().parseFromString(html, 'text/html')
    return `${(d.body.textContent ?? '').replace(/\s+/g, ' ').trim()}|${d.querySelectorAll('img').length}`
  }
  return key(a) === key(b)
}

/** Type /about as a subject (a little surprise): a note only you see. Nothing changes and nothing is sent. */
function AboutNote() {
  const [stats, setStats] = useState<{ sent: number; version: string; longest: number } | null>(null)
  useEffect(() => {
    void api.surpriseStats().then(setStats)
  }, [])
  return (
    <div className="about-note" role="note">
      <div className="milestone-logo">
        <LogoSvg width={64} />
      </div>
      <div>
        <strong>Letterwing {stats?.version ?? ''}</strong>
        <div>Built one feather at a time.</div>
        <small>
          {stats ? `You've sent ${stats.sent.toLocaleString()} ${stats.sent === 1 ? 'mail' : 'mails'} with Letterwing on this computer${stats.longest > 1 ? `, ${stats.longest} working days in a row at most` : ''}. ` : ''}Only you see this note: change
          the subject before you send.
        </small>
      </div>
    </div>
  )
}
