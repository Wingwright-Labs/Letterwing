import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ACTIONS, effectiveKeymap, type ActionId } from '@shared/keys'
import type { MenuItem } from '@shared/api'
import type { Category, MailtoRequest, OutboxItem, SavedSearch } from '@shared/types'
import {
  type Account,
  type Folder,
  type MessageSummary,
  type Outgoing,
  type MailRule,
  type Settings,
  type SyncStatus
} from '@shared/types'
import { api, on } from './api'
import { AccountDialog } from './components/AccountDialog'
import { CalendarView, type CalendarHandle } from './components/calendar/CalendarView'
import { Compose, type ComposeHandle } from './components/Compose'
import { HistoryDialog, MailHistory } from './components/MailHistory'
import { MessageList as MessageListPane } from './components/MessageList'
import { MoveDialog } from './components/MoveDialog'
import { Reader as ReaderPane } from './components/Reader'
import { SettingsDialog as SettingsPane, type SettingsTab } from './components/SettingsDialog'
import type { RuleDraft } from './components/RulesSettings'
import { ColorDialog } from './components/ColorDialog'
import { GearIcon, MenuIcon, MoonIcon, SunIcon, SyncIcon } from './components/Icons'
import { OutboxView } from './components/OutboxView'
import { PromptDialog } from './components/PromptDialog'
import { Sidebar as SidebarPane } from './components/Sidebar'
import { guarded } from './components/ErrorBoundary'
import { WhatsNew } from './components/WhatsNew'
import { notesSince } from './whatsNew'
import { fitAccentInk } from './windowLook'
import changelog from '../../../CHANGELOG.md?raw'

// A rendering bug in one part shows a message there instead of blanking the window
const Sidebar = guarded(SidebarPane, 'the folder pane')
const MessageList = guarded(MessageListPane, 'the message list')
const Reader = guarded(ReaderPane, 'the reading pane', (p) => p.message?.key)
const SettingsDialog = guarded(SettingsPane, 'Settings')
import { useKeymap } from './keymap'
import { UpdatePill } from './components/Updates'
import { printMessages } from './print'
import { buildReply, messageFromLink, newMessage, type ReplyKind } from './replies'
import { applyFonts } from './fonts'
import { playSound } from './sounds'
import { Splitter } from './components/Splitter'
import { SearchBox, type SearchScope } from './components/SearchBox'
import { SnoozeCap, SurpriseLayer } from './components/SurpriseLayer'
import { binOf, reducedMotion, surprise } from './surprise'
import { surpriseOn } from '@shared/surprises'
import { appMenus, UNIFIED } from './appMenus'

export interface View {
  accountId: string | null
  folderId: string
}

/** Shared mail services: "block everyone at" these would block half the world */
const PAGE = 100

/** "3 messages deleted." for each verb removeAndAdvance is given */
const DONE: Record<string, string> = {
  delete: 'deleted',
  archive: 'archived',
  move: 'moved',
  'move to Junk': 'moved to Junk',
  'move to Inbox': 'moved to Inbox',
  'report phishing': 'reported as phishing and moved to Junk'
}

/** A message in the banner; `action` adds a button (Undo), `ms` how long it shows */
type Notice = { text: string; error: boolean; action?: { label: string; run(): void }; ms?: number; art?: 'snooze' } | null

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [folders, setFolders] = useState<Record<string, Folder[]>>({})
  const [view, setView] = useState<View>(UNIFIED)
  const [messages, setMessages] = useState<MessageSummary[]>([])
  const [primary, setPrimary] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [hasMore, setHasMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [query, setQuery] = useState('')
  /** Show conversation: the list holds every mail in this one's conversation, from all folders */
  const [conversation, setConversation] = useState<{ key: string; subject: string } | null>(null)
  /** History of this message: the dialog's message */
  const [historyFor, setHistoryFor] = useState<MessageSummary | null>(null)
  const [searchScope, setSearchScope] = useState<SearchScope>('all')
  /** The server part of a search: running, or done (with accounts whose servers couldn't be searched) */
  const [serverSearch, setServerSearch] = useState<{ busy: boolean; failed: string[] } | null>(null)
  const [status, setStatus] = useState<Record<string, SyncStatus>>({})
  // Sync errors closed with ✕: hidden until the error changes
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState<'account' | 'settings' | 'move' | null>(null)
  const [categories, setCategories] = useState<Record<string, Category[]>>({})
  const categoryColors = useMemo(() => Object.fromEntries(Object.entries(categories).map(([id, list]) => [id, Object.fromEntries(list.map((c) => [c.name, c.color]))])), [categories])
  /** "What's new" after an update: decided once settings and accounts have loaded, at start only */
  const [whatsNew, setWhatsNew] = useState<{ version: string; text: string }[] | null>(null)
  const whatsNewChecked = useRef(false)
  useEffect(() => {
    if (!settings || whatsNewChecked.current) return
    whatsNewChecked.current = true
    if (settings.seenVersion === __APP_VERSION__) return
    void api.listAccounts().then((list) => {
      // A fresh install has nothing new to tell: remember this version quietly
      if (!list.length && !settings.seenVersion) return void api.saveSettings({ seenVersion: __APP_VERSION__ })
      const notes = notesSince(changelog, settings.seenVersion, __APP_VERSION__)
      if (notes.length) setWhatsNew(notes)
    })
  }, [settings])
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>(undefined)
  /** Look changes made in Settings and not saved yet: shown while it's open */
  const [lookPreview, setLookPreview] = useState<Partial<Settings> | null>(null)
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | undefined>(undefined)
  const [colorPick, setColorPick] = useState<{ title: string; initial?: string; onPick(color: string): void } | null>(null)
  const [prompt, setPrompt] = useState<{ title: string; label: string; initial?: string; ok: string; suggested?: boolean; onSubmit(v: string): Promise<void> } | null>(null)
  // `parked`: set (to the subject) while the draft steps aside so you can read other mail
  const [compose, setCompose] = useState<{ initial: Outgoing; id: number; parked?: string } | null>(null)
  const writing = !!compose && compose.parked === undefined
  const [notice, setNotice] = useState<Notice>(null)
  const [outbox, setOutbox] = useState<OutboxItem[]>([])
  const inOutbox = view.folderId === '*outbox'
  const [imagesRequest, setImagesRequest] = useState(0)
  const [mode, setMode] = useState<'mail' | 'calendar' | 'history'>('mail')
  const [calEditing, setCalEditing] = useState(false)
  const calRef = useRef<CalendarHandle>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const composeRef = useRef<ComposeHandle>(null)
  /** Mail sent from a writing window of its own: shown here as if sent from this window */
  const afterSentRef = useRef<((r: { result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }, later: boolean) => void) | null>(null)
  const anchor = useRef<string | null>(null)
  const shown = useRef(0)
  shown.current = messages.length

  // Whether the app is showing dark colours right now (the setting, or the system's when set to follow it)
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setDark(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [settings?.theme])

  // Layout follows the window width: tiling window managers resize freely
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const layout: 'wide' | 'medium' | 'narrow' =
    settings && settings.layout !== 'auto' ? settings.layout : width >= 1200 ? 'wide' : width >= 760 ? 'medium' : 'narrow'
  const singlePane = layout === 'narrow'
  /** The folder sidebar (or calendar list) slid in over the content, when the layout has no room for it */
  const [drawer, setDrawer] = useState(false)
  /** One pane at a time: showing the open message instead of the list */
  const [readerOpen, setReaderOpen] = useState(false)
  useEffect(() => {
    document.documentElement.dataset.layout = layout
    if (layout === 'wide') setDrawer(false)
    if (!singlePane) setReaderOpen(false)
  }, [layout])

  const say = useCallback((text: string, error = false, art?: 'snooze') => setNotice({ text, error, art }), [])
  const fail = useCallback((e: Error) => say(e.message, true), [say])

  // Info messages fade; errors stay until clicked
  useEffect(() => {
    if (!notice || notice.error) return
    const t = setTimeout(() => setNotice(null), notice.ms ?? (notice.action ? 8000 : 4000))
    return () => clearTimeout(t)
  }, [notice])

  const loadAccounts = useCallback(async () => {
    const accs = await api.listAccounts()
    setAccounts(accs)
    // Outlook categories and their colours, for the list and the Categorise menu (Microsoft 365 only)
    void Promise.all(accs.filter((a) => a.kind === 'microsoft').map(async (a) => [a.id, await api.listCategories(a.id).catch(() => [])] as const)).then((e) => setCategories(Object.fromEntries(e)))
    const entries = await Promise.all(accs.map(async (a) => [a.id, await api.listFolders(a.id)] as const))
    setFolders(Object.fromEntries(entries))
  }, [])

  // Year on the wing (a little surprise): on 31 December, once (main remembers it was shown). Nothing is
  // asked of main on any other day.
  const yearOn = surpriseOn(settings, 'yearReview')
  useEffect(() => {
    if (!yearOn) return
    const check = () => {
      const d = new Date()
      if (d.getMonth() === 11 && d.getDate() === 31) void api.yearReview().then((r) => r && r.sent > 0 && surprise({ kind: 'year', review: r }))
    }
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [yearOn])

  // Inbox zero (a little surprise): the Inbox you're looking at goes from some mail to none, once a day
  const zeroWatch = useRef({ key: '', count: -1 })
  useEffect(() => {
    const key = `${view.accountId}|${view.folderId}|${query}|${conversation?.key ?? ''}`
    const before = zeroWatch.current
    zeroWatch.current = { key, count: messages.length }
    if (before.key !== key || before.count <= 0 || messages.length || query.trim() || conversation) return
    const inbox = view.folderId === '*inbox' || (view.accountId && folders[view.accountId]?.find((f) => f.id === view.folderId)?.role === 'inbox')
    if (!inbox || !surpriseOn(settings, 'inboxZero')) return
    const today = new Date().toDateString()
    if (localStorage.getItem('letterwing.inboxZero') === today) return
    localStorage.setItem('letterwing.inboxZero', today)
    surprise({ kind: 'inboxZero' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages])

  /** Reload the list, keeping as many rows as are showing so the scroll position holds */
  const loadMessages = useCallback(async () => {
    if (view.folderId === '*outbox') return setMessages([])
    if (conversation) {
      setMessages(await api.listConversation(conversation.key))
      return setHasMore(false)
    }
    const limit = Math.max(PAGE, shown.current)
    const list = query.trim() ? await api.search(query, 200, searchIn()) : await api.listMessages(view.accountId, view.folderId, limit)
    setMessages(list)
    if (query.trim()) setHasMore(false)
  }, [view, query, searchScope, conversation])

  /** "This folder" searches the folder being shown; All inboxes and the like have no single folder */
  const searchIn = () => (searchScope === 'folder' && view.accountId && !view.folderId.startsWith('*') ? { accountId: view.accountId, folderId: view.folderId } : null)

  // A pause in typing also asks the servers, for mail that was never downloaded to this computer
  const searchSeq = useRef(0)
  useEffect(() => {
    const seq = ++searchSeq.current
    if (!query.trim()) return setServerSearch(null)
    const t = setTimeout(() => {
      setServerSearch({ busy: true, failed: [] })
      void api
        .searchServer(query, 200, searchIn())
        .then((r) => {
          if (seq !== searchSeq.current) return
          setMessages(r.messages)
          setServerSearch({ busy: false, failed: r.failed })
        })
        .catch(() => seq === searchSeq.current && setServerSearch({ busy: false, failed: ['the servers'] }))
    }, 700)
    return () => clearTimeout(t)
  }, [query, searchScope, view])

  useEffect(() => {
    const load = () => void api.listOutbox().then(setOutbox)
    load()
    return on('outbox:changed', load)
  }, [])

  useEffect(() => {
    api.getSettings().then(setSettings)
    void loadAccounts()
    api.syncStatus().then((list) => setStatus((prev) => ({ ...Object.fromEntries(list.map((s) => [s.accountId, s])), ...prev })))
  }, [loadAccounts])

  // Another folder or a different search ends Show conversation
  const conversationFrom = useRef<{ view: View; query: string } | null>(null)
  useEffect(() => {
    const from = conversationFrom.current
    if (conversation && from && (from.view !== view || from.query !== query)) setConversation(null)
  }, [view, query])

  // New folder or search: start from the top
  useEffect(() => {
    shown.current = 0
    setHasMore(true)
    void loadMessages().catch(fail)
  }, [view, query, searchScope, settings?.conversations, conversation])

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || query.trim() || conversation || !messages.length) return
    setLoadingMore(true)
    try {
      // Pinned mail sits on top out of date order: carry on from the last one that isn't
      const last = [...messages].reverse().find((m) => !m.pinned)
      const cursor = last ? { date: last.date, key: last.key } : undefined
      let more = await api.listMessages(view.accountId, view.folderId, PAGE, cursor)
      if (more.length < PAGE) {
        // The cache has run out: fetch older mail from the server(s), then read again
        const targets =
          view.folderId === '*inbox'
            ? accounts.flatMap((a) => (folders[a.id] ?? []).filter((f) => f.role === 'inbox').map((f) => [a.id, f.id] as const))
            : [[view.accountId!, view.folderId] as const]
        const any = (await Promise.all(targets.map(([a, f]) => api.loadOlder(a, f).catch(() => false)))).some(Boolean)
        if (any) more = await api.listMessages(view.accountId, view.folderId, PAGE, cursor)
        else setHasMore(more.length > 0)
      }
      if (more.length) setMessages((m) => [...m, ...more.filter((x) => !m.some((y) => y.key === x.key))])
      else setHasMore(false)
    } catch (e) {
      fail(e as Error)
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, hasMore, query, conversation, messages, view, accounts, folders, fail])

  // Live updates from the sync engine. Debounced: a big sync fires many events.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const offChanged = on('mail:changed', () => {
      if (t) clearTimeout(t)
      t = setTimeout(() => {
        void loadMessages()
        void loadAccounts()
      }, 250)
    })
    // A move or delete the server refused after all (it's been put back)
    const offError = on('mail:error', (p) => say((p as { text: string }).text, true))
    // Ctrl + / Ctrl − / Ctrl 0 (handled by the main process, in every window)
    const offZoom = on('zoom:changed', (p) => {
      const { zoom } = p as { zoom: number }
      setSettings((s) => (s ? { ...s, zoom } : s))
      say(zoom === 100 ? 'Zoom 100%' : `Zoom ${zoom}% · Ctrl 0 goes back to 100%`)
    })
    const offStatus = on('sync:status', (p) => {
      const s = p as SyncStatus
      setStatus((prev) => ({ ...prev, [s.accountId]: s }))
    })
    // Tray menu "New message"
    const offCompose = on('compose:new', () => {
      setMode('mail')
      setTimeout(() => document.querySelector<HTMLButtonElement>('.new-mail')?.click(), 0)
    })
    // Clicking a reminder
    const offEvent = on('open:event', (p) => {
      setMode('calendar')
      setTimeout(() => calRef.current?.open((p as { key: string }).key), 0)
    })
    const offSent = on('compose:sent', (p) => {
      const { result, later } = p as { result: { result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }; later: boolean }
      afterSentRef.current?.(result, later)
    })
    const offFrom = on('compose:from', (p) => {
      const { kind, key } = p as { kind: ReplyKind; key: string }
      setMode('mail')
      void api.getMessage(key).then((m) => m && replyFromWindow.current(kind, m))
    })
    // Clicking a new-mail notification
    // A milestone of sent mail (main counts them): App's surprise layer shows its note
    const offMilestone = on('surprise:milestone', (p) => surprise({ kind: 'milestone', n: (p as { n: number }).n }))
    const offSound = on('sound:play', (p) => {
      const { sound, volume } = p as { sound: string; volume: number }
      void playSound(sound, volume).catch(() => {})
    })
    const offOpen = on('open:message', (p) => {
      setMode('mail')
      const { key } = p as { key: string }
      setQuery('')
      setView(UNIFIED)
      setPrimary(key)
      setSelected(new Set([key]))
    })
    return () => {
      offChanged()
      offStatus()
      offError()
      offZoom()
      offFrom()
      offSent()
      offSound()
      offMilestone()
      offOpen()
      offEvent()
      offCompose()
      if (t) clearTimeout(t)
    }
  }, [loadMessages, loadAccounts])

  // The whole look is CSS variables; user overrides from Settings go on :root (unsaved ones too, while Settings is open)
  useEffect(() => {
    if (!settings) return
    const look = lookPreview ? { ...settings, ...lookPreview } : settings
    const root = document.documentElement
    root.dataset.density = look.density
    // Narrow windows always show one pane at a time, whatever the reading pane setting
    root.dataset.pane = singlePane ? 'right' : look.readingPane
    // The message editor follows the theme unless emails are set to show as sent
    root.dataset.mailcolors = look.mailColors
    const applied = Object.entries(dark ? look.themeVars : look.themeVarsLight)
    for (const [k, v] of applied) root.style.setProperty(k, v)
    const unink = fitAccentInk(root, dark ? look.themeVars : look.themeVarsLight)
    const unfont = applyFonts(look)
    return () => {
      for (const [k] of applied) root.style.removeProperty(k)
      unink()
      unfont()
    }
  }, [settings, lookPreview, dark, singlePane])

  const accountById = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a])), [accounts])
  const current = useMemo(() => messages.find((m) => m.key === primary) ?? null, [messages, primary])
  const folderOf = (m: MessageSummary | null) => (m ? folders[m.accountId]?.find((f) => f.id === m.folderId) : undefined)
  const showConversation = (m: MessageSummary) => {
    conversationFrom.current = { view, query }
    setConversation({ key: m.key, subject: m.subject })
  }

  /** Mark what's being shown as read: the message, or in conversation view its unread siblings too */
  const markShownRead = useCallback(
    async (m: MessageSummary) => {
      const unread = settings?.conversations ? (await api.getThread(m.key)).filter((t) => t.unread).map((t) => t.key) : m.unread ? [m.key] : []
      if (unread.length) await api.setRead(unread, true)
    },
    [settings?.conversations]
  )

  const select = useCallback(
    (m: MessageSummary, mode: 'single' | 'toggle' | 'range' = 'single') => {
      if (mode === 'toggle') {
        setSelected((s) => {
          const next = new Set(s)
          if (next.has(m.key)) next.delete(m.key)
          else next.add(m.key)
          return next
        })
        anchor.current = m.key
        setPrimary(m.key)
        return
      }
      if (mode === 'range' && anchor.current) {
        const a = messages.findIndex((x) => x.key === anchor.current)
        const b = messages.findIndex((x) => x.key === m.key)
        if (a >= 0 && b >= 0) {
          setSelected(new Set(messages.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.key)))
          setPrimary(m.key)
          return
        }
      }
      anchor.current = m.key
      setSelected(new Set([m.key]))
      setPrimary(m.key)
    },
    [messages]
  )

  /**
   * Marking as read follows Settings → General: by default a message turns read when you move off it
   * (another message, another folder, the calendar, Back), not the moment it opens. Changing its read
   * state by hand while it's open (Ctrl+Q, Ctrl+U, the menu) takes it out of this.
   */
  const openNow = useRef<MessageSummary | null>(null)
  const readTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const showing = mode === 'mail' && current && selected.size <= 1 && (!singlePane || readerOpen) ? current : null
  useEffect(() => {
    const policy = settings?.markRead ?? 'leave'
    const prev = openNow.current
    clearTimeout(readTimer.current)
    // The message left may have been deleted or moved meanwhile; then there's nothing to mark
    if (prev && prev.key !== showing?.key && policy === 'leave') void markShownRead(prev).catch(() => {})
    openNow.current = showing
    if (!showing) return
    if (policy === 'open') {
      void markShownRead(showing).catch(fail)
      openNow.current = null
    } else if (policy === 'delay')
      readTimer.current = setTimeout(() => {
        if (openNow.current?.key !== showing.key) return
        void markShownRead(showing).catch(fail)
        openNow.current = null
      }, Math.max(1, settings?.markReadAfter ?? 5) * 1000)
  }, [showing?.key, settings?.markRead, settings?.markReadAfter])
  useEffect(() => () => clearTimeout(readTimer.current), [])

  /** A read/unread change by hand wins over the automatic marking */
  const handMarked = (keys: string[]) => {
    if (openNow.current && keys.includes(openNow.current.key)) {
      openNow.current = null
      clearTimeout(readTimer.current)
    }
  }

  /** In conversation view an action on a row covers the whole conversation in that folder */
  const expand = useCallback(
    async (keys: string[]): Promise<string[]> => {
      if (!settings?.conversations) return keys
      const rows = messages.filter((m) => keys.includes(m.key))
      const all = await Promise.all(rows.map(async (r) => (await api.getThread(r.key)).filter((t) => t.folderId === r.folderId).map((t) => t.key)))
      return [...new Set([...keys, ...all.flat()])]
    },
    [settings?.conversations, messages]
  )

  const selection = (): string[] => (selected.size ? [...selected] : primary ? [primary] : [])

  /** The last delete, move or archive, while it can still be undone */
  const lastUndo = useRef<{ id: string; until: number } | null>(null)
  const offerUndo = (id: string, count: number, verb: string) => {
    // How long the Undo button shows (Settings → General); the server is told a second later (main's api.ts)
    const UNDO_SHOWN_MS = (settings?.undoSeconds ?? 7) * 1000
    lastUndo.current = { id, until: Date.now() + UNDO_SHOWN_MS }
    setNotice({
      text: `${count === 1 ? 'Message' : `${count} messages`} ${DONE[verb] ?? 'moved'}.`,
      error: false,
      ms: UNDO_SHOWN_MS,
      action: { label: 'Undo', run: undoLast }
    })
  }
  function undoLast(): void {
    const u = lastUndo.current
    lastUndo.current = null
    if (!u || u.until < Date.now()) return
    setNotice(null)
    void api.undoAction(u.id).then((ok) => (ok ? say('Undone.') : say('Too late: it was already done.', true)), fail)
  }

  /** After a delete/archive/move, select the next message */
  /** Returns whether it worked (a failure is shown already) */
  const removeAndAdvance = async (run: (keys: string[]) => Promise<unknown>, verb: string, keys = selection()): Promise<boolean> => {
    if (!keys.length) return false
    const idx = Math.max(...keys.map((k) => messages.findIndex((m) => m.key === k)))
    const next =
      messages.slice(idx + 1).find((m) => !keys.includes(m.key)) ??
      messages
        .slice(0, idx)
        .reverse()
        .find((m) => !keys.includes(m.key))
    setSelected(new Set(next ? [next.key] : []))
    setPrimary(next?.key ?? null)
    try {
      const all = await expand(keys)
      const undo = await run(all)
      if (typeof undo === 'string') offerUndo(undo, all.length, verb)
      return true
    } catch (e) {
      say(`Couldn't ${verb}: ${(e as Error).message}`, true)
      return false
    }
  }

  const archive = () => void removeAndAdvance((k) => api.archiveMessages(k), 'archive')
  /** Delete moves to Trash; in Trash itself it is permanent, so ask first */
  const remove = async (keys = selection()) => {
    if (!keys.length) return
    const inTrash = messages.filter((m) => keys.includes(m.key)).some((m) => folderOf(m)?.role === 'trash')
    if (
      inTrash &&
      !(await api.confirm({
        message: `Permanently delete ${keys.length === 1 ? 'this message' : `${keys.length} messages`}?`,
        detail: "This can't be undone.",
        ok: 'Delete'
      }))
    )
      return
    crumple(keys)
    await removeAndAdvance((k) => api.deleteMessages(k), 'delete', keys)
  }
  /** Crumpled paper (a little surprise): the first deleted row scrunches into a ball and drops into Deleted Items */
  const crumple = (keys: string[]) => {
    if (!surpriseOn(settings, 'crumple') || reducedMotion()) return
    const m = messages.find((x) => x.key === keys[0])
    // (Keys hold characters a CSS selector can't match, so compare them as they are)
    const row = [...document.querySelectorAll<HTMLElement>('.message-list .msg')].find((el) => el.dataset.key === keys[0])
    const r = row?.getBoundingClientRect()
    if (!m || !r?.height) return
    const bin = binOf(m.accountId)
    surprise({ kind: 'crumple', x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width - 16, h: r.height - 8, tx: bin?.x ?? null, ty: bin?.y ?? null })
  }
  const moveTo = (folderId: string) => void removeAndAdvance((k) => api.moveMessages(k, folderId), 'move')

  const openMove = () => {
    const keys = selection()
    const accs = new Set(messages.filter((m) => keys.includes(m.key)).map((m) => m.accountId))
    if (accs.size !== 1) return say(keys.length ? 'Select messages from one account to move them.' : 'Select a message first.', !!keys.length)
    setDialog('move')
  }

  const startCompose = async (out: Outgoing) => {
    if (settings?.composeInWindow) return void api.openComposeWindow(out).catch(fail)
    // Opening another message: save the one being written first
    await composeRef.current?.flush()
    setCompose({ initial: out, id: Date.now() })
  }
  /** ☆ Save by the search box: keep the search in the folder list (searching all mail) */
  const saveSearch = () => {
    const q = query.trim()
    setPrompt({
      title: 'Save this search',
      label: 'Name in the folder list',
      initial: q.length > 40 ? `${q.slice(0, 40)}…` : q,
      suggested: true,
      ok: 'Save',
      onSubmit: async (name) => {
        const list = [...(settings?.savedSearches ?? []), { id: crypto.randomUUID(), name: name.trim() || q, query: q }]
        setSettings(await api.saveSettings({ savedSearches: list }))
        setSearchScope('all')
        setPrompt(null)
        say(`Saved "${name.trim() || q}": it's in the folder list.`)
      }
    })
  }
  /** Right-click on a saved search */
  const savedSearchMenu = async (e: React.MouseEvent, s: SavedSearch) => {
    e.preventDefault()
    const list = settings?.savedSearches ?? []
    const i = list.findIndex((x) => x.id === s.id)
    const pick = await api.showMenu([
      { id: 'run', label: 'Search' },
      { id: 'rename', label: 'Rename…' },
      { id: 'update', label: 'Use the search in the box now', enabled: !!query.trim() && query.trim() !== s.query },
      { type: 'separator' },
      { id: 'up', label: 'Move up', enabled: i > 0 },
      { id: 'down', label: 'Move down', enabled: i < list.length - 1 },
      { type: 'separator' },
      { id: 'delete', label: 'Delete' }
    ])
    const save = async (next: SavedSearch[]) => setSettings(await api.saveSettings({ savedSearches: next }))
    if (pick === 'run') {
      setSearchScope('all')
      setQuery(s.query)
    } else if (pick === 'rename')
      setPrompt({
        title: 'Rename saved search',
        label: 'Name',
        initial: s.name,
        ok: 'Rename',
        onSubmit: async (name) => {
          await save(list.map((x) => (x.id === s.id ? { ...x, name: name.trim() || x.name } : x)))
          setPrompt(null)
        }
      })
    else if (pick === 'update') await save(list.map((x) => (x.id === s.id ? { ...x, query: query.trim() } : x)))
    else if (pick === 'up' || pick === 'down') {
      const next = [...list]
      const j = pick === 'up' ? i - 1 : i + 1
      ;[next[i], next[j]] = [next[j], next[i]]
      await save(next)
    } else if (pick === 'delete') await save(list.filter((x) => x.id !== s.id))
  }

  /** ⧉ in the editor: the mail (saved first) moves to a window of its own */
  const popOutCompose = async () => {
    const c = composeRef.current
    if (!c) return
    await c.flush()
    const out = c.snapshot()
    setCompose(null)
    await api.openComposeWindow(out).catch(fail)
  }

  /** Clicking another message while writing: save the draft and step it aside, so the message shows */
  const parkCompose = () => {
    if (!writing) return
    void composeRef.current?.flush()
    const subject = composeRef.current?.subject().trim() || '(no subject)'
    setCompose((c) => c && { ...c, parked: subject })
  }
  const resumeCompose = () => {
    setCompose((c) => c && { ...c, parked: undefined })
    if (singlePane) setReaderOpen(false)
  }

  const defaultAccount = (): Account | undefined => accountById[view.accountId ?? ''] ?? (current ? accountById[current.accountId] : undefined) ?? accounts[0]

  const reply = async (kind: ReplyKind, m: MessageSummary | null = current) => {
    if (!m) return
    // A message opened from a file has no mailbox: answer from the one you'd write new mail from
    const acc = accountById[m.accountId] ?? (m.key.startsWith('file:') ? defaultAccount() : undefined)
    if (!acc) return
    try {
      await startCompose(buildReply(kind, m, await api.getBody(m.key), acc))
    } catch (e) {
      fail(e as Error)
    }
  }

  /** Reply with a saved template written in above the signature and the quoted original */
  const quickReply = async (m: MessageSummary, templateId: string) => {
    const t = settings?.templates.find((x) => x.id === templateId)
    const acc = accountById[m.accountId]
    if (!t || !acc) return
    try {
      const out = buildReply('reply', m, await api.getBody(m.key), acc)
      await startCompose({ ...out, html: t.html + out.html })
    } catch (e) {
      fail(e as Error)
    }
  }

  const open = async (m: MessageSummary | null = current) => {
    if (!m) return
    if (folderOf(m)?.role === 'drafts') {
      try {
        await startCompose(await api.openDraft(m.key))
      } catch (e) {
        fail(e as Error)
      }
      return
    }
    // Anything else opens in its own window
    void api.popOut(m.key).catch(fail)
  }
  // A message window asks for a reply, forward or resend: writing happens here
  const replyFromWindow = useRef(reply)
  replyFromWindow.current = reply

  const keymap = useMemo(() => (settings ? effectiveKeymap(settings.keymapPreset, settings.keybindings) : null), [settings])
  const sc = (id: ActionId): string | undefined => keymap?.[id]?.[0]
  const SEP: MenuItem = { type: 'separator' }
  const report = (verb: string) => (e: Error) => say(`Couldn't ${verb}: ${e.message}`, true)

  /** A whole new server rule, from the parts given */
  const newRule = (parts: Partial<MailRule>): MailRule => ({
    id: '',
    name: '',
    enabled: true,
    from: [],
    sentTo: [],
    subjectContains: [],
    bodyOrSubjectContains: [],
    hasAttachments: false,
    moveTo: null,
    markRead: false,
    delete: false,
    stop: false,
    other: [],
    readOnly: false,
    hasError: false,
    ...parts
  })
  /** Open Settings → Rules with a new rule filled in, to finish there */
  const draftRule = (accountId: string, rule: Partial<MailRule>) => {
    setRuleDraft({ accountId, rule })
    setSettingsTab('rules')
    setDialog('settings')
  }
  const { accountMenu, folderMenu, messageMenu, moveFolderInto, reorderFolder, setFolderPref, unifiedMenu } = appMenus({ SEP, accountById, anchor, categories, draftRule, expand, fail, folderOf, folders, handMarked, loadAccounts, loadMessages, messages, newRule, open, openMove, remove, removeAndAdvance, reply, report, say, sc, selected, setColorPick, setDialog, setPrimary, setPrompt, setSelected, setSettings, setSettingsTab, setView, settings, view, showConversation, showHistory: setHistoryFor })

  /** A mail link clicked anywhere (Letterwing as the default mail app): a new message, filled in */
  const fromLink = useRef<(link: MailtoRequest) => void>(() => {})
  fromLink.current = (link) => {
    const a = defaultAccount()
    if (!a) return say('Add an account first, then click the link again.', true)
    setMode('mail')
    void startCompose(messageFromLink(a, link))
  }
  const accountsLoaded = accounts.length > 0
  useEffect(() => {
    if (!accountsLoaded) return
    const off = on('compose:mailto', (p) => fromLink.current(p as MailtoRequest))
    // Links that started Letterwing, or came in while it was loading
    void api.takePendingMailto().then((list) => list.forEach((l) => fromLink.current(l)))
    return off
  }, [accountsLoaded])

  // The menu key and Shift+F10 open the menu for the current message, under its row
  const menuKey = useRef<() => void>(() => {})
  menuKey.current = () => {
    if (mode !== 'mail' || dialog || prompt || !current) return
    const row = document.querySelector(`.msg[data-key="${CSS.escape(current.key)}"]`)
    const r = row?.getBoundingClientRect()
    void messageMenu(current, r ? { x: r.left + 48, y: r.bottom } : undefined)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      menuKey.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const move = (to: (i: number) => number) => {
    const i = messages.findIndex((m) => m.key === primary)
    const m = messages[Math.max(0, Math.min(messages.length - 1, to(i)))]
    if (!m) return
    parkCompose()
    select(m)
  }
  const keys = () => selection()
  const respondInvite = (m: MessageSummary, answer: 'accepted' | 'tentative' | 'declined') =>
    void removeAndAdvance(() => api.respondToInvite(m.key, answer), 'send your response').then(() => say('Response sent.'))
  const calendarHandlers: Partial<Record<ActionId, () => void>> = {
    newEvent: () => calRef.current?.newEvent(),
    calendarDay: () => calRef.current?.setView('day'),
    calendarWorkWeek: () => calRef.current?.setView('workweek'),
    calendarWeek: () => calRef.current?.setView('week'),
    calendarMonth: () => calRef.current?.setView('month'),
    prevPeriod: () => calRef.current?.prev(),
    nextPeriod: () => calRef.current?.next(),
    goToToday: () => calRef.current?.today()
  }
  const mailHandlers: Partial<Record<ActionId, () => void>> = {
    nextMessage: () => move((i) => i + 1),
    prevMessage: () => move((i) => (i < 0 ? 0 : i - 1)),
    firstMessage: () => move(() => 0),
    lastMessage: () => move(() => messages.length - 1),
    selectAll: () => setSelected(new Set(messages.map((m) => m.key))),
    openMessage: () => {
      if (singlePane && current) setReaderOpen(true)
      void open()
    },
    goInbox: () => {
      setView(UNIFIED)
      setQuery('')
      setPrimary(null)
      setSelected(new Set())
    },
    markRead: () => {
      handMarked(keys())
      void expand(keys())
        .then((k) => api.setRead(k, true))
        .catch(fail)
    },
    markUnread: () => {
      handMarked(keys())
      void expand(keys())
        .then((k) => api.setRead(k, false))
        .catch(fail)
    },
    toggleRead: () => {
      if (!current) return
      handMarked(keys())
      void expand(keys())
        .then((k) => api.setRead(k, current.unread))
        .catch(fail)
    },
    toggleFlag: () => current && void api.setFlagged(keys(), !current.flagged).catch(fail),
    reply: () => void reply('reply'),
    replyAll: () => void reply('replyAll'),
    forward: () => void reply('forward'),
    delete: () => void remove(),
    archive,
    undo: undoLast,
    moveToFolder: openMove,
    loadImages: () => setImagesRequest((n) => n + 1),
    print: () => {
      if (current) void printMessages([current], { pdf: false, loadRemoteImages: !!settings?.loadRemoteImages }).catch(fail)
    },
    newMessage: () => {
      const a = defaultAccount()
      if (a) void startCompose(newMessage(a))
    },
    search: () => {
      searchRef.current?.focus()
      searchRef.current?.select()
    },
    clearSearch: () => {
      // Escape steps back: close the drawer, then the open message, then clear the search
      if (drawer) return setDrawer(false)
      if (singlePane && readerOpen && !writing) return setReaderOpen(false)
      if (conversation) return setConversation(null)
      setQuery('')
      searchRef.current?.blur()
    },
    syncAll: () => void api.syncNow().catch(fail),
    openFile: () => void openSavedMessages(),
    openSettings: () => setDialog('settings'),
    addAccount: () => setDialog('account'),
    // Only while writing; otherwise the key does whatever it normally does
    ...(writing
      ? {
          send: () => composeRef.current?.send(),
          saveDraft: () => composeRef.current?.saveDraft(),
          closeCompose: () => void composeRef.current?.flush().then(() => setCompose(null))
        }
      : {})
  }
  // Only the current mode's actions (plus the everywhere ones) respond, so J can mean different things in each
  const scopeOf = new Map(ACTIONS.map((a) => [a.id, a.scope]))
  const handlers: Partial<Record<ActionId, () => void>> = Object.fromEntries(
    Object.entries({ ...mailHandlers, ...calendarHandlers, goToMail: () => setMode('mail'), goToCalendar: () => setMode('calendar') }).filter(
      ([id]) => !scopeOf.get(id as ActionId) || scopeOf.get(id as ActionId) === mode
    )
  )
  useKeymap(keymap ?? effectiveKeymap('classic', {}), handlers, !!keymap && dialog === null && !prompt && !colorPick && !calEditing)

  if (!settings) return null
  const syncing = Object.values(status).some((s) => s.state === 'syncing')
  const errors = Object.values(status).filter((s) => s.state === 'error' && accountById[s.accountId] && !dismissed.has(`${s.accountId}:${s.message}`))
  const moveAccount = current ? current.accountId : null

  const composeView = compose && (
    <Compose
      key={compose.id}
      ref={composeRef}
      initial={compose.initial}
      accounts={accounts}
      onClose={() => setCompose(null)}
      onSent={(r, later) => {
        setCompose(null)
        afterSent(r, later)
      }}
      onPopOut={() => void popOutCompose()}
      onStatus={say}
      hidden={!writing}
    />
  )

  afterSentRef.current = afterSent
  /** "Sent", or Undo while it waits in the Outbox: for mail written here or in a window of its own */
  function afterSent({ result, id, sendAt }: { result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }, later: boolean) {
    if (result === 'queued') return say("No connection right now: it's in the Outbox and will send itself when you're back online.")
    if (result === 'sent' || !id || !sendAt) return say('Sent.')
    const when = new Date(sendAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    // Undo takes it back out of the Outbox and opens it again to change
    const undo = {
      label: 'Undo',
      run: () =>
        void api.unsendMessage(id).then((m) => {
          if (m) startCompose(m)
          else say('Too late: it was already sent.', true)
        }, fail)
    }
    if (later) setNotice({ text: `Scheduled for ${when}. It waits in the Outbox until then.`, error: false, action: undo })
    else setNotice({ text: 'Sending…', error: false, action: undo, ms: Math.max(1500, sendAt - Date.now()) })
  }

  /** Saved .eml / .msg files: picked (Ctrl+Shift+O) or dropped on the window; each opens in its own window */
  const openSavedMessages = async (paths?: string[]) => {
    try {
      await api.openMailFiles(paths)
    } catch (e) {
      fail(e as Error)
    }
  }
  const dropFiles = (e: React.DragEvent) => {
    // A message being written takes dropped files as attachments (it handles the drop first)
    if (e.defaultPrevented || !e.dataTransfer.files.length) return
    e.preventDefault()
    const paths = [...e.dataTransfer.files].map((f) => window.bridge.pathForFile(f)).filter((p) => /\.(eml|msg)$/i.test(p))
    if (paths.length) void openSavedMessages(paths)
    else say('Drop saved emails (.eml or .msg) here to open them. To attach a file, drop it on the message you are writing.')
  }

  return (
    <div className="app" onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()} onDrop={dropFiles}>
      <SurpriseLayer />
      <header className="topbar">
        {layout !== 'wide' && mode !== 'history' && (
          <button
            className="icon-btn menu-btn"
            title={mode === 'mail' ? 'Folders' : 'Calendars'}
            aria-label="Show folders"
            onClick={() => setDrawer((d) => !d)}
          >
            <span>
              <MenuIcon />
            </span>
          </button>
        )}
        <div className="brand">Letterwing</div>
        <div className="tabs mode-tabs">
          <button className={mode === 'mail' ? 'active' : ''} onClick={() => setMode('mail')} title="Mail (Ctrl+1)">
            📧 <span className="label">Mail</span>
          </button>
          <button className={mode === 'calendar' ? 'active' : ''} onClick={() => setMode('calendar')} title="Calendar (Ctrl+2)">
            📅 <span className="label">Calendar</span>
          </button>
          <button className={mode === 'history' ? 'active' : ''} onClick={() => setMode('history')} title="Mail history: what happened to your mail, and why">
            🕘 <span className="label">History</span>
          </button>
        </div>
        {mode === 'mail' && (
          <>
            <button
              className="primary new-mail"
              onClick={() => {
                const a = defaultAccount()
                if (a) void startCompose(newMessage(a))
              }}
              disabled={!accounts.length}
            >
              ✎ <span className="label">New mail</span>
            </button>
            <SearchBox
              ref={searchRef}
              query={query}
              onQuery={setQuery}
              scope={searchScope}
              onScope={setSearchScope}
              folderName={view.accountId && !view.folderId.startsWith('*') ? (folders[view.accountId]?.find((f) => f.id === view.folderId)?.name ?? null) : null}
              accounts={accounts}
              onSave={settings.savedSearches.some((s) => s.query.trim() === query.trim()) ? undefined : saveSearch}
              paperPlane={surpriseOn(settings, 'paperPlane')}
            />
          </>
        )}
        <div className="topbar-right">
          {compose?.parked !== undefined && (
            <button className="update-pill quiet draft-pill" title="Go back to the message you were writing" onClick={resumeCompose}>
              ✎ Back to draft: {compose.parked}
            </button>
          )}
          <UpdatePill />
          <button
            className={`icon-btn ${syncing ? 'busy' : ''}`}
            title={`${syncing ? 'Syncing…' : 'Send / receive'}${sc('syncAll') ? ` (${sc('syncAll')})` : ''}`}
            aria-label="Send / receive"
            onClick={() => void api.syncNow().catch(fail)}
          >
            <span>
              <SyncIcon />
            </span>
          </button>
          <button
            className="icon-btn"
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={async () => setSettings(await api.saveSettings({ theme: dark ? 'light' : 'dark' }))}
          >
            <span>{dark ? <SunIcon /> : <MoonIcon />}</span>
          </button>
          <button className="icon-btn" title="Settings" aria-label="Settings" onClick={() => setDialog('settings')}>
            <span>
              <GearIcon />
            </span>
          </button>
        </div>
      </header>

      {(notice || errors.length > 0) && (
        <div className={`banner ${notice && !notice.error ? 'info' : ''}`} role={notice && !notice.error ? 'status' : 'alert'} onClick={() => setNotice(null)}>
          <button
            className="banner-close"
            aria-label="Close"
            title="Close"
            onClick={(e) => {
              e.stopPropagation()
              if (notice) setNotice(null)
              else setDismissed(new Set([...dismissed, ...errors.map((s) => `${s.accountId}:${s.message}`)]))
            }}
          >
            ✕
          </button>
          {notice?.art === 'snooze' && surpriseOn(settings, 'snooze') && <SnoozeCap />}
          {notice?.text ??
            errors
              .map((s) => {
                // Connector messages usually start with the account name already
                const name = accountById[s.accountId]?.name ?? 'Account'
                return s.message?.startsWith(name) ? s.message : `${name}: ${s.message}`
              })
              .join(' · ')}
          {notice?.action && (
            <button
              className="banner-action"
              onClick={(e) => {
                e.stopPropagation()
                setNotice(null)
                notice.action!.run()
              }}
            >
              {notice.action.label}
            </button>
          )}
          {!notice &&
            errors
              .filter((s) => s.needsSignIn && accountById[s.accountId])
              .map((s) => (
                <button
                  key={s.accountId}
                  className="banner-action"
                  onClick={(e) => {
                    e.stopPropagation()
                    say(`Finish signing in to ${accountById[s.accountId].email} in your browser…`)
                    api.signInAgain(s.accountId).then(
                      () => say(`${accountById[s.accountId].name} is signed in again.`),
                      (err: Error) => say(err.message, true)
                    )
                  }}
                >
                  Sign in again{errors.filter((x) => x.needsSignIn).length > 1 ? `: ${accountById[s.accountId].name}` : ''}
                </button>
              ))}
        </div>
      )}

      {mode === 'calendar' && (
        <CalendarView
          ref={calRef}
          settings={settings}
          accounts={accounts}
          onSettings={async (patch) => setSettings(await api.saveSettings(patch))}
          onStatus={say}
          onEditing={setCalEditing}
          layout={layout}
          drawerOpen={drawer}
          onCloseDrawer={() => setDrawer(false)}
        />
      )}
      {mode === 'history' && (
        <main className="history-view" aria-label="Mail history">
          <div className="history-view-inner">
            <h2>Mail history</h2>
            <MailHistory settings={settings} accounts={accounts} onChange={async (patch) => setSettings(await api.saveSettings(patch))} />
          </div>
        </main>
      )}
      <div className="body" hidden={mode !== 'mail'}>
        <Sidebar
          accounts={accounts}
          folders={folders}
          status={status}
          prefs={settings.folderPrefs}
          view={view}
          drawerOpen={drawer}
          outboxCount={outbox.length}
          onView={(v) => {
            setDrawer(false)
            setReaderOpen(false)
            setView(v)
            setQuery('')
            setPrimary(null)
            setSelected(new Set())
          }}
          onAddAccount={() => setDialog('account')}
          onFolderMenu={(e, a, f) => void folderMenu(e, a, f)}
          onAccountMenu={(e, a) => void accountMenu(e, a)}
          onUnifiedMenu={(e) => void unifiedMenu(e)}
          onReorder={(where, moved, target) => void reorderFolder(where, moved, target).catch(fail)}
          onMoveInto={(a, f, parent) => void moveFolderInto(a, f, parent).catch(fail)}
          savedSearches={settings.savedSearches}
          activeQuery={searchScope === 'all' ? query : ''}
          onSavedSearch={(s) => {
            setDrawer(false)
            setSearchScope('all')
            setQuery(s.query)
          }}
          onSavedSearchMenu={(e, s) => void savedSearchMenu(e, s)}
          onFavourite={(a, f, on) => {
            const last = Math.max(0, ...Object.values(settings.folderPrefs).map((p) => p.favourite ?? 0))
            void setFolderPref(a, f, { favourite: on ? last + 1 : undefined })
          }}
          onDropMessages={(dropped, accountId, folderId) => {
            const same = messages.filter((m) => dropped.includes(m.key) && m.accountId === accountId).map((m) => m.key)
            if (same.length < dropped.length) say('Messages can only be moved between folders of the same account.', true)
            if (same.length)
              void expand(same)
                .then(async (k) => {
                  const undo = await api.moveMessages(k, folderId)
                  if (undo) offerUndo(undo, k.length, 'move')
                })
                .catch(fail)
          }}
        />
        <Splitter cssVar="--sidebar-w" axis="x" min={170} max={480} title="Folder pane width" />
        {accounts.length === 0 ? (
          <div className="empty-state">
            <h1>Welcome to Letterwing</h1>
            <p>Add a Microsoft 365, Gmail or any IMAP account to get started.</p>
            <button className="primary" onClick={() => setDialog('account')}>
              Add account
            </button>
          </div>
        ) : inOutbox ? (
          <div className="panes">
            {/* Narrow windows: the editor (after Edit) takes the whole space */}
            {!(singlePane && writing) && (
              <OutboxView
                items={outbox}
                accounts={accountById}
                onStatus={say}
                onEdit={(id) =>
                  void api
                    .editFromOutbox(id)
                    .then((m) => startCompose(m))
                    .catch(fail)
                }
              />
            )}
            {(singlePane || settings.readingPane !== 'off') && composeView}
          </div>
        ) : (
          <div className="panes" data-show={singlePane ? (readerOpen || writing ? 'detail' : 'list') : 'both'}>
            <MessageList
              messages={messages}
              primary={primary}
              selected={selected}
              accounts={accountById}
              categoryColors={categoryColors}
              showAccount={view.accountId === null || !!query}
              banner={
                conversation && (
                  <div className="list-banner conversation-bar">
                    <span>
                      Conversation: <b>{conversation.subject || '(no subject)'}</b> · {messages.length} mail{messages.length === 1 ? '' : 's'}
                    </span>
                    <button className="ghost" title="Back to the folder (Esc)" aria-label="Close the conversation" onClick={() => setConversation(null)}>
                      ✕
                    </button>
                  </div>
                )
              }
              folderOf={conversation ? (m) => folderOf(m)?.name : undefined}
              noResults={!!query.trim() && !conversation && !serverSearch?.busy && surpriseOn(settings, 'noResults')}
              notice={
                !query.trim() || !serverSearch
                  ? null
                  : serverSearch.busy
                    ? 'Searching the server too, for older mail…'
                    : serverSearch.failed.length
                      ? `Couldn't search ${serverSearch.failed.join(', ')} on the server: showing mail on this computer.`
                      : null
              }
              loadingMore={loadingMore}
              onSelect={(m, how) => {
                parkCompose()
                select(m, how)
                if (singlePane && how === 'single') setReaderOpen(true)
              }}
              onOpen={(m) => void open(m)}
              onFlag={(m) => void api.setFlagged([m.key], !m.flagged).catch(fail)}
              onMenu={(e, m) => {
                e.preventDefault()
                void messageMenu(m)
              }}
              onEndReached={() => void loadMore()}
            />
            <Splitter cssVar="--list-w" axis="x" min={260} max={900} title="Message list width" />
            <Splitter cssVar="--list-h" axis="y" min={120} max={1200} title="Message list height" />
            {(singlePane || settings.readingPane !== 'off') && composeView}
            {(singlePane || settings.readingPane !== 'off') && !writing && (
                <Reader
                  onBack={singlePane ? () => setReaderOpen(false) : undefined}
                  message={current}
                  selectedCount={selected.size}
                  accounts={accountById}
                  settings={settings}
                  isDraft={folderOf(current)?.role === 'drafts'}
                  imagesRequest={imagesRequest}
                  actions={{
                    reply: (kind, m) => void reply(kind, m),
                    quickReply: (m, id) => void quickReply(m, id),
                    archive,
                    remove: () => void remove(),
                    move: openMove,
                    toggleFlag: () => current && void api.setFlagged(selection(), !current.flagged).catch(fail),
                    toggleRead: () => {
                      if (!current) return
                      handMarked(selection())
                      void expand(selection())
                        .then((k) => api.setRead(k, current.unread))
                        .catch(fail)
                    },
                    editDraft: (m) => void open(m),
                    showConversation,
                    showHistory: setHistoryFor,
                    status: say,
                    respondInvite,
                    createRule:
                      accountById[current?.accountId ?? '']?.kind === 'microsoft'
                        ? (m) => {
                            const f = folderOf(m)
                            draftRule(m.accountId, { name: `From ${m.from?.name || m.from?.address}`, from: [m.from!.address], moveTo: f && f.role === 'other' ? f.id : null })
                          }
                        : undefined
                  }}
                />
            )}
          </div>
        )}
      </div>

      {/* With the reading pane off, writing happens in a full-size overlay */}
      {settings.readingPane === 'off' && !singlePane && composeView && (
        <div className="compose-overlay" style={writing ? undefined : { display: 'none' }}>
          {composeView}
        </div>
      )}
      {drawer && <div className="drawer-backdrop" onClick={() => setDrawer(false)} />}

      {historyFor && <HistoryDialog message={historyFor} accounts={accountById} onClose={() => setHistoryFor(null)} />}
      {dialog === 'move' && moveAccount && (
        <MoveDialog
          folders={folders[moveAccount] ?? []}
          currentFolderId={current?.folderId ?? ''}
          onPick={(f) => {
            setDialog(null)
            moveTo(f.id)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'account' && (
        <AccountDialog
          onClose={() => setDialog(null)}
          onAdded={() => {
            setDialog(null)
            void loadAccounts()
          }}
        />
      )}
      {prompt && <PromptDialog {...prompt} onClose={() => setPrompt(null)} />}
      {colorPick && (
        <ColorDialog
          title={colorPick.title}
          initial={colorPick.initial}
          onPick={(c) => {
            colorPick.onPick(c)
            setColorPick(null)
          }}
          onClose={() => setColorPick(null)}
        />
      )}
      {whatsNew && (
        <WhatsNew
          notes={whatsNew}
          onLater={() => setWhatsNew(null)}
          onGotIt={() => {
            setWhatsNew(null)
            void api.saveSettings({ seenVersion: __APP_VERSION__ }).then(setSettings)
          }}
        />
      )}
      {dialog === 'settings' && (
        <SettingsDialog
          initialTab={settingsTab}
          ruleDraft={ruleDraft}
          settings={settings}
          accounts={accounts}
          onChange={async (patch) => setSettings(await api.saveSettings(patch))}
          onAccountChange={async (id, patch) => {
            await api.updateAccount(id, patch)
            await loadAccounts()
          }}
          onAccountsChanged={async () => {
            await loadAccounts()
          }}
          onRemoveAccount={async (id) => {
            await api.removeAccount(id)
            if (view.accountId === id) setView(UNIFIED)
            await loadAccounts()
            await loadMessages()
          }}
          onAddAccount={() => {
            setSettingsTab(undefined)
            setDialog('account')
          }}
          onPreview={setLookPreview}
          onClose={() => {
            setLookPreview(null)
            setDialog(null)
            setSettingsTab(undefined)
            setRuleDraft(undefined)
          }}
        />
      )}
    </div>
  )
}
