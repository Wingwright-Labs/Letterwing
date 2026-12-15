import { useEffect, useState } from 'react'
import { type CacheInfo, type KeepMail, type Settings } from '@shared/types'
import { api } from '../../api'
import { blockEntry } from '@shared/blocking'
import { AtOnce, Card, Row, Switch } from '../settingsUi'
import { type SectionProps } from './common'

export function StorageSection({ settings, onChange, onApplied }: SectionProps & { onApplied(): Promise<void> }) {
  return (
    <>
      <Card title="Sync and storage">
        <Row name="Sync every" help="How often to check for new mail, in minutes.">
          <input
            type="number"
            className="narrow"
            min={1}
            value={settings.syncInterval}
            onChange={(e) => void onChange({ syncInterval: Math.max(1, Number(e.target.value)) })}
          />
        </Row>
        <KeepMailSetting settings={settings} onChange={onChange} />
        <Row
          name="Download full messages for reading offline"
          help="Newest first, a batch at each sync."
          more="So unread mail opens straight away and can be read without a connection. Junk and Deleted are skipped."
        >
          <select value={settings.offlineDays} onChange={(e) => void onChange({ offlineDays: Number(e.target.value) })}>
            <option value={0}>No: only when I open them</option>
            <option value={7}>From the last week</option>
            <option value={30}>From the last month</option>
            <option value={90}>From the last 3 months</option>
            <option value={365}>From the last year</option>
          </select>
        </Row>
      </Card>
      <Card title="Saving mail">
        <MailFolderSetting settings={settings} onChange={onChange} />
      </Card>
      <Card title="Privacy">
        <Row
          name="Encrypt mail on this computer"
          help="With a key kept in your system keyring."
          more={
            <>
              Message text is stored encrypted, so it can't be read from Letterwing's files without your sign-in. Subjects, senders and the one-line previews stay
              readable so the list works, and message text isn't searched on this computer (the server search still finds it). Mail already downloaded is converted in
              the background.
            </>
          }
        >
          <Switch checked={settings.encryptMail} onChange={(encryptMail) => void onChange({ encryptMail })} />
        </Row>
        <Row name="Always load remote images" help="Lets senders see when you open their mail.">
          <Switch checked={settings.loadRemoteImages} onChange={(loadRemoteImages) => void onChange({ loadRemoteImages })} />
        </Row>
      </Card>
      <Card title="Blocked senders" aside={<AtOnce />}>
        <BlockedSenders list={settings.blockedSenders} onApplied={onApplied} />
      </Card>
    </>
  )
}

/** Settings → Save mail in: where Save as EML, MSG and PDF, and Open a saved message, start */
export function MailFolderSetting({ settings, onChange }: SectionProps) {
  const chosen = settings.saveMailFolder
  const [downloads, setDownloads] = useState('')
  // The folder saving starts in now: differs from the chosen one when that folder is gone
  const [inUse, setInUse] = useState<string | null>(null)
  const [picked, setPicked] = useState(false)
  useEffect(() => {
    void api.downloadsFolder().then(setDownloads)
    void api.mailFolder().then(setInUse)
  }, [])
  const gone = !!chosen && !picked && inUse !== null && inUse !== chosen
  return (
    <Row
      name="Save mail in"
      help={
        settings.saveMailStart === 'last'
          ? `Save as EML, MSG and PDF start in the last folder you saved to (at first, ${chosen ? 'this one' : 'Downloads'}).`
          : chosen
            ? 'Save as EML, MSG and PDF start here.'
            : 'Save as EML, MSG and PDF start in your Downloads folder.'
      }
      more="Opening a saved message starts here too. You can still pick another folder each time you save; with “The last folder I saved to”, the next save starts there."
    >
      <div className="mail-folder">
        <select aria-label="Start saving in" value={settings.saveMailStart} onChange={(e) => void onChange({ saveMailStart: e.target.value as Settings['saveMailStart'] })}>
          <option value="chosen">This folder every time</option>
          <option value="last">The last folder I saved to</option>
        </select>
        <span className="mail-folder-path" title={chosen || downloads}>
          {/* Shown right to left so a long path is cut at its start, not its end; the marks keep the slashes in place */}
          {`\u200e${chosen || (downloads ? `Downloads (${downloads})` : 'Downloads')}\u200e`}
        </span>
        {gone && <small className="hint warn">That folder can't be found, so Downloads is used.</small>}
        <span className="mail-folder-buttons">
          <button
            className="ghost small"
            onClick={() =>
              void api.chooseMailFolder().then((dir) => {
                if (!dir) return
                setPicked(true)
                void onChange({ saveMailFolder: dir === downloads ? '' : dir })
              })
            }
          >
            Change…
          </button>
          {chosen && (
            <button className="ghost small" onClick={() => (setPicked(true), void onChange({ saveMailFolder: '' }))}>
              Use Downloads
            </button>
          )}
        </span>
      </div>
    </Row>
  )
}

/** Addresses and domains whose mail goes straight to Junk. Blocking happens at once (it may reach Microsoft too). */
export function BlockedSenders({ list, onApplied }: { list: string[]; onApplied(): Promise<void> }) {
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const add = async () => {
    const entry = blockEntry(input)
    if (!entry) return setError('Type an email address (jo@example.com) or a domain (example.com).')
    setError(null)
    try {
      await api.blockSender(entry)
      setInput('')
      await onApplied()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <Row
        name="Block an address or domain"
        help="Their mail goes to Junk as it arrives."
        more={
          <>
            While Letterwing is running. Blocking an address from a Microsoft 365 message (right-click → Block) also adds it to Microsoft's own blocked list, which works on
            every device; unblock it there in your Microsoft 365 web mail's junk email settings, or with Not junk on one of its messages.
          </>
        }
        as="div"
      >
        <input
          placeholder="jo@example.com or example.com"
          aria-label="Block an address or domain"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void add()
            }
          }}
        />
        <button className="ghost small" onClick={() => void add()} disabled={!input.trim()}>
          Block
        </button>
      </Row>
      {error && <div className="error">{error}</div>}
      {list.length > 0 && (
        <div className="blocked-list">
          {list.map((b) => (
            <span key={b} className="chip">
              {b}
              <button className="chip-x" title={`Unblock ${b}`} aria-label={`Unblock ${b}`} onClick={() => void api.unblockSender(b).then(onApplied)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  )
}

/** Storage: how much mail stays on this computer, and what's stored now */
export function KeepMailSetting({ settings, onChange }: SectionProps) {
  const [info, setInfo] = useState<CacheInfo | null>(null)
  useEffect(() => {
    let live = true
    const load = () => void api.cacheInfo().then((i) => live && setInfo(i))
    load()
    const t = setInterval(load, 3000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])
  const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)
  return (
    <Row
      name="Keep mail on this computer"
      help={info ? `Now: ${info.messages.toLocaleString()} messages, ${mb(info.bytes)}${info.filling ? ' · downloading older mail…' : ''}` : undefined}
      more={
        <>
          Older mail stays on the server: scroll down in a folder or search to see it. Flagged mail and drafts are always kept.
          {info && (
            <>
              {' '}
              {info.bodies.toLocaleString()} of the {info.messages.toLocaleString()} messages are fully downloaded
              {info.oldest ? `, back to ${new Date(info.oldest).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.
            </>
          )}
        </>
      }
    >
      <select value={settings.keepMail} onChange={(e) => void onChange({ keepMail: e.target.value as KeepMail })}>
        <option value="recent">Only the newest in each folder</option>
        <option value="1m">The last month</option>
        <option value="3m">The last 3 months</option>
        <option value="6m">The last 6 months</option>
        <option value="1y">The last year</option>
        <option value="all">All mail</option>
      </select>
    </Row>
  )
}
