import { useEffect, useState } from 'react'
import type { Account, Folder, MessageSummary, Settings } from '@shared/types'
import { api } from '../api'
import { applyFonts } from '../fonts'
import { Reader } from './Reader'

/**
 * A message in its own window (double-click in the list). Reading, printing, attachments and the toolbar work
 * here; replying, forwarding and resending open in the main window, where writing happens.
 */
export function Popout({ messageKey }: { messageKey: string }) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [accounts, setAccounts] = useState<Record<string, Account>>({})
  const [message, setMessage] = useState<MessageSummary | null>(null)
  const [gone, setGone] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)

  const reload = () =>
    api.getMessage(messageKey).then((m) => {
      setMessage(m)
      setGone(!m)
      if (m) document.title = m.subject || '(no subject)'
    })

  useEffect(() => {
    void api.getSettings().then(setSettings)
    void api.listAccounts().then((list) => setAccounts(Object.fromEntries(list.map((a) => [a.id, a]))))
    void reload()
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setDark(mq.matches)
    mq.addEventListener('change', update)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && window.close()
    window.addEventListener('keydown', esc)
    return () => {
      mq.removeEventListener('change', update)
      window.removeEventListener('keydown', esc)
    }
  }, [messageKey])

  // The same look as the main window: density and the theme's colours
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    root.dataset.density = settings.density
    root.dataset.mailcolors = settings.mailColors
    const applied = Object.entries(dark ? settings.themeVars : settings.themeVarsLight)
    for (const [k, v] of applied) root.style.setProperty(k, v)
    const unfont = applyFonts(settings)
    return () => {
      for (const [k] of applied) root.style.removeProperty(k)
      unfont()
    }
  }, [settings, dark])

  const fail = (e: Error) => setNotice({ text: e.message, error: true })
  /** Archive, delete and move take the message away: the window goes with it */
  const thenClose = (p: Promise<unknown>) => void p.then(() => window.close(), fail)

  const move = async (m: MessageSummary) => {
    const folders = await api.listFolders(m.accountId)
    const depth = (f: Folder): number => {
      let d = 0
      for (let p = f.parentId; p && d < 10; p = folders.find((x) => x.id === p)?.parentId ?? null) d++
      return d
    }
    const ordered: Folder[] = []
    const add = (parent: string | null) => {
      for (const f of folders.filter((x) => x.parentId === parent).sort((a, b) => a.name.localeCompare(b.name))) {
        ordered.push(f)
        add(f.id)
      }
    }
    add(null)
    const pick = await api.showMenu(ordered.filter((f) => f.id !== m.folderId).map((f) => ({ id: f.id, label: `${'    '.repeat(depth(f))}${f.name}` })))
    if (pick) thenClose(api.moveMessages([m.key], pick))
  }

  if (gone) return <div className="reader empty">This message has been moved or deleted.</div>
  if (!settings || !message) return <div className="reader empty">Loading…</div>
  return (
    <div className="popout">
      {notice && (
        <div className={`banner ${notice.error ? '' : 'info'}`} role={notice.error ? 'alert' : 'status'} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}
      <Reader
        popout
        message={message}
        selectedCount={1}
        accounts={accounts}
        settings={settings}
        isDraft={false}
        imagesRequest={0}
        actions={{
          reply: (kind, m) => void api.composeFrom(kind, m.key).catch(fail),
          archive: () => thenClose(api.archiveMessages([message.key])),
          remove: () => thenClose(api.deleteMessages([message.key])),
          move: () => void move(message).catch(fail),
          toggleFlag: () => void api.setFlagged([message.key], !message.flagged).then(reload, fail),
          toggleRead: () => void api.setRead([message.key], message.unread).then(reload, fail),
          editDraft: () => {},
          respondInvite: (m, answer) => void api.respondToInvite(m.key, answer).then(() => setNotice({ text: 'Response sent.', error: false }), fail),
          status: (text, error = false) => setNotice({ text, error })
        }}
      />
    </div>
  )
}
