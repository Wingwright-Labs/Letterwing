import { useEffect, useState } from 'react'
import { type Account, type Settings } from '@shared/types'
import { api } from '../../api'
import { Card, Row } from '../settingsUi'
import { type SectionProps } from './common'

/** Settings → General: the window, mail links, Undo, and the settings file */
export function GeneralSection({ settings, onChange, onImport }: SectionProps & { onImport(found: { settings: Partial<Settings>; accounts: { id: string; patch: Partial<Account> }[]; file: string }): void }) {
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)
  return (
    <>
      <Card title="Window">
        <Row
          name="When I close the window"
          help={settings.closeAction === 'tray' ? 'Get back to it from the Letterwing icon in the tray.' : undefined}
          more={settings.closeAction === 'tray' ? "New mail and reminders keep coming while it's in the tray. If your desktop has no tray, closing minimises instead." : undefined}
        >
          <select value={settings.closeAction} onChange={(e) => void onChange({ closeAction: e.target.value as Settings['closeAction'] })}>
            <option value="tray">Keep running in the tray</option>
            <option value="minimize">Minimise to the taskbar</option>
            <option value="quit">Quit Letterwing</option>
            <option value="ask">Ask me each time</option>
          </select>
        </Row>
        <Row
          name="Start with the computer"
          help={settings.startAtLogin === 'tray' ? 'Letterwing starts in the tray when you log in, so mail and reminders arrive without a window opening.' : undefined}
          more="On Linux this adds Letterwing to ~/.config/autostart, which KDE, GNOME, Xfce and most desktops follow. Under Hyprland or Sway, start it from your own config with: letterwing --hidden"
        >
          <select value={settings.startAtLogin} onChange={(e) => void onChange({ startAtLogin: e.target.value as Settings['startAtLogin'] })}>
            <option value="off">No</option>
            <option value="open">Yes, with its window open</option>
            <option value="tray">Yes, quietly in the tray</option>
          </select>
        </Row>
      </Card>
      <Card title="Mail links">
        <DefaultMailApp />
      </Card>
      <Card title="Undo">
        <Row name="Undo bar after delete, move or archive" help="How long Undo shows. The server is told a second after it goes.">
          <select aria-label="Undo bar after delete, move or archive" value={settings.undoSeconds} onChange={(e) => void onChange({ undoSeconds: Number(e.target.value) })}>
            {[...new Set([4, 7, 10, 15, 20, 30, settings.undoSeconds])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
          </select>
        </Row>
      </Card>
      <Card title="Your settings" note="Every setting and each mailbox's name, badge, colour and signatures, in a file: to keep, or to set up Letterwing the same way on another computer. Passwords and sign-in tokens are never in it.">
        <Row as="div" name="Settings file" help={note && !note.error ? note.text : 'Export saves your settings as they were last saved.'}>
          <span className="set-buttons">
            <button
              onClick={() => {
                setNote(null)
                void api.exportSettings().then(
                  (path) => path && setNote({ text: `Saved to ${path}` }),
                  (e: Error) => setNote({ text: e.message, error: true })
                )
              }}
            >
              Export settings…
            </button>
            <button
              onClick={() => {
                setNote(null)
                void api.importSettings().then(
                  (found) => {
                    if (!found) return
                    onImport(found)
                    const boxes = found.accounts.length
                    setNote({ text: `Read ${found.file}${boxes ? ` (and ${boxes} mailbox${boxes === 1 ? '' : 'es'} here)` : ''}. Check the sections, then Save.` })
                  },
                  (e: Error) => setNote({ text: e.message, error: true })
                )
              }}
            >
              Import settings…
            </button>
          </span>
        </Row>
        {note?.error && <p className="set-card-note bad">{note.text}</p>}
      </Card>
    </>
  )
}

/** Make clicking an email address anywhere (browser, documents) open a new message here */
export function DefaultMailApp() {
  const [status, setStatus] = useState<{ isDefault: boolean; canSet: boolean } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    void api.mailAppStatus().then(setStatus)
  }, [])
  if (!status) return null
  return (
    <Row
      name="Default mail app"
      as="div"
      help={note ?? (status.isDefault ? 'Letterwing opens email links (mailto:) on this computer.' : status.canSet ? 'Email links (mailto:) open a new message here.' : 'Available in the installed app.')}
    >
      {!status.isDefault && (
        <button
          className="ghost small"
          disabled={!status.canSet}
          onClick={async () => {
            const ok = await api.setDefaultMailApp()
            setStatus(await api.mailAppStatus())
            setNote(ok ? null : "Your system didn't let Letterwing change this. Choose Letterwing as the email app in your system's default apps settings.")
          }}
        >
          Make it Letterwing
        </button>
      )}
    </Row>
  )
}
