import { useEffect, useRef, useState } from 'react'
import { PRESETS, presetColours } from '@shared/themes'
import { searchSettings, SETTINGS_TABS, type SettingsTab } from '../settingsIndex'
import { prefKey, type Account, type Signature, type AutoReplies, type AutoRepliesResult, type CacheInfo, type CalendarInfo, type DiagnosticsInfo, type KeepMail, type Settings, type SmimeCert, type TeamsApp } from '@shared/types'
import { KeybindingsEditor } from './KeybindingsEditor'
import { UpdateNav, UpdateSettings } from './Updates'
import { api } from '../api'
import { FormatBar } from './FormatBar'
import { blockEntry } from '@shared/blocking'
import { RulesSettings, type RuleDraft } from './RulesSettings'
import { MailHistory } from './MailHistory'
import { installedFonts } from '../fonts'
import { SoundSettings } from './SoundSettings'
import { COLOURS } from './AccountDialog'
import { AtOnce, Card, Row, Switch } from './settingsUi'
import { SURPRISE_GROUPS, SURPRISES, surpriseOn, type FlightLog, type SurpriseKey } from '@shared/surprises'
import { READING_SIZES, ZOOM_STEPS } from '@shared/zoom'
import { signaturePatch, signaturesOf } from '@shared/signatures'

interface Props {
  settings: Settings
  accounts: Account[]
  onChange(patch: Partial<Settings>): Promise<void>
  onAccountChange(id: string, patch: Partial<Account>): Promise<void>
  onRemoveAccount(id: string): Promise<void>
  onAddAccount(): void
  onClose(): void
  /** Show unsaved look changes (theme colours, density, fonts) on the app while Settings is open; null puts them back */
  onPreview?(patch: Partial<Settings> | null): void
  /** Open on this section instead of Appearance */
  initialTab?: SettingsTab
  /** Open Rules with this new rule ready to finish */
  ruleDraft?: RuleDraft
}

export type { SettingsTab }

/** Settings the app can show before they're saved: the look of the window */
const PREVIEWED: (keyof Settings)[] = ['readingTextSize', 'density', 'readingPane', 'mailColors', 'themeVars', 'themeVarsLight', 'appFont', 'mailFont', 'mailFontSize']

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

const seconds = (n: number) => (n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`)

/**
 * Settings. Changes are held here until Save (Cancel drops them); the look of the window previews as you go.
 * What can't wait (signing in, removing an account, rules on the server, sound files, blocking) happens at once,
 * and says so.
 */
export function SettingsDialog({ settings: saved, accounts: savedAccounts, onChange: save, onAccountChange: saveAccount, onRemoveAccount, onAddAccount, onClose, onPreview, initialTab, ruleDraft }: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'appearance')
  const [query, setQuery] = useState('')
  const found = searchSettings(query)
  const content = useRef<HTMLDivElement>(null)

  // Unsaved changes: settings, and each account's
  const [dirty, setDirty] = useState<Partial<Settings>>({})
  const [accountDirty, setAccountDirty] = useState<Record<string, Partial<Account>>>({})
  // Mirrors for Save, which can run in the same event as a field's blur that adds the last change
  const dirtyRef = useRef(dirty)
  const accountDirtyRef = useRef(accountDirty)
  dirtyRef.current = dirty
  accountDirtyRef.current = accountDirty
  const settings: Settings = { ...saved, ...dirty }
  const accounts = savedAccounts.map((a) => ({ ...a, ...accountDirty[a.id] }))
  const changed = Object.keys(dirty).length > 0 || Object.values(accountDirty).some((p) => Object.keys(p).length > 0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const stage = async (patch: Partial<Settings>) => {
    setSaveError(null)
    setDirty((d) => {
      const next = { ...d, ...patch }
      dirtyRef.current = next
      const look = Object.fromEntries(PREVIEWED.filter((k) => k in next).map((k) => [k, next[k]])) as Partial<Settings>
      onPreview?.(Object.keys(look).length ? look : null)
      return next
    })
  }
  const stageAccount = async (id: string, patch: Partial<Account>) => {
    setSaveError(null)
    setAccountDirty((d) => {
      const next = { ...d, [id]: { ...d[id], ...patch } }
      accountDirtyRef.current = next
      return next
    })
  }
  /** Something done at once (blocking a sender) changed the saved settings: fetch them */
  const refresh = () => save({})

  useEffect(() => () => onPreview?.(null), [])

  const commit = async (): Promise<boolean> => {
    setSaving(true)
    setSaveError(null)
    try {
      // Encryption needs the system keyring and can be refused: save it last, so the rest is saved either way
      const { encryptMail, ...rest } = dirtyRef.current
      if (Object.keys(rest).length) await save(rest)
      for (const [id, patch] of Object.entries(accountDirtyRef.current)) if (Object.keys(patch).length) await saveAccount(id, patch)
      setAccountDirty({})
      setDirty(encryptMail === undefined ? {} : { encryptMail })
      if (encryptMail !== undefined) await save({ encryptMail })
      setDirty({})
      onPreview?.(null)
      return true
    } catch (e) {
      setSaveError((e as Error).message)
      return false
    } finally {
      setSaving(false)
    }
  }
  const discard = () => {
    onPreview?.(null)
    onClose()
  }
  /** ✕ or Escape: ask first if anything is unsaved */
  const requestClose = () => (changed ? setAsking(true) : discard())

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      if (asking) setAsking(false)
      else requestClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  /** Go to a setting: its section, scrolled to it and briefly highlighted */
  const goTo = (e: (typeof found)[number]) => {
    setQuery('')
    setTab(e.tab)
    if (!e.find) return
    setTimeout(() => {
      const els = [...(content.current?.querySelectorAll('h3, .set-title, label, summary, button, p') ?? [])] as HTMLElement[]
      const hit = els.find((el) => el.textContent?.trim().startsWith(e.find)) ?? els.find((el) => el.textContent?.includes(e.find))
      if (!hit) return
      const row = (hit.closest('.set-row') as HTMLElement | null) ?? hit
      row.scrollIntoView({ block: 'center' })
      row.classList.add('flash')
      setTimeout(() => row.classList.remove('flash'), 1600)
    }, 60)
  }
  useEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [tab])

  const section = { settings, onChange: stage }
  const label = Object.fromEntries(SETTINGS_TABS)

  return (
    // Clicking outside doesn't close it: a stray click shouldn't lose changes
    <div className="overlay">
      <div className="dialog settings" role="dialog" aria-modal="true" aria-label="Settings">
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
              if (e.key === 'Escape' && query) (e.preventDefault(), e.stopPropagation(), setQuery(''))
            }}
          />
          <button className="ghost icon settings-x" title="Close settings" aria-label="Close settings" onClick={requestClose}>
            ✕
          </button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings sections">
            {SETTINGS_TABS.map(([k, l]) => (
              <button key={k} className={tab === k && !query.trim() ? 'active' : ''} aria-current={tab === k && !query.trim() ? 'page' : undefined} onClick={() => (setQuery(''), setTab(k))}>
                {l}
              </button>
            ))}
            <span className="grow" />
            <UpdateNav />
          </nav>

          <div className="settings-content" ref={content}>
            {query.trim() ? (
              <div className="settings-found" role="listbox" aria-label="Matching settings">
                {found.length === 0 && <p className="hint">No setting matches "{query.trim()}".</p>}
                {found.map((e) => (
                  <button key={`${e.tab}${e.name}`} role="option" aria-selected={false} className="found" onClick={() => goTo(e)}>
                    <span>{e.name}</span>
                    <small className="hint">{label[e.tab]}</small>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <h2 className="settings-title">{label[tab]}</h2>
                {tab === 'appearance' && <AppearanceSection {...section} />}
                {tab === 'reading' && <ReadingSection {...section} />}
                {tab === 'writing' && <WritingSection {...section} onAccounts={() => setTab('accounts')} />}
                {tab === 'notifications' && <NotificationsSection {...section} onSounds={() => setTab('sounds')} />}
                {tab === 'storage' && <StorageSection {...section} onApplied={refresh} />}
                {tab === 'sounds' && <SoundSettings settings={settings} accounts={accounts} onChange={stage} onAccountChange={stageAccount} />}
                {tab === 'keyboard' && <KeybindingsEditor settings={settings} onChange={stage} />}
                {tab === 'accounts' && (
                  <AccountsSection {...section} accounts={accounts} unsaved={changed} onAccountChange={stageAccount} onRemoveAccount={onRemoveAccount} onAddAccount={onAddAccount} />
                )}
                {tab === 'rules' && <RulesSettings accounts={accounts} draft={ruleDraft} />}
                {tab === 'history' && <MailHistory {...section} accounts={accounts} />}
                {tab === 'calendars' && <CalendarSettings {...section} accounts={accounts} />}
              </>
            )}
          </div>
        </div>

        <div className="settings-foot">
          <span className={saveError ? 'error grow' : 'hint grow'} role={saveError ? 'alert' : 'status'}>
            {saveError ?? (changed ? 'You have unsaved changes.' : '')}
          </span>
          <button className="ghost" onClick={discard} disabled={saving}>
            {changed ? 'Cancel' : 'Close'}
          </button>
          <button className="primary" disabled={!changed || saving} onClick={() => void commit().then((ok) => ok && onClose())}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {asking && (
        <div className="overlay inner">
          <div className="dialog confirm-save" role="alertdialog" aria-modal="true" aria-label="Save changes?">
            <h2>Save changes?</h2>
            <p className="hint">You changed some settings and haven't saved them.</p>
            <div className="actions">
              <button className="ghost" autoFocus onClick={() => setAsking(false)}>
                Keep editing
              </button>
              <button className="ghost danger" onClick={discard}>
                Discard
              </button>
              <button
                className="primary"
                onClick={() =>
                  void commit().then((ok) => {
                    setAsking(false)
                    if (ok) onClose()
                  })
                }
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface SectionProps {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

function AppearanceSection({ settings, onChange }: SectionProps) {
  // Custom colours belong to a mode: this edits the set for the mode showing now
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const varsKey = dark ? 'themeVars' : 'themeVarsLight'
  const themeVars = settings[varsKey]
  const [raw, setRaw] = useState(JSON.stringify(themeVars, null, 2))
  const [rawError, setRawError] = useState<string | null>(null)
  const css = getComputedStyle(document.documentElement)
  const setVars = (next: Record<string, string>) => {
    setRaw(JSON.stringify(next, null, 2))
    void onChange({ [varsKey]: next })
  }
  return (
    <>
      <Card title="Look">
        <Row name="Light or dark" help="Saved when you click Save; the rest of this page shows as you change it.">
          <select value={settings.theme} onChange={(e) => void onChange({ theme: e.target.value as Settings['theme'] })}>
            <option value="system">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row name="Density" help="How much space rows and panels take.">
          <select value={settings.density} onChange={(e) => void onChange({ density: e.target.value as Settings['density'] })}>
            <option value="compact">Compact</option>
            <option value="comfortable">Comfortable</option>
            <option value="spacious">Spacious</option>
          </select>
        </Row>
        <FontRow name="App font" help="Any installed font; empty is the built-in one." value={settings.appFont} placeholder="Built-in (Inter, else your system font)" onChange={(appFont) => void onChange({ appFont })} />
        <Row name="Zoom" help="Everything bigger or smaller, in every Letterwing window. Ctrl + and Ctrl − change it anywhere; Ctrl 0 goes back to 100%.">
          <select aria-label="Zoom" value={settings.zoom} onChange={(e) => void onChange({ zoom: Number(e.target.value) })}>
            {[...new Set([...ZOOM_STEPS, settings.zoom])]
              .sort((a, b) => a - b)
              .map((z) => (
                <option key={z} value={z}>
                  {z}%
                </option>
              ))}
          </select>
        </Row>
      </Card>
      <Card title="Layout">
        <Row name="Layout" help="Narrow windows show one pane at a time.">
          <select value={settings.layout} onChange={(e) => void onChange({ layout: e.target.value as Settings['layout'] })}>
            <option value="auto">Fit the window</option>
            <option value="wide">Always wide</option>
            <option value="medium">Always medium (folders in a drawer)</option>
            <option value="narrow">Always narrow (one pane at a time)</option>
          </select>
        </Row>
        <Row name="Reading pane">
          <select value={settings.readingPane} onChange={(e) => void onChange({ readingPane: e.target.value as Settings['readingPane'] })}>
            <option value="right">Right</option>
            <option value="bottom">Bottom</option>
            <option value="off">Off</option>
          </select>
        </Row>
      </Card>
      <Card title="Colours" note={`For ${dark ? 'dark' : 'light'} mode. Switch modes with the ${dark ? '☀' : '☾'} button at the top right to change the other set.`}>
        <Row name="Preset" as="div">
          <span className="presets">
            {Object.entries(PRESETS[dark ? 'dark' : 'light']).map(([name, vars]) => {
              const c = presetColours(dark ? 'dark' : 'light', vars)
              return (
                <button key={name} className="ghost small preset" onClick={() => setVars(vars)}>
                  <span className="swatch" aria-hidden="true" style={{ background: c['--bg-1'], borderColor: c['--accent'] }}>
                    <span style={{ background: c['--accent'] }} />
                  </span>
                  {name}
                </button>
              )
            })}
          </span>
        </Row>
        {THEME_VARS.map(([k, name]) => (
          <Row key={k} name={name}>
            <input type="color" value={toHex(themeVars[k] ?? css.getPropertyValue(k).trim())} onChange={(e) => setVars({ ...themeVars, [k]: e.target.value })} />
          </Row>
        ))}
        <details className="set-details">
          <summary>Advanced: raw CSS variables</summary>
          <textarea
            className="raw"
            spellCheck={false}
            aria-label="CSS variables as JSON"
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
      </Card>
      <SurprisesCard settings={settings} onChange={onChange} />
      {surpriseOn(settings, 'flightLog') && <FlightLogCard />}
    </>
  )
}

function ReadingSection({ settings, onChange }: SectionProps) {
  return (
    <>
      <Card title="Conversations">
        <Row name="Show messages as conversations" help="Replies are grouped with the message they answer.">
          <Switch checked={settings.conversations} onChange={(conversations) => void onChange({ conversations })} />
        </Row>
        <Row name="Clicking a conversation shows" disabled={!settings.conversations}>
          <select disabled={!settings.conversations} value={settings.threadView} onChange={(e) => void onChange({ threadView: e.target.value as Settings['threadView'] })}>
            <option value="newest">Only its newest message</option>
            <option value="conversation">The whole conversation, newest message open</option>
            <option value="all">The whole conversation, every message open</option>
          </select>
        </Row>
      </Card>
      <Card title="Messages">
        <Row name="Mark messages as read">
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
                  After {seconds(s)} open
                </option>
              ))}
            <option value="manual">Never: only when I mark them (Ctrl+Q)</option>
          </select>
        </Row>
        <Row name="Text size when reading" help="Makes emails bigger or smaller, pictures included. The rest of the window stays as it is.">
          <select aria-label="Text size when reading" value={settings.readingTextSize} onChange={(e) => void onChange({ readingTextSize: Number(e.target.value) })}>
            {[...new Set([...READING_SIZES, settings.readingTextSize])]
              .sort((a, b) => a - b)
              .map((z) => (
                <option key={z} value={z}>
                  {z === 100 ? '100% (as sent)' : `${z}%`}
                </option>
              ))}
          </select>
        </Row>
        <Row name="Email colours" help="Dark mode can make emails dark too.">
          <select value={settings.mailColors} onChange={(e) => void onChange({ mailColors: e.target.value as Settings['mailColors'] })}>
            <option value="theme">Match my theme</option>
            <option value="original">As the sender designed them</option>
          </select>
        </Row>
      </Card>
      <Card title="Mail links">
        <DefaultMailApp />
      </Card>
    </>
  )
}

function WritingSection({ settings, onChange, onAccounts }: SectionProps & { onAccounts(): void }) {
  return (
    <>
      <Card title="New mail" note={
        <>
          Signatures and your name are set for each mailbox in{' '}
          <button className="link" onClick={onAccounts}>
            Accounts
          </button>
          .
        </>
      }>
        <FontRow
          name="Font for new mails"
          help="Recipients without it see their closest match."
          value={settings.mailFont}
          placeholder="Calibri (else Segoe UI or Arial)"
          onChange={(mailFont) => void onChange({ mailFont })}
        />
        <Row name="Size">
          <select value={settings.mailFontSize} onChange={(e) => void onChange({ mailFontSize: Number(e.target.value) })}>
            {[8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20].map((n) => (
              <option key={n} value={n}>
                {n} pt
              </option>
            ))}
          </select>
        </Row>
        <Row
          name="Turn :-) into 🙂 as you type"
          help="Smileys such as :-) ;-) :D <3 and (y) become emoji. Ctrl+Z turns one back."
          more="It happens when you type the space or punctuation after the smiley. Text in quoted mail, signatures and links is left alone. 😊 in the formatting bar picks any emoji."
        >
          <Switch label="Turn :-) into 🙂 as you type" checked={settings.autoEmoji} onChange={(autoEmoji) => void onChange({ autoEmoji })} />
        </Row>
      </Card>
      <Card title="Sending">
        <Row name="Write mail in its own window" help="New mail, replies and forwards open in a window of their own. ⧉ in the editor does it for one mail.">
          <Switch label="Write mail in its own window" checked={settings.composeInWindow} onChange={(v) => void onChange({ composeInWindow: v })} />
        </Row>
        <Row name="Undo send" help="Time to take a message back after Send.">
          <select value={settings.undoSendSeconds} onChange={(e) => void onChange({ undoSendSeconds: Number(e.target.value) })}>
            <option value={0}>Off: send at once</option>
            {[5, 10, 20, 30].map((n) => (
              <option key={n} value={n}>
                {n} seconds
              </option>
            ))}
          </select>
        </Row>
      </Card>
    </>
  )
}

function NotificationsSection({ settings, onChange, onSounds }: SectionProps & { onSounds(): void }) {
  return (
    <>
      <Card title="Desktop notifications" note={
        <>
          Sounds are in{' '}
          <button className="link" onClick={onSounds}>
            Sounds
          </button>
          .
        </>
      }>
        <Row name="Desktop notification for new mail">
          <Switch checked={settings.notifications} onChange={(notifications) => void onChange({ notifications })} />
        </Row>
        <Row name="Hide notifications by themselves" help={settings.autoHide.on ? 'For every notification: new mail, reminders, the Outbox.' : 'Off: notifications stay until you close them.'} as="div">
          {settings.autoHide.on && (
            <select value={settings.autoHide.seconds} onChange={(e) => void onChange({ autoHide: { on: true, seconds: Number(e.target.value) } })} aria-label="Hide notifications after">
              <option value={0}>When the desktop does</option>
              {[5, 10, 20, 30, 60, 120].map((n) => (
                <option key={n} value={n}>
                  After {seconds(n)}
                </option>
              ))}
            </select>
          )}
          <Switch label="Hide notifications by themselves" checked={settings.autoHide.on} onChange={(on) => void onChange({ autoHide: { ...settings.autoHide, on } })} />
        </Row>
        <Row name="Unread count on the icon" help="On Letterwing's icon in the taskbar or dock.">
          <Switch checked={settings.unreadBadge} onChange={(unreadBadge) => void onChange({ unreadBadge })} />
        </Row>
      </Card>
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
    </>
  )
}

function StorageSection({ settings, onChange, onApplied }: SectionProps & { onApplied(): Promise<void> }) {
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
      <Card title="Updates">
        <UpdateSettings autoUpdate={settings.autoUpdate} onAutoUpdate={(autoUpdate) => void onChange({ autoUpdate })} />
      </Card>
      <Diagnostics />
    </>
  )
}

/** Settings → Appearance → Little surprises: all on or off, and each one */
function SurprisesCard({ settings, onChange }: SectionProps) {
  const { on, off } = settings.surprises ?? { on: true, off: [] }
  const set = (key: SurpriseKey, yes: boolean) => void onChange({ surprises: { on, off: yes ? off.filter((k) => k !== key) : [...off.filter((k) => k !== key), key] } })
  return (
    <Card title="Little surprises">
      <Row name="Little surprises" help="Small animations and notes hidden around Letterwing. They never change or send mail.">
        <Switch label="Little surprises" checked={on} onChange={(yes) => void onChange({ surprises: { on: yes, off } })} />
      </Row>
      {SURPRISE_GROUPS.map((group, g) => (
        <div key={group} className="surprise-group" role="group" aria-label={group}>
          <h4>{group}</h4>
          <div className="surprise-list">
            {SURPRISES.filter((s) => s.group === g).map((s) => (
              <label key={s.key} className={on ? '' : 'off'}>
                <input type="checkbox" checked={!off.includes(s.key)} disabled={!on} onChange={(e) => set(s.key, e.target.checked)} />
                <span>
                  {s.name}
                  <small className="hint">{s.help}</small>
                </span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </Card>
  )
}

const dayName = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** Settings → Appearance → Flight log: your mail in numbers, counted on this computer only */
function FlightLogCard() {
  const [log, setLog] = useState<FlightLog | null>(null)
  useEffect(() => {
    void api.surpriseStats().then(setLog)
  }, [])
  if (!log) return null
  const top = Math.max(1, ...log.last30)
  const days = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`
  return (
    <Card title="Flight log">
      <div className="flight-log">
        <div className="flight-stats">
          <div>
            <b>{log.sent.toLocaleString()}</b>
            <span>mails sent since {dayName(log.since)}</span>
          </div>
          <div>
            <b>{log.thisMonth.toLocaleString()}</b>
            <span>this month</span>
          </div>
          <div>
            <b>{log.busiest ? log.busiest.n.toLocaleString() : '–'}</b>
            <span>{log.busiest ? `on your busiest day, ${dayName(log.busiest.day)}` : 'on your busiest day'}</span>
          </div>
          <div>
            <b>{days(log.longest)}</b>
            <span>your longest run of mail in a row{log.current ? ` (now: ${days(log.current)})` : ''}</span>
          </div>
        </div>
        <div className="flight-bars" role="img" aria-label={`Mails sent each day for the last 30 days: ${log.last30.join(', ')}`}>
          {log.last30.map((n, i) => (
            <span key={i} style={{ height: `${Math.round((n / top) * 100)}%` }} title={`${n}`} />
          ))}
        </div>
        <small className="hint">The last 30 days. Counted on this computer only, from Letterwing 0.1.55 on: nothing about it leaves this computer.</small>
      </div>
    </Card>
  )
}

/** Settings → Save mail in: where Save as EML, MSG and PDF, and Open a saved message, start */
function MailFolderSetting({ settings, onChange }: SectionProps) {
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

/** Version, how each account is syncing, and the log, to send with a bug report */
function Diagnostics() {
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

function AccountsSection(props: SectionProps & { accounts: Account[]; unsaved: boolean; onAccountChange(id: string, patch: Partial<Account>): Promise<void>; onRemoveAccount(id: string): Promise<void>; onAddAccount(): void }) {
  const { settings, onChange } = props
  return (
    <>
      {props.accounts.map((a) => (
        <AccountSettings key={a.id} account={a} onChange={(patch) => props.onAccountChange(a.id, patch)} onRemove={() => props.onRemoveAccount(a.id)} />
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

function AccountSettings({ account: a, onChange, onRemove }: { account: Account; onChange(patch: Partial<Account>): Promise<void>; onRemove(): void }) {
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
        <button className="ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
        {a.kind === 'microsoft' && (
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
            if (await api.confirm({ message: `Remove ${a.name}?`, detail: `${a.email}\nIts mail on this computer is deleted now; nothing on the server changes.`, ok: 'Remove' })) onRemove()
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
          <Signatures account={a} onChange={onChange} />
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
          <TeamsAppSetting account={a} onChange={onChange} />
          <SmimeSettings account={a} onChange={onChange} />
        </div>
      )}
    </section>
  )
}

/** Accounts → Edit: which Teams app opens this account's meeting links (several on Linux: one per profile) */
function TeamsAppSetting({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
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

export const SUB_COLOURS = ['#4cc38a', '#e6c84f', '#e07ab8', '#3cc0c0', '#f0a04b', '#9a7cf0']

function CalendarSettings({ settings, accounts, onChange }: SectionProps & { accounts: Account[] }) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  useEffect(() => void api.listCalendars().then(setCalendars), [])
  const quiet = new Set(settings.quietCalendars)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const hours = Array.from({ length: 25 }, (_, h) => h)
  const byMailbox = settings.calendarColorBy === 'mailbox'
  // Each mailbox's calendars together, under its badge and address
  const groups = accounts.map((a) => ({ a, cals: calendars.filter((c) => c.accountId === a.id) })).filter((g) => g.cals.length)
  return (
    <>
      <Card title="Working hours" note="The day view opens here, and the hours outside them are shaded.">
        <Row name="Day starts">
          <select value={settings.workDayStart} onChange={(e) => void onChange({ workDayStart: Number(e.target.value) })}>
            {hours.slice(0, 24).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </Row>
        <Row name="Day ends">
          <select value={settings.workDayEnd} onChange={(e) => void onChange({ workDayEnd: Number(e.target.value) })}>
            {hours.slice(1).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </Row>
      </Card>

      <Card title="Display">
        <Row name="Colour events by" help={byMailbox ? "The mailbox's badge colour, so you can tell accounts apart." : "The calendar's colour (right-click a calendar to change it)."}>
          <select value={settings.calendarColorBy} onChange={(e) => void onChange({ calendarColorBy: e.target.value as Settings['calendarColorBy'] })}>
            <option value="calendar">Calendar</option>
            <option value="mailbox">Mailbox</option>
          </select>
        </Row>
      </Card>

      <Card
        title="Reminders"
        aside={
          <label className="inline">
            <span className="hint">Default</span>
            <select aria-label="Default reminder time" value={settings.reminderMinutes} onChange={(e) => void onChange({ reminderMinutes: Number(e.target.value) })}>
              {[0, 5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? 'Off' : `${m} minutes before`}
                </option>
              ))}
            </select>
          </label>
        }
        note={settings.reminderMinutes > 0 ? 'Which calendars pop up a reminder before their events.' : 'Reminders are off. Pick a time to turn them on.'}
      >
        {settings.reminderMinutes > 0 &&
          groups.map(({ a, cals }) => (
            <div key={a.id} className="cal-settings-group">
              <div className="cal-settings-account" style={{ ['--acct' as string]: a.color }}>
                <span className="badge small">{a.label}</span>
                <span>{a.email}</span>
              </div>
              {cals.map((c) => {
                const k = prefKey(c.accountId, c.id)
                return (
                  <Row
                    key={k}
                    name={
                      <>
                        <span className="cal-square" style={{ background: byMailbox ? a.color : (settings.calendarColors[k] ?? c.color) }} aria-hidden />
                        {c.name}
                      </>
                    }
                  >
                    <Switch
                      checked={!quiet.has(k)}
                      onChange={(on) => void onChange({ quietCalendars: on ? settings.quietCalendars.filter((x) => x !== k) : [...settings.quietCalendars, k] })}
                    />
                  </Row>
                )
              })}
            </div>
          ))}
      </Card>

      <Card title="Subscribed calendars" note="Read-only calendars from a link: public holidays, sports fixtures, someone's shared or published calendar (.ics or webcal://).">
        {settings.icsSubscriptions.map((s) => (
          <Row
            key={s.id}
            as="div"
            name={
              <>
                <span className="cal-square" style={{ background: s.color }} aria-hidden />
                {s.name}
              </>
            }
            help={s.url}
          >
            <button className="ghost small danger" onClick={() => void onChange({ icsSubscriptions: settings.icsSubscriptions.filter((x) => x.id !== s.id) })}>
              Remove
            </button>
          </Row>
        ))}
        <div className="row set-add">
          <input placeholder="Name, e.g. SA public holidays" aria-label="Calendar name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="grow" placeholder="https://… .ics or webcal://…" aria-label="Calendar link" value={url} onChange={(e) => setUrl(e.target.value)} />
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
      </Card>
    </>
  )
}

/** Make clicking an email address anywhere (browser, documents) open a new message here */
function DefaultMailApp() {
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

/** Addresses and domains whose mail goes straight to Junk. Blocking happens at once (it may reach Microsoft too). */
function BlockedSenders({ list, onApplied }: { list: string[]; onApplied(): Promise<void> }) {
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

/** A font row: any installed font (from the list), or typed. Kept as typed until the field is left. */
function FontRow({ name, help, value, placeholder, onChange }: { name: string; help: string; value: string; placeholder: string; onChange(v: string): void }) {
  const [fonts, setFonts] = useState<string[]>([])
  const [text, setText] = useState(value)
  useEffect(() => {
    void installedFonts().then(setFonts)
  }, [])
  const listId = `fonts-${name.replace(/\W/g, '')}`
  return (
    <Row name={name} help={help}>
      <datalist id={listId}>
        {fonts.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <input list={listId} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== value && onChange(text.trim())} />
    </Row>
  )
}

/** Storage: how much mail stays on this computer, and what's stored now */
function KeepMailSetting({ settings, onChange }: SectionProps) {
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

/** Accounts → Edit → S/MIME: the account's certificate, for signed and encrypted mail. Adding or removing one is immediate. */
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

/** <input type=color> only takes #rrggbb */
function toHex(v: string): string {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('')
  const c = document.createElement('canvas').getContext('2d')!
  c.fillStyle = v || '#000'
  return /^#[0-9a-f]{6}$/i.test(c.fillStyle) ? c.fillStyle : '#000000'
}

/**
 * An account's named signatures: add, rename, edit and delete them, and choose which one new mail and replies start
 * with. Any of them can be put on a mail while writing it (Signature ▾).
 */
function Signatures({ account: a, onChange }: { account: Account; onChange(patch: Partial<Account>): Promise<void> }) {
  const { list, forNew, forReplies } = signaturesOf(a)
  const [open, setOpen] = useState<string | null>(list.length === 1 ? list[0].id : null)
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

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 1_500_000) return reject(new Error('That picture is over 1.5 MB. Use a smaller one.'))
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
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
