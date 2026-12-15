import { useEffect, useState } from 'react'
import { prefKey, type Account, type Folder, type MutedConversation } from '@shared/types'
import { api } from '../../api'
import { AtOnce, Card, Row } from '../settingsUi'
import { type SectionProps } from './common'

/**
 * Settings → Manage: the lists made elsewhere (templates in the editor, saved searches in the search box,
 * hidden folders and muted conversations from right-click menus), to rename, remove or bring back here.
 */
export function ManageSection({ settings, onChange, accounts }: SectionProps & { accounts: Account[] }) {
  return (
    <>
      <Card title="Templates" note={settings.templates.length ? 'Saved texts to start a mail with: Templates ▾ in the editor.' : 'None yet. In the editor: Templates ▾ → Save this mail as a template.'}>
        {settings.templates.map((t) => (
          <NamedRow
            key={t.id}
            name={t.name}
            help={t.subject ? `Subject: ${t.subject}` : undefined}
            label="Template name"
            onRename={(name) => void onChange({ templates: settings.templates.map((x) => (x.id === t.id ? { ...x, name } : x)) })}
            onRemove={() => void onChange({ templates: settings.templates.filter((x) => x.id !== t.id) })}
          />
        ))}
      </Card>
      <Card title="Saved searches" note={settings.savedSearches.length ? 'Listed under the folders, run again with one click.' : 'None yet. Search, then ☆ Save in the search box keeps it.'}>
        {settings.savedSearches.map((s) => (
          <NamedRow
            key={s.id}
            name={s.name}
            help={s.query}
            label="Saved search name"
            onRename={(name) => void onChange({ savedSearches: settings.savedSearches.map((x) => (x.id === s.id ? { ...x, name } : x)) })}
            onRemove={() => void onChange({ savedSearches: settings.savedSearches.filter((x) => x.id !== s.id) })}
          />
        ))}
      </Card>
      <HiddenFolders settings={settings} onChange={onChange} accounts={accounts} />
      <MutedList accounts={accounts} />
    </>
  )
}

/** A template or saved search: its name (editable) and Remove */
function NamedRow({ name, help, label, onRename, onRemove }: { name: string; help?: string; label: string; onRename(name: string): void; onRemove(): void }) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  return (
    <Row
      as="div"
      name={
        <input
          className="manage-name"
          aria-label={label}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => (value.trim() && value.trim() !== name ? onRename(value.trim()) : setValue(name))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      }
      help={help}
    >
      <button className="ghost small danger" onClick={onRemove}>
        Remove
      </button>
    </Row>
  )
}

/** Folders left out of the folder list, to show again */
function HiddenFolders({ settings, onChange, accounts }: SectionProps & { accounts: Account[] }) {
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  useEffect(() => {
    let live = true
    void Promise.all(accounts.map((a) => api.listFolders(a.id).then((f) => [a.id, f] as const, () => [a.id, [] as Folder[]] as const))).then((all) => live && setFolders(Object.fromEntries(all)))
    return () => {
      live = false
    }
  }, [accounts.map((a) => a.id).join()])
  const hidden = accounts.flatMap((a) => (folders[a.id] ?? []).filter((f) => settings.folderPrefs[prefKey(a.id, f.id)]?.hidden).map((f) => ({ a, f })))
  const show = (a: Account, f: Folder) => {
    const k = prefKey(a.id, f.id)
    const { hidden: _gone, ...rest } = settings.folderPrefs[k] ?? {}
    void onChange({ folderPrefs: { ...settings.folderPrefs, [k]: rest } })
  }
  return (
    <Card title="Hidden folders" note={hidden.length ? 'Left out of the folder list, with their subfolders. They still sync and are searched.' : 'None. Right-click a folder → Hide folder to leave it out of the list.'}>
      {hidden.map(({ a, f }) => (
        <Row key={prefKey(a.id, f.id)} as="div" name={f.name} help={a.email}>
          <button className="ghost small" onClick={() => show(a, f)}>
            Show
          </button>
        </Row>
      ))}
    </Card>
  )
}

/** Muted conversations: new mail in them arrives read and silent. Unmuting happens at once. */
function MutedList({ accounts }: { accounts: Account[] }) {
  const [list, setList] = useState<MutedConversation[] | null>(null)
  const load = () => void api.mutedConversations().then(setList, () => setList([]))
  useEffect(load, [])
  const email = (id: string) => accounts.find((a) => a.id === id)?.email ?? ''
  return (
    <Card title="Muted conversations" aside={<AtOnce />} note={list?.length ? 'New mail in these arrives already read, with no notification or sound.' : 'None. Right-click a message → Organise → Mute conversation.'}>
      {list?.map((m) => (
        <Row
          key={`${m.accountId}\u0000${m.threadId}`}
          as="div"
          name={m.subject || '(no subject)'}
          help={`${m.from ? `${m.from} · ` : ''}${email(m.accountId)} · muted ${new Date(m.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`}
        >
          <button className="ghost small" onClick={() => void api.unmuteConversation(m.accountId, m.threadId).then(load)}>
            Unmute
          </button>
        </Row>
      ))}
    </Card>
  )
}
