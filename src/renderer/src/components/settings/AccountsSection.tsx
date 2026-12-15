import { useEffect, useRef, useState } from 'react'
import { type Account, type Signature, type AutoReplies, type AutoRepliesResult, type SmimeCert, type TeamsApp } from '@shared/types'
import { api } from '../../api'
import { FormatBar } from '../FormatBar'
import { COLOURS } from '../AccountDialog'
import { AtOnce, Card, Row, Switch } from '../settingsUi'
import { signaturePatch, signaturesOf } from '@shared/signatures'
import { type SectionProps } from './common'

export function AccountsSection(
  props: SectionProps & { accounts: Account[]; unsaved: boolean; onAccountChange(id: string, patch: Partial<Account>): Promise<void>; onRemoveAccount(id: string): Promise<void>; onAddAccount(): void; onAccountsChanged(): Promise<void> }
) {
  const { settings, onChange } = props
  return (
    <>
      {props.accounts.map((a) => (
        <AccountSettings
          key={a.id}
          account={a}
          accounts={props.accounts}
          onChange={(patch) => props.onAccountChange(a.id, patch)}
          onRemove={() => props.onRemoveAccount(a.id)}
          onAdded={props.onAccountsChanged}
        />
      ))}
      <div className="actions left">
        {/* Adding one leaves Settings: save or cancel what's changed first */}
        <button className="primary" disabled={props.unsaved} onClick={props.onAddAccount}>
          + Add account
        </button>
        {props.unsaved && <span className="hint">Save or cancel your changes first.</span>}
      </div>
      <Card title="Advanced: your own sign-in app registration" note="Leave these empty to use the sign-in built into Letterwing. Only for testing a different Microsoft or Google app registration.">
        <Row name="Microsoft app (client) ID">
          <input value={settings.microsoftClientId} onChange={(e) => void onChange({ microsoftClientId: e.target.value.trim() })} />
        </Row>
        <Row name="Google OAuth client ID">
          <input value={settings.googleClientId} onChange={(e) => void onChange({ googleClientId: e.target.value.trim() })} />
        </Row>
        <Row name="Google client secret">
          <input type="password" value={settings.googleClientSecret} onChange={(e) => void onChange({ googleClientSecret: e.target.value.trim() })} />
        </Row>
      </Card>
    </>
  )
}

export function AccountSettings({
  account: a,
  accounts,
  onChange,
  onRemove,
  onAdded
}: {
  account: Account
  accounts: Account[]
  onChange(patch: Partial<Account>): Promise<void>
  onRemove(): void
  onAdded(): Promise<void>
}) {
  const owner = a.sharedVia ? accounts.find((x) => x.id === a.sharedVia) : undefined
  const [sharing, setSharing] = useState(false)
  const [open, setOpen] = useState(false)
  const [senderName, setSenderName] = useState(a.senderName ?? '')
  const [name, setName] = useState(a.name)
  const [badge, setBadge] = useState(a.label)
  const [signIn, setSignIn] = useState<{ busy: boolean; text: string; error?: boolean } | null>(null)
  const [ooo, setOoo] = useState(false)

  return (
    <section className="set-card account-card" style={{ ['--acct' as string]: a.color }}>
      <div className="set-card-head account-row">
        <span className="badge">{a.label}</span>
        <span className="grow account-title">
          <b>{a.name}</b> <small>{a.email}</small>
        </span>
        <button className="ghost small" aria-expanded={open} title="Name, badge, colour and the name recipients see" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
        {a.kind === 'microsoft' && !a.sharedVia && (
          <button className="ghost small" aria-expanded={sharing} onClick={() => setSharing(!sharing)} title="A shared or delegated mailbox you have access to with this account">
            Open a shared mailbox
          </button>
        )}
        {a.kind === 'microsoft' && !a.sharedVia && (
          <button className="ghost small" aria-expanded={ooo} onClick={() => setOoo(!ooo)} title="Automatic replies while you're away, sent by Microsoft 365 even when Letterwing is closed">
            Out of office
          </button>
        )}
        {a.kind !== 'imap' && (
          <button
            className="ghost small"
            disabled={signIn?.busy}
            title="Sign in to this account again in your browser, for mail and calendar. Happens straight away."
            onClick={() => {
              setSignIn({ busy: true, text: 'Finish signing in in your browser…' })
              api.signInAgain(a.id).then(
                () => setSignIn({ busy: false, text: 'Signed in again.' }),
                (err: Error) => setSignIn({ busy: false, text: err.message, error: true })
              )
            }}
          >
            Sign in again
          </button>
        )}
        <button
          className="ghost small danger"
          title="Removes it straight away"
          onClick={async () => {
            if (await api.confirm({ message: `Remove ${a.name}?`, detail: `${a.email}\nIts mail on this computer is deleted now; nothing on the server changes.${accounts.some((x) => x.sharedVia === a.id) ? '\nShared mailboxes opened with it are removed too.' : ''}`, ok: 'Remove' })) onRemove()
          }}
        >
          Remove…
        </button>
      </div>
      {signIn && <div className={signIn.error ? 'error' : 'hint'}>{signIn.text}</div>}
      {ooo && <AutoRepliesEditor account={a} onClose={() => setOoo(false)} />}
      {open && (
        <div className="account-detail">
          <Row name="Account name" help="Only shown in Letterwing.">
            <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== a.name && void onChange({ name: name.trim() })} />
          </Row>
          <Row name="Badge" help="Up to 4 letters, next to its mail and folders." as="div">
            <input
              className="badge-input"
              maxLength={4}
              aria-label="Badge"
              value={badge}
              onChange={(e) => setBadge(e.target.value.toUpperCase())}
              onBlur={() => {
                const v = badge.trim().toUpperCase().slice(0, 4)
                if (v && v !== a.label) void onChange({ label: v })
                else setBadge(a.label)
              }}
            />
          </Row>
          <Row name="Badge colour" as="div">
            <span className="swatches">
              {COLOURS.map((c) => (
                <button type="button" key={c} title={`Badge colour ${c}`} aria-label={`Badge colour ${c}`} className={`swatch ${c.toLowerCase() === a.color.toLowerCase() ? 'on' : ''}`} style={{ background: c }} onClick={() => void onChange({ color: c })} />
              ))}
              <input type="color" value={a.color} onChange={(e) => void onChange({ color: e.target.value })} title="Custom colour" aria-label="Custom badge colour" />
            </span>
          </Row>
          <Row name="Your name" help="What recipients see.">
            <input value={senderName} placeholder="e.g. Jo Bloggs" onChange={(e) => setSenderName(e.target.value)} onBlur={() => void onChange({ senderName: senderName.trim() })} />
          </Row>
          {a.kind === 'imap' && (
            <Row name="Calendar (CalDAV) address" help="Optional; uses the same login.">
              <input
                defaultValue={a.caldavUrl ?? ''}
                placeholder="e.g. https://caldav.fastmail.com/"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v !== (a.caldavUrl ?? '')) void onChange({ caldavUrl: v || undefined })
                }}
              />
            </Row>
          )}
        </div>
      )}
      {sharing && <SharedMailboxAdd owner={a} accounts={accounts} onClose={() => setSharing(false)} onAdded={onAdded} />}
      {/* Always shown: what each mailbox writes with and opens meetings in */}
      <div className="account-rows">
        {a.sharedVia && (
          <Row
            name="Send mail from it"
            help={`A shared mailbox, opened with ${owner?.email ?? 'an account that was removed'}.`}
            more="Send as: mail comes from the mailbox itself, and its copy is in the mailbox's Sent Items. On behalf of: recipients see your name “on behalf of” the mailbox, and the copy is in your own Sent Items. Which one works depends on the permission your Microsoft 365 admin gave you (Send As or Send on Behalf)."
          >
            <select value={a.sendAs ?? 'as'} onChange={(e) => void onChange({ sendAs: e.target.value as 'as' | 'behalf' })}>
              <option value="as">As the mailbox (Send as)</option>
              <option value="behalf">From me, on its behalf</option>
            </select>
          </Row>
        )}
        <Signatures account={a} onChange={onChange} />
        <SmimeSettings account={a} onChange={onChange} />
        {!a.sharedVia && <TeamsAppSetting account={a} onChange={onChange} />}
      </div>
    </section>
  )
}

/** Accounts → Open a shared mailbox: its address and how to send from it; added at once */
function SharedMailboxAdd({ owner, accounts, onClose, onAdded }: { owner: Account; accounts: Account[]; onClose(): void; onAdded(): Promise<void> }) {
  const [email, setEmail] = useState('')
  const [sendAs, setSendAs] = useState<'as' | 'behalf'>('as')
  const [state, setState] = useState<{ busy: boolean; text?: string; error?: boolean }>({ busy: false })
  const add = async () => {
    const address = email.trim()
    const local = address.split('@')[0] ?? address
    const name = local.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    const used = new Set(accounts.map((x) => x.color.toLowerCase()))
    setState({ busy: true, text: 'Opening it… If your browser asks, allow Letterwing to open shared mailboxes.' })
    try {
      await api.addSharedMailbox(owner.id, {
        email: address,
        name,
        label: local.replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'SH',
        color: COLOURS.find((c) => !used.has(c.toLowerCase())) ?? COLOURS[accounts.length % COLOURS.length],
        sendAs
      })
      await onAdded()
      onClose()
    } catch (e) {
      setState({ busy: false, text: (e as Error).message, error: true })
    }
  }
  return (
    <div className="shared-add" role="group" aria-label="Open a shared mailbox">
      <p className="hint">A shared or delegated mailbox you can open with {owner.email}. It's listed with its own folders and is added straight away.</p>
      <div className="row">
        <input className="grow" type="email" placeholder="e.g. support@yourcompany.com" aria-label="Shared mailbox address" value={email} autoFocus onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && email.trim() && !state.busy && void add()} />
        <select aria-label="Send mail from it" value={sendAs} onChange={(e) => setSendAs(e.target.value as 'as' | 'behalf')}>
          <option value="as">Send as the mailbox</option>
          <option value="behalf">Send on its behalf</option>
        </select>
        <button className="primary small" disabled={!email.trim() || state.busy} onClick={() => void add()}>
          {state.busy ? 'Opening…' : 'Open it'}
        </button>
        <button className="ghost small" disabled={state.busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      {state.text && <div className={state.error ? 'error' : 'hint'}>{state.text}</div>}
    </div>
  )
}

/** Accounts → Edit: which Teams app opens this account's meeting links (several on Linux: one per profile) */
export function TeamsAppSetting({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
  const [apps, setApps] = useState<TeamsApp[]>([])
  useEffect(() => {
    void api.teamsApps().then(setApps, () => setApps([]))
  }, [])
  const chosen = a.teamsApp ? apps.find((t) => t.id === a.teamsApp) : undefined
  const unusable = apps.filter((t) => !t.takesLinks)
  return (
    <Row
      name="Open Teams meetings with"
      more={
        unusable.length > 0 ? (
          <>
            To pick {unusable.map((t) => t.name).join(', ')}, its launcher (.desktop file) needs %u in its Exec line, so the meeting link reaches Teams: for example
            Exec=sh -c 'teams-for-linux … "$@"' sh %u
          </>
        ) : undefined
      }
    >
      <select value={a.teamsApp ?? ''} onChange={(e) => void onChange({ teamsApp: e.target.value || undefined })}>
        <option value="">The Teams app if it's installed, otherwise the browser</option>
        <option value="browser">The browser</option>
        {apps.map((t) => (
          <option key={t.id} value={t.id} disabled={!t.takesLinks && t.id !== a.teamsApp}>
            {t.name}
            {t.takesLinks ? '' : " (its launcher doesn't pass links on)"}
          </option>
        ))}
        {a.teamsApp && a.teamsApp !== 'browser' && apps.length > 0 && !chosen && <option value={a.teamsApp}>{a.teamsApp} (not found)</option>}
      </select>
    </Row>
  )
}

/** Accounts → Edit → S/MIME: the account's certificate, for signed and encrypted mail. Adding or removing one is immediate. */
export function SmimeSettings({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
  const [cert, setCert] = useState<SmimeCert | null | undefined>(undefined)
  const [file, setFile] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    void api.smimeStatus(a.id).then(setCert, () => setCert(null))
  }, [a.id])
  if (cert === undefined) return null
  const until = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  return (
    <>
      {cert ? (
        <>
          <Row name="Signed and encrypted mail (S/MIME)" help={`🔏 For ${cert.emails.join(', ')}, from ${cert.issuer}, until ${until(cert.notAfter)}.`} as="div">
            <AtOnce>Removing applies at once</AtOnce>
            <button
              className="ghost small danger"
              onClick={async () => {
                if (!(await api.confirm({ message: `Remove the certificate for ${a.email}?`, detail: "Encrypted mail to you can't be opened in Letterwing until you add it again.", ok: 'Remove' }))) return
                void api.smimeRemove(a.id).then(() => setCert(null))
              }}
            >
              Remove certificate
            </button>
          </Row>
          <Row name="Sign every new message" help="You can switch it off for one message.">
            <Switch checked={!!a.smimeSign} onChange={(smimeSign) => void onChange({ smimeSign })} />
          </Row>
        </>
      ) : file ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setError(null)
            api.smimeImport(a.id, password).then(
              (c) => {
                setCert(c)
                setFile(null)
                setPassword('')
              },
              (err: Error) => setError(err.message)
            )
          }}
        >
          <Row name={`Password for ${file}`} as="div">
            <input type="password" autoFocus aria-label={`Password for ${file}`} value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="submit" className="ghost small">
              Add
            </button>
            <button type="button" className="ghost small" onClick={() => setFile(null)}>
              Cancel
            </button>
          </Row>
        </form>
      ) : (
        <Row
          name="Signed and encrypted mail (S/MIME)"
          help="Add your certificate to sign mail and read mail encrypted for you."
          more="A .pfx or .p12 file with its private key, from your IT department or a certificate authority. You can send encrypted mail to people once they've sent you a signed message. Adding it happens at once."
          as="div"
        >
          <button className="ghost small" onClick={() => void api.smimeChooseFile().then((f) => (setError(null), setFile(f)))}>
            Add certificate…
          </button>
        </Row>
      )}
      {error && <small className="hint error">{error}</small>}
    </>
  )
}

/**
 * An account's named signatures: add, rename, edit and delete them, and choose which one new mail and replies start
 * with. Any of them can be put on a mail while writing it (Signature ▾).
 */
export function Signatures({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
  const { list, forNew, forReplies } = signaturesOf(a)
  const [open, setOpen] = useState<string | null>(null)
  const save = (l: Signature[], n = forNew, r = forReplies) => void onChange(signaturePatch(l, n, r))
  const choose = (value: string, onPick: (id: string) => void, label: string) => (
    <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
      <option value="">No signature</option>
      {list.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name || '(no name)'}
        </option>
      ))}
    </select>
  )
  return (
    <>
      <Row name="Signatures" help="Paste an existing one to keep its formatting and logo. While writing, Signature ▾ switches between them." as="div" wide>
        <div className="sig-list">
          {list.map((s) => (
            <div key={s.id} className="sig-item">
              <div className="row">
                <input
                  aria-label="Signature name"
                  defaultValue={s.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim() || 'Signature'
                    if (name !== s.name) save(list.map((x) => (x.id === s.id ? { ...x, name } : x)))
                  }}
                />
                <span className="sig-uses">{[s.id === forNew && 'new mail', s.id === forReplies && 'replies'].filter(Boolean).join(' and ') || ''}</span>
                <button type="button" className="ghost small" onClick={() => setOpen(open === s.id ? null : s.id)}>
                  {open === s.id ? 'Done' : 'Edit'}
                </button>
                <button
                  type="button"
                  className="ghost small"
                  onClick={async () => {
                    if (!(await api.confirm({ message: `Delete the signature "${s.name}"?`, ok: 'Delete' }))) return
                    save(
                      list.filter((x) => x.id !== s.id),
                      forNew === s.id ? '' : forNew,
                      forReplies === s.id ? '' : forReplies
                    )
                  }}
                >
                  Delete
                </button>
              </div>
              {open === s.id && <SignatureEditor value={s.html} onSave={(html) => html !== s.html && save(list.map((x) => (x.id === s.id ? { ...x, html } : x)))} />}
            </div>
          ))}
          <div>
            <button
              type="button"
              className="ghost small"
              onClick={() => {
                const id = crypto.randomUUID()
                // The first one is used straight away; later ones wait to be chosen
                save([...list, { id, name: list.length ? `Signature ${list.length + 1}` : 'Signature', html: '' }], list.length ? forNew : id, list.length ? forReplies : id)
                setOpen(id)
              }}
            >
              + Add a signature
            </button>
          </div>
        </div>
      </Row>
      <Row name="New mail starts with">{choose(forNew, (id) => save(list, id, forReplies), 'Signature for new mail')}</Row>
      <Row name="Replies and forwards start with">{choose(forReplies, (id) => save(list, forNew, id), 'Signature for replies and forwards')}</Row>
    </>
  )
}

/** An editable signature: paste one with its formatting, or add a picture (kept small: it goes out with every mail) */
export function SignatureEditor({ value, onSave }: { value: string; onSave(html: string): void }) {
  const sig = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)
  const save = () => onSave(sig.current?.innerHTML ?? '')

  /** Put a picture where the cursor is (or at the end), no wider than a signature should be, and save */
  const insertPicture = async (url: string) => {
    const el = sig.current
    if (!el) return
    setError(null)
    const size = await new Promise<{ w: number }>((resolve) => {
      const probe = new Image()
      probe.onload = () => resolve({ w: probe.naturalWidth })
      probe.onerror = () => resolve({ w: 0 })
      probe.src = url
    })
    const img = document.createElement('img')
    img.src = url
    img.alt = ''
    if (size.w > 500) img.width = 500
    const sel = window.getSelection()
    if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const range = sel.getRangeAt(0)
      range.deleteContents()
      range.insertNode(img)
    } else el.appendChild(img)
    save()
  }

  useEffect(() => {
    if (sig.current && sig.current.innerHTML !== value) sig.current.innerHTML = value
  }, [value])

  const fromFiles = (files: FileList, e: React.SyntheticEvent) => {
    const file = [...files].find((f) => f.type.startsWith('image/'))
    if (!file) return
    e.preventDefault()
    void fileToDataUrl(file)
      .then(insertPicture)
      .catch((err: Error) => setError(err.message))
  }

  return (
    <>
      <FormatBar target={sig} onChange={save} className="signature-format" />
      <div ref={sig} className="editor signature-editor" contentEditable suppressContentEditableWarning onBlur={save} onPaste={(e) => fromFiles(e.clipboardData.files, e)} onDrop={(e) => fromFiles(e.dataTransfer.files, e)} />
      <div className="row">
        <button
          type="button"
          className="ghost small"
          onClick={() =>
            void api
              .pickImage()
              .then((url) => {
                if (url) void insertPicture(url)
              })
              .catch((e: Error) => setError(e.message))
          }
        >
          Add picture…
        </button>
        <span className="hint">A logo, or a whole signature made as a picture. You can also paste or drag one in.</span>
      </div>
      {error && <div className="error">{error}</div>}
    </>
  )
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 1_500_000) return reject(new Error('That picture is over 1.5 MB. Use a smaller one.'))
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

/** Plain text for the reply boxes, and back: Microsoft keeps the replies as HTML */
export const htmlToText = (html: string) => {
  const d = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div)>/gi, '\n'), 'text/html')
  return (d.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim()
}
const textToHtml = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!))
    .join('<br>')
/** For <input type="datetime-local">: local time, minutes */
const localInput = (ms: number | null) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '')

/** Settings → Accounts → Out of office: Microsoft 365 automatic replies */
export function AutoRepliesEditor({ account, onClose }: { account: Account; onClose(): void }) {
  const [result, setResult] = useState<AutoRepliesResult | null>(null)
  const [r, setR] = useState<AutoReplies | null>(null)
  const [internal, setInternal] = useState('')
  const [external, setExternal] = useState('')
  const [sameText, setSameText] = useState(true)
  const [state, setState] = useState<{ busy?: boolean; text?: string; error?: boolean }>({})
  const load = () =>
    void api.getAutoReplies(account.id).then(
      (res) => {
        setResult(res)
        if (res.state !== 'ok') return
        setR(res.replies)
        setInternal(htmlToText(res.replies.internal))
        setExternal(htmlToText(res.replies.external))
        setSameText(!res.replies.external || htmlToText(res.replies.external) === htmlToText(res.replies.internal))
      },
      (e: Error) => setState({ text: e.message, error: true })
    )
  useEffect(load, [account.id])

  const save = async () => {
    if (!r) return
    setState({ busy: true })
    try {
      await api.setAutoReplies(account.id, { ...r, internal: textToHtml(internal), external: textToHtml(sameText ? internal : external) })
      setState({ text: r.status === 'disabled' ? 'Automatic replies are off.' : r.status === 'scheduled' ? 'Automatic replies are set for those dates.' : 'Automatic replies are on until you turn them off.' })
    } catch (e) {
      setState({ text: (e as Error).message, error: true })
    }
  }

  return (
    <fieldset className="ooo">
      <legend>Automatic replies (out of office) · {account.email}</legend>
      {!result && !state.error && <p className="hint">Loading…</p>}
      {result?.state === 'needsApproval' && (
        <p className="hint">
          This needs the same permission as mail rules. Open the Rules tab and allow it there (or ask your IT admin), then come back.
        </p>
      )}
      {r && (
        <>
          <p className="hint">Microsoft 365 sends these itself, so they work while Letterwing is closed.</p>
          <label>
            Automatic replies
            <select value={r.status} onChange={(e) => setR({ ...r, status: e.target.value as AutoReplies['status'] })}>
              <option value="disabled">Off</option>
              <option value="alwaysEnabled">On, until I turn them off</option>
              <option value="scheduled">On, only between these times</option>
            </select>
          </label>
          {r.status === 'scheduled' && (
            <div className="row">
              <label>
                From
                <input type="datetime-local" value={localInput(r.start)} onChange={(e) => setR({ ...r, start: e.target.value ? new Date(e.target.value).getTime() : null })} />
              </label>
              <label>
                Until
                <input type="datetime-local" value={localInput(r.end)} onChange={(e) => setR({ ...r, end: e.target.value ? new Date(e.target.value).getTime() : null })} />
              </label>
            </div>
          )}
          {r.status !== 'disabled' && (
            <>
              <label>
                Reply to people in my organisation
                <textarea rows={4} value={internal} onChange={(e) => setInternal(e.target.value)} placeholder="I'm out of the office until Monday 15 December, with limited access to email." />
              </label>
              <label>
                Also reply to people outside my organisation
                <select value={r.audience} onChange={(e) => setR({ ...r, audience: e.target.value as AutoReplies['audience'] })}>
                  <option value="none">No</option>
                  <option value="contactsOnly">Only my contacts</option>
                  <option value="all">Everyone</option>
                </select>
              </label>
              {r.audience !== 'none' && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={sameText} onChange={(e) => setSameText(e.target.checked)} />
                    The same message
                  </label>
                  {!sameText && (
                    <label>
                      Reply to people outside my organisation
                      <textarea rows={4} value={external} onChange={(e) => setExternal(e.target.value)} />
                    </label>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      {state.text && <div className={state.error ? 'error' : 'hint'}>{state.text}</div>}
      <div className="actions">
        <button className="ghost" onClick={onClose}>
          Close
        </button>
        {r && (
          <button className="primary" disabled={state.busy} onClick={() => void save()}>
            {state.busy ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>
    </fieldset>
  )
}
