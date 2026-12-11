import { useEffect, useRef, useState } from 'react'
import { searchSettings, type SettingsTab } from '../settingsIndex'
import { prefKey, type Account, type AutoReplies, type AutoRepliesResult, type CacheInfo, type CalendarInfo, type KeepMail, type Settings, type SmimeCert, type TeamsApp } from '@shared/types'
import { KeybindingsEditor } from './KeybindingsEditor'
import { UpdateSettings } from './Updates'
import { api } from '../api'
import { blockEntry } from '@shared/blocking'
import { RulesSettings, type RuleDraft } from './RulesSettings'
import { installedFonts } from '../fonts'
import { SoundSettings } from './SoundSettings'
import { COLOURS } from './AccountDialog'

interface Props {
  settings: Settings
  accounts: Account[]
  onChange(patch: Partial<Settings>): Promise<void>
  onAccountChange(id: string, patch: Partial<Account>): Promise<void>
  onRemoveAccount(id: string): Promise<void>
  onAddAccount(): void
  onClose(): void
  /** Open on this tab instead of General */
  initialTab?: SettingsTab
  /** Open the Rules tab with this new rule ready to finish */
  ruleDraft?: RuleDraft
}

export type { SettingsTab }

/** Variables exposed in the theme editor. Anything in styles.css :root can also be set via the raw JSON box. */
const THEME_VARS: [string, string][] = [
  ['--accent', 'Accent'],
  ['--bg-0', 'Window background'],
  ['--bg-1', 'Panels'],
  ['--bg-2', 'Hover / selection'],
  ['--text', 'Text'],
  ['--text-dim', 'Secondary text'],
  ['--unread', 'Unread marker']
]

/** Starting points for each mode; "Standard" is the built-in palette */
const PRESETS: Record<'dark' | 'light', Record<string, Record<string, string>>> = {
  dark: {
    Standard: {},
    Verdigris: {
      '--accent': '#3ddc84',
      '--bg-0': '#080c0a',
      '--bg-1': '#0d1411',
      '--bg-2': '#18241f',
      '--bg-3': '#1f2e27',
      '--border': '#1f2c26',
      '--unread': '#3ddc84'
    }
  },
  light: {
    Standard: {},
    Verdigris: {
      '--accent': '#1e9e57',
      '--unread': '#1e9e57',
      '--bg-1': '#f3f8f5',
      '--bg-2': '#e5eee8',
      '--bg-3': '#d8e5dc',
      '--border': '#d3e0d7'
    }
  }
}

export function SettingsDialog({ settings, accounts, onChange, onAccountChange, onRemoveAccount, onAddAccount, onClose, initialTab, ruleDraft }: Props) {
  // Custom colours belong to a mode: the Theme tab edits the set for the mode showing now
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const varsKey = dark ? 'themeVars' : 'themeVarsLight'
  const themeVars = settings[varsKey]
  const [raw, setRaw] = useState(JSON.stringify(themeVars, null, 2))
  const [rawError, setRawError] = useState<string | null>(null)
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general')
  const css = getComputedStyle(document.documentElement)
  const [query, setQuery] = useState('')
  const found = searchSettings(query)
  const body = useRef<HTMLDivElement>(null)
  /** Go to a setting: its tab, scrolled to it and briefly highlighted */
  const goTo = (e: (typeof found)[number]) => {
    setQuery('')
    setTab(e.tab)
    if (!e.find) return
    setTimeout(() => {
      const els = [...(body.current?.querySelectorAll('h3, label, summary, button, p') ?? [])] as HTMLElement[]
      const hit = els.find((el) => el.textContent?.trim().startsWith(e.find)) ?? els.find((el) => el.textContent?.includes(e.find))
      if (!hit) return
      hit.scrollIntoView({ block: 'center' })
      hit.classList.add('flash')
      setTimeout(() => hit.classList.remove('flash'), 1600)
    }, 60)
  }

  const setVar = (k: string, v: string) => {
    const next = { ...themeVars, [k]: v }
    setRaw(JSON.stringify(next, null, 2))
    void onChange({ [varsKey]: next })
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog wide" ref={body} role="dialog" aria-modal="true" aria-label="Settings">
        <div className="settings-head">
          <h2>Settings</h2>
          <input
            className="settings-search"
            type="search"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) goTo(found[0])
              if (e.key === 'Escape' && query) (e.stopPropagation(), setQuery(''))
            }}
          />
        </div>
        {query.trim() && (
          <div className="settings-found" role="listbox" aria-label="Matching settings">
            {found.length === 0 && <p className="hint">No setting matches "{query.trim()}".</p>}
            {found.map((e) => (
              <button key={`${e.tab}${e.name}`} role="option" className="found" onClick={() => goTo(e)}>
                <span>{e.name}</span>
                <small className="hint">{e.tab.charAt(0).toUpperCase() + e.tab.slice(1)}</small>
              </button>
            ))}
          </div>
        )}
        <div className="tabs" hidden={!!query.trim()}>
          {(
            [
              ['general', 'General'],
              ['theme', 'Theme'],
              ['sounds', 'Sounds'],
              ['keyboard', 'Keyboard'],
              ['accounts', 'Accounts'],
              ['rules', 'Rules'],
              ['calendars', 'Calendars']
            ] as const
          ).map(([k, l]) => (
            <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </div>

        <div hidden={!!query.trim()}>
        {tab === 'general' && (
          <>
            <h3>Layout</h3>
            <div className="row">
              <label>
                Layout
                <select value={settings.layout} onChange={(e) => void onChange({ layout: e.target.value as Settings['layout'] })}>
                  <option value="auto">Fit the window</option>
                  <option value="wide">Always wide</option>
                  <option value="medium">Always medium (folders in a drawer)</option>
                  <option value="narrow">Always narrow (one pane at a time)</option>
                </select>
              </label>
              <label>
                Appearance
                <select value={settings.theme} onChange={(e) => void onChange({ theme: e.target.value as Settings['theme'] })}>
                  <option value="system">Match system</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              <label>
                Reading pane
                <select value={settings.readingPane} onChange={(e) => void onChange({ readingPane: e.target.value as Settings['readingPane'] })}>
                  <option value="right">Right</option>
                  <option value="bottom">Bottom</option>
                  <option value="off">Off</option>
                </select>
              </label>
              <label>
                Density
                <select value={settings.density} onChange={(e) => void onChange({ density: e.target.value as Settings['density'] })}>
                  <option value="compact">Compact</option>
                  <option value="comfortable">Comfortable</option>
                  <option value="spacious">Spacious</option>
                </select>
              </label>
              <label>
                Sync every (min)
                <input
                  type="number"
                  min={1}
                  value={settings.syncInterval}
                  onChange={(e) => void onChange({ syncInterval: Math.max(1, Number(e.target.value)) })}
                />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={settings.loadRemoteImages} onChange={(e) => void onChange({ loadRemoteImages: e.target.checked })} />
              Always load remote images (lets senders see when you open their mail)
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.conversations} onChange={(e) => void onChange({ conversations: e.target.checked })} />
              Show messages as conversations
            </label>
            <KeepMailSetting settings={settings} onChange={onChange} />
            <label>
              Download full messages for reading offline
              <select value={settings.offlineDays} onChange={(e) => void onChange({ offlineDays: Number(e.target.value) })}>
                <option value={0}>No: only when I open them</option>
                <option value={7}>From the last week</option>
                <option value={30}>From the last month</option>
                <option value={90}>From the last 3 months</option>
                <option value={365}>From the last year</option>
              </select>
              <small className="hint">A batch at each sync, newest first, so unread mail opens straight away and can be read without a connection. Junk and Deleted are skipped.</small>
            </label>
            <EncryptMailSetting settings={settings} onChange={onChange} />
            {settings.conversations && (
              <label>
                Clicking a conversation shows
                <select value={settings.threadView} onChange={(e) => void onChange({ threadView: e.target.value as Settings['threadView'] })}>
                  <option value="newest">Only its newest message</option>
                  <option value="conversation">The whole conversation, newest message open</option>
                  <option value="all">The whole conversation, every message open</option>
                </select>
              </label>
            )}
            <label>
              Email colours
              <select value={settings.mailColors} onChange={(e) => void onChange({ mailColors: e.target.value as Settings['mailColors'] })}>
                <option value="theme">Match my theme (dark mode makes emails dark too)</option>
                <option value="original">As the sender designed them</option>
              </select>
            </label>
            <FontSettings settings={settings} onChange={onChange} />
            <label>
              Undo send
              <select value={settings.undoSendSeconds} onChange={(e) => void onChange({ undoSendSeconds: Number(e.target.value) })}>
                <option value={0}>Off: send at once</option>
                {[5, 10, 20, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} seconds to change my mind
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mark messages as read
              <select
                value={settings.markRead === 'delay' ? `delay:${settings.markReadAfter}` : settings.markRead}
                onChange={(e) => {
                  const [markRead, after] = e.target.value.split(':')
                  void onChange({ markRead: markRead as Settings['markRead'], ...(after ? { markReadAfter: Number(after) } : {}) })
                }}
              >
                <option value="open">As soon as I open them</option>
                <option value="leave">When I move off them</option>
                {[...new Set([5, 10, 30, 60, 120, 300, settings.markReadAfter])]
                  .sort((x, y) => x - y)
                  .map((s) => (
                    <option key={s} value={`delay:${s}`}>
                      After {s < 60 ? `${s} seconds` : s === 60 ? '1 minute' : `${s / 60} minutes`} open
                    </option>
                  ))}
                <option value="manual">Never: only when I mark them (Ctrl+Q)</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.notifications} onChange={(e) => void onChange({ notifications: e.target.checked })} />
              Desktop notification for new mail <small className="hint">(sounds: Settings → Sounds)</small>
            </label>
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={settings.autoHide.on} onChange={(e) => void onChange({ autoHide: { ...settings.autoHide, on: e.target.checked } })} />
                Hide notifications by themselves
              </label>
              {settings.autoHide.on && (
                <select value={settings.autoHide.seconds} onChange={(e) => void onChange({ autoHide: { on: true, seconds: Number(e.target.value) } })} aria-label="Hide notifications after">
                  <option value={0}>when the desktop does</option>
                  {[5, 10, 20, 30, 60, 120].map((n) => (
                    <option key={n} value={n}>
                      after {n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <p className="hint">{settings.autoHide.on ? 'For every notification: new mail, reminders, the Outbox.' : 'Every notification (new mail, reminders, the Outbox) stays until you close it.'}</p>
            <label className="check">
              <input type="checkbox" checked={settings.unreadBadge} onChange={(e) => void onChange({ unreadBadge: e.target.checked })} />
              Show the number of unread messages on Letterwing's icon in the taskbar
            </label>
            <label>
              When I close the window
              <select value={settings.closeAction} onChange={(e) => void onChange({ closeAction: e.target.value as Settings['closeAction'] })}>
                <option value="tray">Keep running in the tray (new mail and reminders keep coming)</option>
                <option value="minimize">Minimise to the taskbar</option>
                <option value="quit">Quit Letterwing</option>
                <option value="ask">Ask me each time</option>
              </select>
            </label>
            {settings.closeAction === 'tray' && <small className="hint">Get back to it from the Letterwing icon in the system tray. If your desktop has no tray, closing minimises instead.</small>}
            <h3>Blocked senders</h3>
            <BlockedSenders list={settings.blockedSenders} onChange={onChange} />
            <h3>Mail links</h3>
            <DefaultMailApp />
            <h3>Updates</h3>
            <UpdateSettings autoUpdate={settings.autoUpdate} onAutoUpdate={(v) => void onChange({ autoUpdate: v })} />
          </>
        )}

        {tab === 'theme' && (
          <>
            <p className="hint">
              These colours are for {dark ? 'dark' : 'light'} mode. Switch modes with the {dark ? '☀' : '☾'} button at the top right to change the other set.
            </p>
            <h3>Presets</h3>
            <div className="presets">
              {Object.entries(PRESETS[dark ? 'dark' : 'light']).map(([name, vars]) => (
                <button
                  key={name}
                  className="ghost"
                  onClick={() => {
                    setRaw(JSON.stringify(vars, null, 2))
                    void onChange({ [varsKey]: vars })
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <div className="theme-grid">
              {THEME_VARS.map(([k, label]) => (
                <label key={k} className="theme-var">
                  <input type="color" value={toHex(themeVars[k] ?? css.getPropertyValue(k).trim())} onChange={(e) => setVar(k, e.target.value)} />
                  {label}
                </label>
              ))}
            </div>
            <details>
              <summary>Advanced: raw CSS variables</summary>
              <textarea
                className="raw"
                spellCheck={false}
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                onBlur={() => {
                  try {
                    const parsed = JSON.parse(raw || '{}') as Record<string, string>
                    setRawError(null)
                    void onChange({ [varsKey]: parsed })
                  } catch (e) {
                    setRawError((e as Error).message)
                  }
                }}
              />
              {rawError && <div className="error">{rawError}</div>}
            </details>
          </>
        )}

        {tab === 'keyboard' && <KeybindingsEditor settings={settings} onChange={onChange} />}

        {tab === 'rules' && <RulesSettings accounts={accounts} draft={ruleDraft} />}
        {tab === 'calendars' && <CalendarSettings settings={settings} accounts={accounts} onChange={onChange} />}
        {tab === 'sounds' && <SoundSettings settings={settings} accounts={accounts} onChange={onChange} onAccountChange={onAccountChange} />}

        {tab === 'accounts' && (
          <>
            <h3>Accounts</h3>
            {accounts.map((a) => (
              <AccountSettings key={a.id} account={a} onChange={(patch) => onAccountChange(a.id, patch)} onRemove={() => onRemoveAccount(a.id)} />
            ))}
            <div className="actions left">
              <button className="primary" onClick={onAddAccount}>
                + Add account
              </button>
            </div>
            <details className="advanced">
              <summary>Advanced: use your own sign-in app registration</summary>
              <p className="hint">Leave these empty to use the sign-in built into Letterwing. Only for testing a different Microsoft or Google app registration.</p>
              <div className="row">
                <label className="grow">
                  Microsoft app (client) ID
                  <input value={settings.microsoftClientId} onChange={(e) => void onChange({ microsoftClientId: e.target.value.trim() })} />
                </label>
              </div>
              <div className="row">
                <label className="grow">
                  Google OAuth client ID
                  <input value={settings.googleClientId} onChange={(e) => void onChange({ googleClientId: e.target.value.trim() })} />
                </label>
                <label className="grow">
                  Google client secret
                  <input type="password" value={settings.googleClientSecret} onChange={(e) => void onChange({ googleClientSecret: e.target.value.trim() })} />
                </label>
              </div>
            </details>
          </>
        )}
        </div>

        <div className="actions">
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

function AccountSettings({ account: a, onChange, onRemove }: { account: Account; onChange(patch: Partial<Account>): Promise<void>; onRemove(): void }) {
  const [open, setOpen] = useState(false)
  const [senderName, setSenderName] = useState(a.senderName ?? '')
  const [name, setName] = useState(a.name)
  const [badge, setBadge] = useState(a.label)
  const [signIn, setSignIn] = useState<{ busy: boolean; text: string; error?: boolean } | null>(null)
  const [ooo, setOoo] = useState(false)

  return (
    <div className="account-block">
      {ooo && <AutoRepliesEditor account={a} onClose={() => setOoo(false)} />}
      <div className="account-row">
        <span className="badge small" style={{ ['--acct' as string]: a.color }}>
          {a.label}
        </span>
        <span className="grow">
          {a.name} <small>{a.email}</small>
        </span>
        <button className="ghost small" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
        {a.kind === 'microsoft' && (
          <button className="ghost small" onClick={() => setOoo(!ooo)} title="Automatic replies while you're away, sent by Microsoft 365 even when Letterwing is closed">
            Out of office
          </button>
        )}
        {a.kind !== 'imap' && (
          <button
            className="ghost small"
            disabled={signIn?.busy}
            title="Sign in to this account again in your browser, for mail and calendar"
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
          onClick={() => {
            if (confirm(`Remove ${a.name}? Its local cache is deleted; nothing on the server changes.`)) onRemove()
          }}
        >
          Remove
        </button>
      </div>
      {signIn && <div className={signIn.error ? 'error' : 'hint'}>{signIn.text}</div>}
      {open && (
        <div className="account-detail">
          <div className="row">
            <label className="grow">
              Account name (only shown in Letterwing)
              <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== a.name && void onChange({ name: name.trim() })} />
            </label>
            <label>
              Badge
              <input
                className="badge-input"
                maxLength={4}
                value={badge}
                onChange={(e) => setBadge(e.target.value.toUpperCase())}
                onBlur={() => {
                  const v = badge.trim().toUpperCase().slice(0, 4)
                  if (v && v !== a.label) void onChange({ label: v })
                  else setBadge(a.label)
                }}
              />
            </label>
          </div>
          <div className="swatches">
            {COLOURS.map((c) => (
              <button type="button" key={c} title="Badge colour" className={`swatch ${c.toLowerCase() === a.color.toLowerCase() ? 'on' : ''}`} style={{ background: c }} onClick={() => void onChange({ color: c })} />
            ))}
            <input type="color" value={a.color} onChange={(e) => void onChange({ color: e.target.value })} title="Custom colour" />
          </div>
          <label>
            Your name (what recipients see)
            <input value={senderName} placeholder="e.g. Jo Bloggs" onChange={(e) => setSenderName(e.target.value)} onBlur={() => void onChange({ senderName: senderName.trim() })} />
          </label>
          <label>
            Signature for new mails <small>(paste your existing signature to keep its formatting and logo)</small>
          </label>
          <SignatureEditor value={a.signature ?? ''} onSave={(html) => void onChange({ signature: html })} />
          <label>
            Signature for replies and forwards
            <select
              value={!a.signatureOnReplies ? 'none' : a.replySignature === undefined ? 'same' : 'own'}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'none') void onChange({ signatureOnReplies: false })
                else if (v === 'same') void onChange({ signatureOnReplies: true, replySignature: undefined })
                // Start from the new-mail one: usually the reply one is a shorter version of it
                else void onChange({ signatureOnReplies: true, replySignature: a.replySignature ?? a.signature ?? '' })
              }}
            >
              <option value="none">No signature</option>
              <option value="same">The same as new mails</option>
              <option value="own">A different signature</option>
            </select>
          </label>
          {a.signatureOnReplies && a.replySignature !== undefined && <SignatureEditor value={a.replySignature} onSave={(html) => void onChange({ replySignature: html })} />}
          {a.kind === 'imap' && (
            <label>
              Calendar (CalDAV) address <small>(optional; uses the same login)</small>
              <input
                defaultValue={a.caldavUrl ?? ''}
                placeholder="e.g. https://caldav.fastmail.com/ · https://caldav.icloud.com/ · https://cloud.example.com/remote.php/dav"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v !== (a.caldavUrl ?? '')) void onChange({ caldavUrl: v || undefined })
                }}
              />
            </label>
          )}
          <TeamsAppSetting account={a} onChange={onChange} />
          <SmimeSettings account={a} onChange={onChange} />
        </div>
      )}
    </div>
  )
}

/** Settings → Accounts → Edit: which Teams app opens this account's meeting links (several on Linux: one per profile) */
function TeamsAppSetting({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
  const [apps, setApps] = useState<TeamsApp[]>([])
  useEffect(() => {
    void api.teamsApps().then(setApps, () => setApps([]))
  }, [])
  const chosen = a.teamsApp ? apps.find((t) => t.id === a.teamsApp) : undefined
  const unusable = apps.filter((t) => !t.takesLinks)
  return (
    <label>
      Open Teams meetings with
      <select value={a.teamsApp ?? ''} onChange={(e) => void onChange({ teamsApp: e.target.value || undefined })}>
        <option value="">The Teams app if it's installed, otherwise the browser</option>
        <option value="browser">The browser</option>
        {apps.map((t) => (
          <option key={t.id} value={t.id} disabled={!t.takesLinks && t.id !== a.teamsApp}>
            {t.name}
            {t.takesLinks ? '' : ' (its launcher doesn\'t pass links on)'}
          </option>
        ))}
        {a.teamsApp && a.teamsApp !== 'browser' && apps.length > 0 && !chosen && <option value={a.teamsApp}>{a.teamsApp} (not found)</option>}
      </select>
      {unusable.length > 0 && (
        <small className="hint">
          To pick {unusable.map((t) => t.name).join(', ')}, its launcher (.desktop file) needs %u in its Exec line, so the meeting link reaches Teams: for
          example Exec=sh -c 'teams-for-linux … "$@"' sh %u
        </small>
      )}
    </label>
  )
}

export const SUB_COLOURS = ['#4cc38a', '#e6c84f', '#e07ab8', '#3cc0c0', '#f0a04b', '#9a7cf0']

function CalendarSettings({ settings, accounts, onChange }: { settings: Settings; accounts: Account[]; onChange(patch: Partial<Settings>): Promise<void> }) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  useEffect(() => void api.listCalendars().then(setCalendars), [])
  const quiet = new Set(settings.quietCalendars)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const hours = Array.from({ length: 25 }, (_, h) => h)
  return (
    <>
      <h3>Working hours</h3>
      <div className="row">
        <label>
          Day starts
          <select value={settings.workDayStart} onChange={(e) => void onChange({ workDayStart: Number(e.target.value) })}>
            {hours.slice(0, 24).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </label>
        <label>
          Day ends
          <select value={settings.workDayEnd} onChange={(e) => void onChange({ workDayEnd: Number(e.target.value) })}>
            {hours.slice(1).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </label>
        <label>
          Reminders
          <select value={settings.reminderMinutes} onChange={(e) => void onChange({ reminderMinutes: Number(e.target.value) })}>
            {[0, 5, 10, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m === 0 ? 'Off' : `${m} minutes before`}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label>
        Colour events by
        <select value={settings.calendarColorBy} onChange={(e) => void onChange({ calendarColorBy: e.target.value as Settings['calendarColorBy'] })}>
          <option value="calendar">Calendar (the server's colour, or one you pick by right-clicking a calendar)</option>
          <option value="mailbox">Mailbox (the account's badge colour, so you can tell accounts apart)</option>
        </select>
      </label>

      {calendars.length > 0 && settings.reminderMinutes > 0 && (
        <>
          <h3>Reminder notifications</h3>
          <p className="hint">Which calendars pop up a reminder before their events.</p>
          {calendars.map((c) => {
            const k = prefKey(c.accountId, c.id)
            const acct = accounts.find((a) => a.id === c.accountId)
            return (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={!quiet.has(k)}
                  onChange={(e) => void onChange({ quietCalendars: e.target.checked ? settings.quietCalendars.filter((x) => x !== k) : [...settings.quietCalendars, k] })}
                />
                <span className="swatch on" style={{ background: settings.calendarColors[k] ?? c.color }} />
                {c.name}
                {acct && <small className="hint"> · {acct.email}</small>}
              </label>
            )
          })}
        </>
      )}

      <h3>Subscribed calendars</h3>
      <p className="hint">Read-only calendars from a link: public holidays, sports fixtures, someone's published calendar (.ics or webcal://).</p>
      {settings.icsSubscriptions.map((s) => (
        <div key={s.id} className="account-row">
          <span className="swatch on" style={{ background: s.color }} />
          <span className="grow">
            {s.name} <small>{s.url}</small>
          </span>
          <button className="ghost small danger" onClick={() => void onChange({ icsSubscriptions: settings.icsSubscriptions.filter((x) => x.id !== s.id) })}>
            Remove
          </button>
        </div>
      ))}
      <div className="row">
        <input placeholder="Name, e.g. SA public holidays" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="grow" placeholder="https://… .ics or webcal://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button
          className="ghost"
          disabled={!/^(https?|webcals?):\/\//i.test(url.trim())}
          onClick={() => {
            const subs = settings.icsSubscriptions
            void onChange({
              icsSubscriptions: [...subs, { id: crypto.randomUUID(), name: name.trim() || 'Subscribed calendar', url: url.trim(), color: SUB_COLOURS[subs.length % SUB_COLOURS.length] }]
            })
            setName('')
            setUrl('')
          }}
        >
          Subscribe
        </button>
      </div>
    </>
  )
}

/** <input type=color> only takes #rrggbb */
function toHex(v: string): string {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('')
  const c = document.createElement('canvas').getContext('2d')!
  c.fillStyle = v || '#000'
  return /^#[0-9a-f]{6}$/i.test(c.fillStyle) ? c.fillStyle : '#000000'
}

/** Make clicking an email address anywhere (browser, documents) open a new message here */
function DefaultMailApp() {
  const [status, setStatus] = useState<{ isDefault: boolean; canSet: boolean } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    void api.mailAppStatus().then(setStatus)
  }, [])
  if (!status) return null
  if (status.isDefault) return <p className="hint">Letterwing opens email links (mailto:) on this computer.</p>
  return (
    <div className="row">
      <button
        className="ghost"
        disabled={!status.canSet}
        onClick={async () => {
          const ok = await api.setDefaultMailApp()
          setStatus(await api.mailAppStatus())
          setNote(ok ? null : "Your system didn't let Letterwing change this itself. Choose Letterwing as the email app in your system's default apps settings.")
        }}
      >
        Make Letterwing my default mail app
      </button>
      {!status.canSet && <span className="hint">Available in the installed app.</span>}
      {note && <span className="hint">{note}</span>}
    </div>
  )
}

/** Addresses and domains whose mail goes straight to Junk */
function BlockedSenders({ list, onChange }: { list: string[]; onChange(patch: Partial<Settings>): Promise<void> }) {
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const add = async () => {
    const entry = blockEntry(input)
    if (!entry) return setError('Type an email address (jo@example.com) or a domain (example.com).')
    setError(null)
    try {
      await api.blockSender(entry)
      setInput('')
      await onChange({})
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <p className="hint">
        Mail from these goes to Junk as it arrives, while Letterwing is running. Blocking an address from a Microsoft 365 message (right-click → Block) also
        adds it to Microsoft's own blocked list, which works on every device; unblock it there in your Microsoft 365 web mail's junk email settings, or with
        Not junk on one of its messages.
      </p>
      {list.length > 0 && (
        <div className="blocked-list">
          {list.map((b) => (
            <span key={b} className="chip">
              {b}
              <button className="chip-x" title={`Unblock ${b}`} onClick={() => void api.unblockSender(b).then(() => onChange({}))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="row">
        <input
          placeholder="Block an address or domain"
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
        <button className="ghost" onClick={() => void add()} disabled={!input.trim()}>
          Block
        </button>
      </div>
      {error && <div className="error">{error}</div>}
    </>
  )
}

/** An editable signature: paste one with its formatting, or add a picture (kept small: it goes out with every mail) */
function SignatureEditor({ value, onSave }: { value: string; onSave(html: string): void }) {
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

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 1_500_000) return reject(new Error('That picture is over 1.5 MB. Use a smaller one.'))
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}

/** The app's font, and the font (and size) new mails are written in. Any installed font; blank is the built-in choice. */
function FontSettings({ settings, onChange }: { settings: Settings; onChange(patch: Partial<Settings>): Promise<unknown> | void }) {
  const [fonts, setFonts] = useState<string[]>([])
  const [appFont, setAppFont] = useState(settings.appFont)
  const [mailFont, setMailFont] = useState(settings.mailFont)
  useEffect(() => {
    void installedFonts().then(setFonts)
  }, [])
  return (
    <>
      <datalist id="installed-fonts">
        {fonts.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <div className="row">
        <label className="grow">
          App font
          <input
            list="installed-fonts"
            value={appFont}
            placeholder="Built-in (Inter, else your system font)"
            onChange={(e) => setAppFont(e.target.value)}
            onBlur={() => void onChange({ appFont: appFont.trim() })}
          />
        </label>
        <label className="grow">
          Font for new mails
          <input
            list="installed-fonts"
            value={mailFont}
            placeholder="Calibri (else Segoe UI or Arial)"
            onChange={(e) => setMailFont(e.target.value)}
            onBlur={() => void onChange({ mailFont: mailFont.trim() })}
          />
        </label>
        <label>
          Size
          <select value={settings.mailFontSize} onChange={(e) => void onChange({ mailFontSize: Number(e.target.value) })}>
            {[8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20].map((n) => (
              <option key={n} value={n}>
                {n} pt
              </option>
            ))}
          </select>
        </label>
      </div>
      <small className="hint">Recipients see your mail font if they have it installed, otherwise their closest match. Pick from the list, or type any font name.</small>
    </>
  )
}

/** Settings → General: how much mail stays on this computer, and what's stored now */
function KeepMailSetting({ settings, onChange }: { settings: Settings; onChange(patch: Partial<Settings>): Promise<void> }) {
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
    <label>
      Keep mail on this computer
      <select value={settings.keepMail} onChange={(e) => void onChange({ keepMail: e.target.value as KeepMail })}>
        <option value="recent">Only the newest in each folder (older loads when I scroll)</option>
        <option value="1m">The last month, every folder</option>
        <option value="3m">The last 3 months, every folder</option>
        <option value="6m">The last 6 months, every folder</option>
        <option value="1y">The last year, every folder</option>
        <option value="all">All mail, every folder</option>
      </select>
      <small className="hint">
        Older mail stays on the server: scroll down in a folder or search to see it. Flagged mail and drafts are always kept.
        {info && (
          <>
            {' '}
            Now: {info.messages.toLocaleString()} messages ({info.bodies.toLocaleString()} fully downloaded)
            {info.oldest ? ` back to ${new Date(info.oldest).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}, {mb(info.bytes)}
            {info.filling ? ' · downloading older mail…' : ''}
          </>
        )}
      </small>
    </label>
  )
}

/** Plain text for the reply boxes, and back: Microsoft keeps the replies as HTML */
const htmlToText = (html: string) => {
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
function AutoRepliesEditor({ account, onClose }: { account: Account; onClose(): void }) {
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

/** Encrypt mail on this computer: its own error line, since turning it on needs the system keyring */
function EncryptMailSetting({ settings, onChange }: { settings: Settings; onChange(patch: Partial<Settings>): Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <div>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.encryptMail}
          onChange={(e) => {
            setError(null)
            onChange({ encryptMail: e.target.checked }).catch((err: Error) => setError(err.message))
          }}
        />
        Encrypt mail on this computer
      </label>
      <small className="hint">
        Message text is stored encrypted, with a key kept in your system keyring, so it can't be read from Letterwing's files without your sign-in. Subjects, senders and the
        one-line previews stay readable so the list works, and message text isn't searched on this computer (the server search still finds it). Mail already downloaded is converted in the background.
      </small>
      {error && <small className="hint error">{error}</small>}
    </div>
  )
}

/** Settings → Accounts → S/MIME: the account's certificate, for signed and encrypted mail */
function SmimeSettings({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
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
    <div className="smime">
      <div className="field-title">Signed and encrypted mail (S/MIME)</div>
      {cert ? (
        <>
          <div className="hint">
            🔏 Certificate for {cert.emails.join(', ')}, from {cert.issuer}, valid until {until(cert.notAfter)}.
          </div>
          <label className="check">
            <input type="checkbox" checked={!!a.smimeSign} onChange={(e) => void onChange({ smimeSign: e.target.checked })} />
            Sign every new message (you can switch it off for one message)
          </label>
          <button
            className="ghost small danger"
            onClick={() => {
              if (!window.confirm(`Remove the certificate for ${a.email}? Encrypted mail to you can't be opened in Letterwing until you add it again.`)) return
              void api.smimeRemove(a.id).then(() => setCert(null))
            }}
          >
            Remove certificate
          </button>
        </>
      ) : file ? (
        <form
          className="row"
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
          <label className="grow">
            Password for {file}
            <input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button type="submit">Add</button>
          <button type="button" className="ghost" onClick={() => setFile(null)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <small className="hint">
            Add your certificate (a .pfx or .p12 file with its private key, from your IT department or a certificate authority) to sign your mail and to read mail encrypted for you.
            You can send encrypted mail to people once they've sent you a signed message.
          </small>
          <button className="ghost small" onClick={() => void api.smimeChooseFile().then((f) => (setError(null), setFile(f)))}>
            Add certificate…
          </button>
        </>
      )}
      {error && <small className="hint error">{error}</small>}
    </div>
  )
}
