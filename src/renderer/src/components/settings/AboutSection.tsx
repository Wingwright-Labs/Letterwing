import { useEffect, useState } from 'react'
import { type DiagnosticsInfo } from '@shared/types'
import { api } from '../../api'
import { Card, Row, Switch } from '../settingsUi'
import { UpdateSettings } from '../Updates'
import { type SectionProps } from './common'

/** Settings → About: the version, updates and diagnostics */
export function AboutSection({ settings, onChange }: SectionProps) {
  return (
    <>
      <Card title="Updates">
        <UpdateSettings autoUpdate={settings.autoUpdate} onAutoUpdate={(autoUpdate) => void onChange({ autoUpdate })} />
        <Row
          name="Get beta versions"
          help={settings.updateChannel === 'beta' ? 'New versions reach you before everyone else. Tell us what goes wrong.' : 'Off: only releases everyone gets.'}
          more="Betas are versions still being tried out, so something may not work yet. Turning this off later keeps the beta you have until a release is newer."
        >
          <Switch label="Get beta versions" checked={settings.updateChannel === 'beta'} onChange={(on) => void onChange({ updateChannel: on ? 'beta' : 'stable' })} />
        </Row>
      </Card>
      <Diagnostics />
    </>
  )
}

/** Version, how each account is syncing, and the log, to send with a bug report */
export function Diagnostics() {
  const [info, setInfo] = useState<DiagnosticsInfo | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const load = () => void api.diagnostics().then((i) => live && setInfo(i))
    load()
    const t = setInterval(load, 5000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])
  if (!info) return null
  const when = (t: number | null) =>
    t ? new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : null
  const kinds: Record<string, string> = { microsoft: 'Microsoft 365', google: 'Gmail', imap: 'IMAP' }
  return (
    <Card title="Diagnostics" note="If something goes wrong, save this and send it with your bug report. Addresses are shortened and passwords and sign-in tokens are left out.">
      <Row name="Version" help={`Electron ${info.electron} on ${info.os}`}>
        <span className="set-value">{info.version}</span>
      </Row>
      {info.accounts.map((a, i) => (
        <Row
          key={i}
          name={a.name}
          help={a.state === 'error' ? `Last error: ${a.error ?? 'unknown'}` : a.lastGoodSync ? `Last synced at ${when(a.lastGoodSync)}` : 'Not synced since Letterwing started'}
        >
          <span className={`set-value ${a.state === 'error' ? 'bad' : ''}`}>
            {kinds[a.kind] ?? a.kind}: {a.state === 'error' ? 'error' : a.state === 'syncing' ? 'syncing' : 'OK'}
          </span>
        </Row>
      ))}
      <Row
        name="Waiting to reach the server"
        help={info.pending.lastError ? `Last error: ${info.pending.lastError}` : 'Moves, deletes and flags made without a connection, and messages in the Outbox.'}
      >
        <span className="set-value">
          {info.pending.waiting} change{info.pending.waiting === 1 ? '' : 's'}, {info.outbox} message{info.outbox === 1 ? '' : 's'}
        </span>
      </Row>
      <Row as="div" name="Log" help={saved ? `Saved to ${saved}` : `${Math.max(1, Math.round(info.logBytes / 1024))} KB on this computer`}>
        <span className="set-buttons">
          <button
            onClick={() => {
              setError(null)
              void api.saveDiagnostics().then((p) => p && setSaved(p), (e: Error) => setError(e.message))
            }}
          >
            Save diagnostics…
          </button>
          <button onClick={() => void api.openLogFolder().catch((e: Error) => setError(e.message))}>Open log folder</button>
        </span>
      </Row>
      {error && <p className="set-card-note bad">{error}</p>}
    </Card>
  )
}
