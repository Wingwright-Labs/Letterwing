import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/types'
import { api, on } from '../api'
import { Row, Switch } from './settingsUi'

export function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    api.getUpdateStatus().then(setStatus, () => {})
    return on('update:status', (s) => setStatus(s as UpdateStatus))
  }, [])
  return status
}

/** Top-bar button; only shown when there's something to act on */
export function UpdatePill() {
  const status = useUpdateStatus()
  if (!status) return null
  const pill = (label: string, title: string) => (
    <button className="update-pill" title={title} onClick={() => void api.installUpdate()}>
      {label}
    </button>
  )
  if (status.state === 'ready') return pill('↻ Restart to update', `Version ${status.version} has been downloaded`)
  if (status.state === 'available') return pill(`⤓ v${status.version} available`, status.assetName ? `Download ${status.assetName}` : 'Open the release page')
  if (status.state === 'downloaded') return pill(`✓ Install v${status.version}`, `Open ${status.file}`)
  if (status.state === 'downloading') return <span className="update-pill quiet">Updating {status.progress ?? 0}%</span>
  return null
}

function describe(s: UpdateStatus): string {
  if (s.mode === 'disabled') return 'Updates are off in development builds.'
  switch (s.state) {
    case 'checking':
      return 'Checking for updates…'
    case 'downloading':
      return `Downloading version ${s.version}… ${s.progress ?? 0}%`
    case 'ready':
      return `Version ${s.version} is ready. Restart to install it.`
    case 'available':
      return s.error ?? (s.assetName ? `Version ${s.version} is available: ${s.assetName}.` : `Version ${s.version} is available on the release page.`)
    case 'downloaded':
      return `Version ${s.version} downloaded to ${s.file}. Open it to install, or run the command below.`
    case 'up-to-date':
      return `You're up to date.${s.lastChecked ? ` Last checked ${new Date(s.lastChecked).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''}`
    case 'error':
      return `Couldn't check for updates: ${s.error}`
    default:
      return s.mode === 'auto' ? 'Updates download in the background and install when you restart.' : "You'll be told when a new version is released."
  }
}

/** Settings sidebar, at the bottom: the version, how it stands, and the one thing to do about it */
export function UpdateNav() {
  const status = useUpdateStatus()
  if (!status) return null
  const busy = status.state === 'checking' || status.state === 'downloading'
  const short =
    status.mode === 'disabled'
      ? 'Development build'
      : status.state === 'checking'
        ? 'Checking for updates…'
        : status.state === 'downloading'
          ? `Downloading ${status.version}… ${status.progress ?? 0}%`
          : status.state === 'ready'
            ? `${status.version} is ready to install`
            : status.state === 'available' || status.state === 'downloaded'
              ? `${status.version} is available`
              : status.state === 'up-to-date'
                ? 'Up to date'
                : status.state === 'error'
                  ? "Couldn't check for updates"
                  : ''
  return (
    <div className="settings-version" title={describe(status)}>
      <div>
        Letterwing <b>{status.currentVersion}</b>
      </div>
      {short && <small className={status.state === 'error' ? 'error' : 'hint'}>{short}</small>}
      {status.state === 'ready' || status.state === 'available' || status.state === 'downloaded' ? (
        <button className="primary small" onClick={() => void api.installUpdate()}>
          {status.state === 'ready' ? 'Restart & update' : status.state === 'downloaded' ? 'Open installer' : status.assetName ? 'Download' : 'Release page'}
        </button>
      ) : (
        status.mode !== 'disabled' && (
          <button className="link" disabled={busy} onClick={() => void api.checkForUpdates()}>
            Check now
          </button>
        )
      )}
    </div>
  )
}

/** Settings → Storage and privacy → Updates. The version itself is at the bottom of the sidebar. */
export function UpdateSettings({ autoUpdate, onAutoUpdate }: { autoUpdate: boolean; onAutoUpdate(v: boolean): void }) {
  const status = useUpdateStatus()
  if (!status) return null
  return (
    <>
      {status.mode !== 'disabled' && (
        <Row name="Check for updates automatically" help={describe(status)}>
          <Switch checked={autoUpdate} onChange={onAutoUpdate} />
        </Row>
      )}
      {status.mode === 'disabled' && <p className="hint">{describe(status)}</p>}
      {status.releaseUrl && status.version && (
        <Row name={`What's new in ${status.version}`} as="div">
          <button className="ghost small" onClick={() => void api.openReleasePage()}>
            Release notes
          </button>
        </Row>
      )}
      {status.state === 'downloaded' && (
        <Row name="Install it yourself" help="Or run this command." as="div" wide>
          <span className="row">
            <input className="grow" readOnly aria-label="Install command" value={status.installCommand ?? ''} onFocus={(e) => e.target.select()} />
            <button className="ghost small" onClick={() => void navigator.clipboard.writeText(status.installCommand ?? '')}>
              Copy
            </button>
            <button className="ghost small" onClick={() => void api.showUpdateFile()}>
              Show in folder
            </button>
          </span>
        </Row>
      )}
    </>
  )
}
