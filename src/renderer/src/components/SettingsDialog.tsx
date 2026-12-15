import { useEffect, useRef, useState } from 'react'
import { searchSettings, SETTINGS_TABS, type SettingsTab } from '../settingsIndex'
import { type Account, type Settings } from '@shared/types'
import { KeybindingsEditor } from './KeybindingsEditor'
import { UpdateNav } from './Updates'
import { RulesSettings, type RuleDraft } from './RulesSettings'
import { SoundSettings } from './SoundSettings'
import { MailHistory } from './MailHistory'
import { AppearanceSection } from './settings/AppearanceSection'
import { ReadingSection } from './settings/ReadingSection'
import { WritingSection } from './settings/WritingSection'
import { NotificationsSection } from './settings/NotificationsSection'
import { StorageSection } from './settings/StorageSection'
import { AccountsSection } from './settings/AccountsSection'
import { CalendarSettings } from './settings/CalendarSection'
import { GeneralSection } from './settings/GeneralSection'
import { ManageSection } from './settings/ManageSection'
import { SurprisesSection } from './settings/SurprisesSection'
import { AboutSection } from './settings/AboutSection'
import { sectionDefaults, SECTION_KEYS } from './settings/reset'
import { api } from '../api'

interface Props {
  settings: Settings
  accounts: Account[]
  onChange(patch: Partial<Settings>): Promise<void>
  onAccountChange(id: string, patch: Partial<Account>): Promise<void>
  onRemoveAccount(id: string): Promise<void>
  onAddAccount(): void
  /** Accounts were added in Settings (a shared mailbox): fetch them */
  onAccountsChanged?(): Promise<void>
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

/**
 * Settings. Changes are held here until Save (Cancel drops them); the look of the window previews as you go.
 * What can't wait (signing in, removing an account, rules on the server, sound files, blocking) happens at once,
 * and says so.
 */
export function SettingsDialog({ settings: saved, accounts: savedAccounts, onChange: save, onAccountChange: saveAccount, onRemoveAccount, onAddAccount, onAccountsChanged, onClose, onPreview, initialTab, ruleDraft }: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general')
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
  const resetTo = sectionDefaults(tab, settings)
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
                {tab === 'general' && (
                  <GeneralSection
                    {...section}
                    onImport={(found) => {
                      void stage(found.settings)
                      for (const a of found.accounts) void stageAccount(a.id, a.patch)
                    }}
                  />
                )}
                {tab === 'appearance' && <AppearanceSection {...section} />}
                {tab === 'reading' && <ReadingSection {...section} />}
                {tab === 'writing' && <WritingSection {...section} onAccounts={() => setTab('accounts')} />}
                {tab === 'notifications' && <NotificationsSection {...section} onSounds={() => setTab('sounds')} />}
                {tab === 'storage' && <StorageSection {...section} onApplied={refresh} />}
                {tab === 'sounds' && <SoundSettings settings={settings} accounts={accounts} onChange={stage} onAccountChange={stageAccount} />}
                {tab === 'keyboard' && <KeybindingsEditor settings={settings} onChange={stage} />}
                {tab === 'accounts' && (
                  <AccountsSection {...section} accounts={accounts} unsaved={changed} onAccountChange={stageAccount} onRemoveAccount={onRemoveAccount} onAddAccount={onAddAccount} onAccountsChanged={async () => onAccountsChanged?.()} />
                )}
                {tab === 'rules' && <RulesSettings accounts={accounts} draft={ruleDraft} />}
                {tab === 'history' && <MailHistory {...section} accounts={accounts} />}
                {tab === 'calendars' && <CalendarSettings {...section} accounts={accounts} />}
                {tab === 'manage' && <ManageSection {...section} accounts={accounts} />}
                {tab === 'surprises' && <SurprisesSection {...section} accounts={accounts} />}
                {tab === 'about' && <AboutSection {...section} />}
                {SECTION_KEYS[tab] && (
                  <div className="set-reset">
                    <button
                      className="ghost small"
                      disabled={!resetTo}
                      title={resetTo ? undefined : 'This section is already as it comes'}
                      onClick={async () => {
                        if (resetTo && (await api.confirm({ message: `Reset ${label[tab]} to its defaults?`, detail: 'Nothing changes until you click Save.', ok: 'Reset' }))) void stage(resetTo)
                      }}
                    >
                      Reset this section to defaults
                    </button>
                  </div>
                )}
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
