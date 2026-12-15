import { type ActionId } from '@shared/keys'
import type { MenuItem } from '@shared/api'
import type { Category } from '@shared/types'
import { prefKey, type Account, type Folder, type FolderPref, type FolderRole, type MessageSummary, type MailRule, type Settings } from '@shared/types'
import { api } from './api'
import { type SettingsTab } from './components/SettingsDialog'
import { colourMenu } from './menus'
import { sortFolders } from './components/Sidebar'
import { isBlocked } from '@shared/blocking'
import { printMessages } from './print'
import { type ReplyKind } from './replies'
import { folderKey, parentsOf, setCollapsed } from './folderTree'
import { sendLaterChoices } from './sendLater'
import type { View } from './App'
import { surpriseOn } from '@shared/surprises'
import { binOf, reducedMotion, surprise } from './surprise'

export const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com', 'yandex.com', 'webmail.co.za', 'vodamail.co.za', 'mweb.co.za', 'telkomsa.net'])
export const UNIFIED: View = { accountId: null, folderId: '*inbox' }

/** What the menus need from the app: its state and the actions they call */
export type MenuContext = {
  SEP: MenuItem
  accountById: { [k: string]: Account; }
  anchor: React.RefObject<string | null>
  categories: Record<string, Category[]>
  draftRule: (accountId: string, rule: Partial<MailRule>) => void
  expand: (keys: string[]) => Promise<string[]>
  fail: (e: Error) => void
  folderOf: (m: MessageSummary | null) => Folder | undefined
  folders: Record<string, Folder[]>
  handMarked: (keys: string[]) => void
  loadAccounts: () => Promise<void>
  loadMessages: () => Promise<void>
  messages: MessageSummary[]
  newRule: (parts: Partial<MailRule>) => MailRule
  open: (m?: MessageSummary | null) => Promise<void>
  openMove: () => void
  remove: (keys?: string[]) => Promise<void>
  removeAndAdvance: (run: (keys: string[]) => Promise<unknown>, verb: string, keys?: string[]) => Promise<boolean>
  reply: (kind: ReplyKind, m?: MessageSummary | null) => Promise<void>
  report: (verb: string) => (e: Error) => void
  say: (text: string, error?: boolean, art?: 'snooze') => void
  sc: (id: ActionId) => string | undefined
  selected: Set<string>
  setColorPick: React.Dispatch<React.SetStateAction<{ title: string; initial?: string; onPick(color: string): void; } | null>>
  setDialog: React.Dispatch<React.SetStateAction<"account" | "move" | "settings" | null>>
  setPrimary: React.Dispatch<React.SetStateAction<string | null>>
  setPrompt: React.Dispatch<React.SetStateAction<{ title: string; label: string; initial?: string; ok: string; suggested?: boolean; onSubmit(v: string): Promise<void>; } | null>>
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
  setSettings: React.Dispatch<React.SetStateAction<Settings | null>>
  setSettingsTab: React.Dispatch<React.SetStateAction<SettingsTab | undefined>>
  setView: React.Dispatch<React.SetStateAction<View>>
  settings: Settings | null
  view: View
  /** Every mail in this one's conversation, from all its folders, in the message list */
  showConversation: (m: MessageSummary) => void
  /** What was done to this mail and by what (Mail history) */
  showHistory: (m: MessageSummary) => void
}

/** The right-click menus: messages, folders, accounts and the unified inbox */
export function appMenus(ctx: MenuContext) {
  const { SEP, accountById, anchor, categories, draftRule, expand, fail, folderOf, folders, handMarked, loadAccounts, loadMessages, messages, newRule, open, openMove, remove, removeAndAdvance, reply, report, say, sc, selected, setColorPick, setDialog, setPrimary, setPrompt, setSelected, setSettings, setSettingsTab, setView, settings, view, showConversation, showHistory } = ctx
  /** "RE: FW: Weekly report" → "Weekly report" */
  const plainSubject = (s: string) => s.replace(/^\s*((re|fw|fwd|aw|wg|antw|sv|vs)\s*(\[\d+\])?\s*:\s*)+/i, '').trim()
  const short = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

  /** Right-click on a message: acts on the selection if the message is part of it, otherwise on that message alone */
  const messageMenu = async (m: MessageSummary, at?: { x: number; y: number }) => {
    const keys = selected.has(m.key) ? [...selected] : [m.key]
    if (!selected.has(m.key)) {
      // Select it without marking it read, as a click would
      anchor.current = m.key
      setSelected(new Set([m.key]))
      setPrimary(m.key)
    }
    const rows = messages.filter((x) => keys.includes(x.key))
    if (!rows.length) return
    const single = rows.length === 1 ? rows[0] : null
    const accountId = new Set(rows.map((r) => r.accountId)).size === 1 ? rows[0].accountId : null
    const accFolders = accountId ? (folders[accountId] ?? []) : []
    const roleOf = (r: MessageSummary): FolderRole | undefined => folderOf(r)?.role
    const everyAccountHas = (role: FolderRole) => rows.every((r) => folders[r.accountId]?.some((f) => f.role === role))
    const isUnread = (r: MessageSummary) => (r.threadUnread !== undefined ? r.threadUnread > 0 : r.unread)
    const allFlagged = rows.every((r) => r.flagged)
    const inJunk = rows.every((r) => roleOf(r) === 'junk')
    // Blocking applies when every selected message is from the same sender
    const senders = new Set(rows.map((r) => r.from?.address.toLowerCase() ?? ''))
    const sender = senders.size === 1 && [...senders][0] ? [...senders][0] : null
    const senderDomain = sender?.split('@')[1] ?? null
    const blockList = settings?.blockedSenders ?? []
    const senderBlocked = sender ? blockList.find((b) => isBlocked(sender, [b])) : undefined
    // Rules live on the server: Microsoft 365 mailboxes, one account at a time
    const ruleSenders = [...senders].filter(Boolean)
    const subject = single ? plainSubject(single.subject) : ''
    const sentTo = single?.to?.[0]?.address
    const rulesHere = !!accountId && accountById[accountId]?.kind === 'microsoft'
    const ruleMenu: MenuItem = !accountId
      ? { label: 'Rules (select messages from one account)', enabled: false }
      : !rulesHere
        ? { label: 'Rules (Microsoft 365 mailboxes only)', enabled: false }
        : {
            label: 'Rules',
            submenu: [
              ...(ruleSenders.length
                ? [
                    {
                      label: sender ? `Always move mail from ${sender} to` : `Always move mail from these ${ruleSenders.length} senders to`,
                      submenu: sortFolders(accFolders)
                        .filter(({ folder }) => !['drafts', 'sent'].includes(folder.role))
                        .map(({ folder, depth }) => ({ id: `ruleMove:${folder.id}`, label: `${'    '.repeat(depth)}${folder.name}` }))
                    },
                    { id: 'ruleRead', label: sender ? `Always mark mail from ${sender} as read` : `Always mark mail from these senders as read` },
                    { id: 'ruleDelete', label: sender ? `Always delete mail from ${sender}` : `Always delete mail from these senders` },
                    SEP
                  ]
                : []),
              { id: 'rule:from', label: sender ? `New rule for mail from ${sender}…` : `New rule for mail from these ${ruleSenders.length} senders…`, enabled: ruleSenders.length > 0 },
              ...(senderDomain && !FREE_MAIL.has(senderDomain) ? [{ id: 'rule:domain', label: `New rule for mail from anyone at @${senderDomain}…` }] : []),
              ...(subject ? [{ id: 'rule:subject', label: `New rule for subject “${short(subject)}”…` }] : []),
              ...(sentTo ? [{ id: 'rule:to', label: `New rule for mail sent to ${sentTo}…` }] : []),
              SEP,
              { id: 'rule:blank', label: 'New rule…' },
              { id: 'rule:manage', label: 'Manage rules…' }
            ]
          }
    const inTrash = rows.some((r) => roleOf(r) === 'trash')
    const sameFolder = rows.every((r) => r.folderId === rows[0].folderId) ? rows[0].folderId : null

    const remindChoices = [...sendLaterChoices(new Date(), { morning: settings?.remindMorning ?? 8, afternoon: settings?.remindAfternoon ?? 17 }), { id: 'week', label: 'In a week', at: Date.now() + 7 * 86_400_000 }]
    // A short top level: the everyday actions, the rest grouped in submenus (the ids stay the same)
    const organise: MenuItem[] = [
      rows.every((r) => r.pinned) ? { id: 'unpin', label: 'Unpin' } : { id: 'pin', label: 'Pin to the top' },
      rows.every((r) => r.muted) ? { id: 'unmute', label: 'Unmute conversation' } : { id: 'mute', label: 'Mute conversation' },
      // The same quick times as Send later
      { label: 'Follow up', submenu: [...remindChoices.map((c) => ({ id: `follow:${c.at}`, label: `Remind me ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}` })), SEP, { id: 'follow:clear', label: 'Clear follow-up (and flag)' }] },
      ...(!rows.some((r) => roleOf(r) === 'drafts' || roleOf(r) === 'sent')
        ? [{ label: 'Snooze', submenu: remindChoices.map((c) => ({ id: `snooze:${c.at}`, label: c.label })) }]
        : []),
      ...(accountId && accountById[accountId]?.kind === 'microsoft'
        ? [
            {
              label: 'Categorise',
              submenu: [
                ...(categories[accountId] ?? []).map((c) => ({ id: `cat:${c.name}`, label: c.name, checked: rows.every((r) => r.categories?.includes(c.name)) })),
                ...((categories[accountId] ?? []).length ? [] : [{ label: 'No categories yet (make them in Outlook)', enabled: false }]),
                SEP,
                { id: 'cat:*clear', label: 'Clear categories', enabled: rows.some((r) => r.categories?.length) }
              ]
            }
          ]
        : [])
    ]
    const junkMenu: MenuItem[] = [
      inJunk
        ? { id: 'notJunk', label: 'Not junk (move to Inbox)', enabled: rows.every((r) => folders[r.accountId]?.some((f) => f.role === 'inbox')) }
        : { id: 'junk', label: 'Move to Junk', enabled: everyAccountHas('junk') },
      ...(!inJunk ? [{ id: 'phish', label: 'Report phishing', enabled: everyAccountHas('junk') }] : []),
      ...(sender
        ? senderBlocked
          ? [SEP, { id: 'unblock', label: `Unblock ${senderBlocked}` }]
          : [
              SEP,
              { id: 'block', label: `Block ${sender}` },
              // Blocking all of gmail.com etc. would be a mistake waiting to happen
              ...(senderDomain && !FREE_MAIL.has(senderDomain) ? [{ id: 'blockDomain', label: `Block everyone at @${senderDomain}` }] : [])
            ]
        : [])
    ]
    const more: MenuItem[] = [
      ...(single && roleOf(single) !== 'drafts' ? [{ id: 'resend', label: 'Resend…' }, SEP] : []),
      ...(single
        ? [
            { id: 'print', label: 'Print…', shortcut: sc('print') },
            { id: 'printPdf', label: 'Save as PDF…' }
          ]
        : []),
      { id: 'saveEml', label: single ? 'Save as EML…' : `Save ${keys.length} as EML…` },
      { id: 'saveMsg', label: single ? 'Save as MSG (Outlook)…' : `Save ${keys.length} as MSG (Outlook)…` },
      ...(single
        ? [
            SEP,
            { id: 'copyFrom', label: 'Copy sender address', enabled: !!single.from?.address },
            { id: 'copySubject', label: 'Copy subject' },
            SEP,
            { id: 'history', label: 'History of this message…' }
          ]
        : []),
      SEP,
      { id: 'selectAll', label: 'Select all', shortcut: sc('selectAll') }
    ]
    const anyUnread = rows.some(isUnread)
    const items: MenuItem[] = [
      ...(single && roleOf(single) === 'drafts'
        ? [{ id: 'edit', label: 'Edit draft', shortcut: sc('openMessage') }]
        : single
          ? [
              { id: 'reply', label: 'Reply', shortcut: sc('reply') },
              { id: 'replyAll', label: 'Reply all', shortcut: sc('replyAll') },
              { id: 'forward', label: 'Forward', shortcut: sc('forward') }
            ]
          : []),
      ...(single ? [{ id: 'conversation', label: 'Show conversation' }] : []),
      ...(single && roleOf(single) !== 'drafts' ? [{ id: 'window', label: 'Open in new window' }] : []),
      SEP,
      // Whichever applies: read if anything is unread, otherwise unread
      anyUnread ? { id: 'read', label: 'Mark as read', shortcut: sc('markRead') } : { id: 'unread', label: 'Mark as unread', shortcut: sc('markUnread') },
      { id: allFlagged ? 'unflag' : 'flag', label: allFlagged ? 'Clear flag' : 'Flag', shortcut: sc('toggleFlag') },
      SEP,
      accountId
        ? {
            label: 'Move to',
            submenu: [
              ...sortFolders(accFolders)
                .filter(({ folder }) => folder.id !== sameFolder)
                .map(({ folder, depth }) => ({ id: `move:${folder.id}`, label: `${'    '.repeat(depth)}${folder.name}` })),
              SEP,
              { id: 'moveOther', label: 'Choose folder…', shortcut: sc('moveToFolder') }
            ]
          }
        : { label: 'Move to (select messages from one account)', enabled: false },
      { id: 'archive', label: 'Archive', enabled: everyAccountHas('archive') && rows.every((r) => roleOf(r) !== 'archive'), shortcut: sc('archive') },
      { id: 'delete', label: inTrash ? 'Delete permanently…' : 'Delete', shortcut: sc('delete') },
      SEP,
      { label: 'Organise', submenu: organise },
      { label: 'Junk and blocking', submenu: junkMenu },
      ruleMenu,
      { label: 'More', submenu: more }
    ]
    const pick = await api.showMenu(items, at)
    if (!pick) return
    const all = () => expand(keys)
    if (pick === 'conversation') return showConversation(single!)
    if (pick === 'history') return showHistory(single!)
    if (pick === 'pin' || pick === 'unpin')
      return void api
        .setPinned(keys, pick === 'pin')
        .then(() => say(pick === 'pin' ? 'Pinned to the top of the folder.' : 'Unpinned.'))
        .catch(fail)
    if (pick === 'mute' || pick === 'unmute')
      return void api
        .setMuted(keys, pick === 'mute')
        .then(() => say(pick === 'mute' ? 'Muted: new mail in this conversation arrives read, with no notification.' : 'Unmuted.'))
        .catch(fail)
    if (pick.startsWith('move:')) return void removeAndAdvance((k) => api.moveMessages(k, pick.slice(5)), 'move', keys)
    if (pick.startsWith('snooze:')) {
      const until = Number(pick.slice(7))
      const when = new Date(until).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      return void removeAndAdvance((k) => api.snooze(k, until), 'snooze', keys).then((ok) => ok && say(`Snoozed until ${when}. It's in the Snoozed folder until then.`, false, 'snooze'))
    }
    if (pick.startsWith('follow:')) {
      const due = pick === 'follow:clear' ? null : Number(pick.slice(7))
      const when = due && new Date(due).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      return void expand(keys)
        .then((k) => api.followUp(k, due))
        .then(() => say(due ? `Flagged: Letterwing reminds you ${when}.` : 'Follow-up cleared.'))
        .catch(fail)
    }
    if (pick.startsWith('cat:')) {
      const name = pick.slice(4)
      const names = name === '*clear' ? [...new Set(rows.flatMap((r) => r.categories ?? []))] : [name]
      const on = name !== '*clear' && !rows.every((r) => r.categories?.includes(name))
      return void expand(keys)
        .then(async (k) => {
          for (const n of names) await api.setCategory(k, n, on)
        })
        .then(() => loadMessages())
        .catch(fail)
    }
    if (pick.startsWith('rule') && accountId) {
      const who = sender ?? `${ruleSenders.length} senders`
      const fromName = sender ? single?.from?.name || sender : who
      // Quick rules: made straight away, and the selected mail gets the same treatment
      const quick = async (rule: MailRule, done: string, apply: (k: string[]) => Promise<unknown>) => {
        try {
          await api.saveRule(accountId, rule)
        } catch (e) {
          say(`Couldn't create the rule: ${(e as Error).message}`, true)
          return draftRule(accountId, rule)
        }
        await expand(keys)
          .then(apply)
          .then(() => say(done))
          .catch((e: Error) => say(`Rule created, but the selected messages couldn't be updated: ${e.message}`, true))
      }
      if (pick.startsWith('ruleMove:')) {
        const folderId = pick.slice(9)
        const name = accFolders.find((f) => f.id === folderId)?.name ?? 'the folder'
        return void quick(
          newRule({ name: `${fromName} → ${name}`, from: ruleSenders, moveTo: folderId, stop: true }),
          `Rule created: mail from ${who} now goes to ${name}. The selected messages were moved there too.`,
          (k) => (rows.every((r) => r.folderId === folderId) ? Promise.resolve() : api.moveMessages(k, folderId))
        )
      }
      if (pick === 'ruleRead')
        return void quick(newRule({ name: `Mark read: ${fromName}`, from: ruleSenders, markRead: true }), `Rule created: mail from ${who} is now marked as read. The selected messages were marked too.`, (k) => api.setRead(k, true))
      if (pick === 'ruleDelete')
        return void quick(newRule({ name: `Delete: ${fromName}`, from: ruleSenders, delete: true, stop: true }), `Rule created: mail from ${who} now goes to Deleted Items. The selected messages were deleted too.`, async () => remove(keys))
      const f = single ? folderOf(single) : undefined
      const here = f && f.role === 'other' ? f.id : null
      switch (pick) {
        case 'rule:from':
          return draftRule(accountId, { name: `From ${fromName}`, from: ruleSenders, moveTo: here })
        case 'rule:domain':
          return draftRule(accountId, { name: `From @${senderDomain}`, from: [`@${senderDomain}`], moveTo: here })
        case 'rule:subject':
          return draftRule(accountId, { name: `Subject: ${short(subject, 30)}`, subjectContains: [subject], moveTo: here })
        case 'rule:to':
          return draftRule(accountId, { name: `Sent to ${sentTo}`, sentTo: [sentTo!], moveTo: here })
        case 'rule:blank':
          return draftRule(accountId, {})
        case 'rule:manage':
          setSettingsTab('rules')
          return setDialog('settings')
      }
    }
    switch (pick) {
      case 'edit':
        return void open(single)
      case 'reply':
      case 'replyAll':
      case 'forward':
      case 'resend':
        return void reply(pick, single)
      case 'window':
        return single && void api.popOut(single.key).catch(fail)
      case 'read':
      case 'unread':
        handMarked(keys)
        return void all()
          .then((k) => api.setRead(k, pick === 'read'))
          .catch(report(`mark as ${pick}`))
      case 'flag':
      case 'unflag':
        return void api.setFlagged(keys, pick === 'flag').catch(report('change the flag'))
      case 'moveOther':
        return openMove()
      case 'archive':
        return void removeAndAdvance((k) => api.archiveMessages(k), 'archive', keys)
      case 'junk':
        return void removeAndAdvance((k) => api.junkMessages(k), 'move to Junk', keys)
      case 'notJunk':
        // Not junk also lifts a block on that sender, or their next message would go straight back
        if (senderBlocked) void api.unblockSender(senderBlocked).then(async () => setSettings(await api.getSettings()))
        return void removeAndAdvance((k) => api.notJunkMessages(k), 'move to Inbox', keys)
      case 'phish':
        return void removeAndAdvance((k) => api.reportPhishing(k), 'report phishing', keys)
      case 'block':
      case 'blockDomain': {
        const entry = pick === 'block' ? sender! : `@${senderDomain}`
        return void api
          .blockSender(entry, pick === 'block' ? single?.key : undefined)
          .then(async (n) => {
            setSettings(await api.getSettings())
            say(`Blocked ${entry}${n ? `; ${n} message${n === 1 ? '' : 's'} moved to Junk` : ''}. Their mail now goes to Junk (undo in Settings → General).`)
          })
          .catch(report('block the sender'))
      }
      case 'unblock':
        return void api
          .unblockSender(senderBlocked!)
          .then(async () => {
            setSettings(await api.getSettings())
            say(`Unblocked ${senderBlocked}.`)
          })
          .catch(report('unblock'))
      case 'delete':
        return void remove(keys)
      case 'print':
      case 'printPdf':
        return void printMessages([single!], { pdf: pick === 'printPdf', loadRemoteImages: !!settings?.loadRemoteImages }).catch(report('print'))
      case 'saveEml':
      case 'saveMsg': {
        const format = pick === 'saveEml' ? 'eml' : 'msg'
        if (keys.length > 1) say(`Saving ${keys.length} messages…`)
        return void api
          .saveMessages(keys, format)
          .then((n) => n > 1 && say(`Saved ${n} messages as ${format.toUpperCase()}.`))
          .catch(report('save the message'))
      }
      case 'copyFrom':
        return void api.copyText(single!.from!.address)
      case 'copySubject':
        return void api.copyText(single!.subject)
      case 'selectAll':
        return setSelected(new Set(messages.map((x) => x.key)))
    }
  }

  const leaveIfShowing = (accountId: string, folderId?: string) => {
    if (view.accountId === accountId && (!folderId || view.folderId === folderId)) {
      setView(UNIFIED)
      setPrimary(null)
      setSelected(new Set())
    }
  }

  const markFolderRead = (accountId: string | null, folderId: string, name: string) =>
    void api
      .markFolderRead(accountId, folderId)
      .then(() => say(`${name}: all marked as read.`))
      .catch(report('mark everything as read'))

  const newFolderPrompt = (a: Account, parent: Folder | null) =>
    setPrompt({
      title: parent ? `New folder in ${parent.name}` : `New folder in ${a.email}`,
      label: 'Folder name',
      ok: 'Create',
      onSubmit: async (name) => {
        await api.createFolder(a.id, parent?.id ?? null, name)
        setPrompt(null)
        say(`Created ${name}.`)
      }
    })

  /** Change (or with null, clear) a folder's favourite/colour preference */
  const setFolderPref = async (a: Account, f: Folder, patch: Partial<FolderPref>) => {
    const all = { ...(await api.getSettings()).folderPrefs }
    const k = prefKey(a.id, f.id)
    const next: FolderPref = { ...all[k], ...patch }
    for (const key of Object.keys(next) as (keyof FolderPref)[]) if (next[key] === undefined) delete next[key]
    if (Object.keys(next).length) all[k] = next
    else delete all[k]
    setSettings(await api.saveSettings({ folderPrefs: all }))
  }

  /** Swap a favourite with its neighbour */
  const moveFavourite = async (a: Account, f: Folder, by: -1 | 1) => {
    const all = { ...(await api.getSettings()).folderPrefs }
    const favs = Object.entries(all)
      .filter(([, v]) => v.favourite !== undefined)
      .sort((x, y) => x[1].favourite! - y[1].favourite!)
    const i = favs.findIndex(([k]) => k === prefKey(a.id, f.id))
    const j = i + by
    if (i < 0 || j < 0 || j >= favs.length) return
    ;[favs[i], favs[j]] = [favs[j], favs[i]]
    // Renumber so the order is stable whatever the old numbers were
    favs.forEach(([k, v], n) => (all[k] = { ...v, favourite: n + 1 }))
    setSettings(await api.saveSettings({ folderPrefs: all }))
  }

  /** A folder dragged onto another: it takes that one's place, among Favourites or among its sibling folders */
  const reorderFolder = async (where: 'fav' | 'tree', moved: { account: Account; folder: Folder }, target: { account: Account; folder: Folder }) => {
    const a = moved.account
    const all = { ...(await api.getSettings()).folderPrefs }
    const keys =
      where === 'fav'
        ? Object.entries(all)
            .filter(([, v]) => v.favourite !== undefined)
            .sort((x, y) => x[1].favourite! - y[1].favourite!)
            .map(([k]) => k)
        : (() => {
            const list = sortFolders(folders[a.id] ?? [], (f) => all[prefKey(a.id, f.id)]?.order)
            const parent = list.find((x) => x.folder.id === moved.folder.id)?.parent
            return list.filter((x) => x.parent === parent).map((x) => prefKey(a.id, x.folder.id))
          })()
    const from = keys.indexOf(prefKey(a.id, moved.folder.id))
    const to = keys.indexOf(prefKey(target.account.id, target.folder.id))
    if (from < 0 || to < 0) return
    keys.splice(to, 0, ...keys.splice(from, 1))
    keys.forEach((k, n) => (all[k] = where === 'fav' ? { ...all[k], favourite: n + 1 } : { ...all[k], order: n }))
    setSettings(await api.saveSettings({ folderPrefs: all }))
  }

  /** A folder dragged into another folder, or onto the mailbox heading (the top level) */
  const moveFolderInto = async (a: Account, f: Folder, parent: Folder | null) => {
    // On IMAP servers a moved folder gets a new ID, so step out of it first
    leaveIfShowing(a.id, f.id)
    await api.moveFolder(a.id, f.id, parent?.id ?? null)
    say(parent ? `${f.name} moved into ${parent.name}.` : `${f.name} moved to the top of ${a.email}.`)
  }

  const folderMenu = async (e: React.MouseEvent, a: Account, f: Folder) => {
    e.preventDefault()
    const special = f.role !== 'other'
    const emptyable = f.role === 'trash' || f.role === 'junk'
    const pref = settings?.folderPrefs[prefKey(a.id, f.id)]
    const favs = Object.values(settings?.folderPrefs ?? {})
      .map((p) => p.favourite)
      .filter((n): n is number => n !== undefined)
      .sort((x, y) => x - y)
    const isFav = pref?.favourite !== undefined
    // This folder and every folder under it that has subfolders
    const all = folders[a.id] ?? []
    const parents = parentsOf(all)
    const under = (id: string): string[] => all.filter((x) => x.parentId === id).flatMap((x) => [x.id, ...under(x.id)])
    const subKeys = parents.has(f.id) ? [f.id, ...under(f.id)].filter((id) => parents.has(id)).map((id) => folderKey(prefKey(a.id, id))) : []
    const allParentKeys = [...parents].map((id) => folderKey(prefKey(a.id, id)))
    const pick = await api.showMenu([
      ...(isFav
        ? [
            { id: 'unfav', label: '★ Remove from favourites' },
            { id: 'favUp', label: 'Move up in favourites', enabled: pref!.favourite! > favs[0] },
            { id: 'favDown', label: 'Move down in favourites', enabled: pref!.favourite! < favs[favs.length - 1] }
          ]
        : [{ id: 'fav', label: '☆ Add to favourites' }]),
      { label: 'Colour', submenu: colourMenu(pref?.color) },
      SEP,
      { id: 'read', label: 'Mark all as read' },
      { id: 'sync', label: 'Sync now', shortcut: sc('syncAll') },
      SEP,
      ...(emptyable ? [{ id: 'empty', label: `Empty ${f.name}…`, enabled: f.total > 0 || messages.some((m) => m.folderId === f.id) }, SEP] : []),
      ...(subKeys.length
        ? [
            { id: 'collapse', label: 'Collapse subfolders' },
            { id: 'expand', label: 'Expand all subfolders' }
          ]
        : []),
      // Every folder in this mailbox, from wherever you right-click
      { id: 'collapseAll', label: 'Minimise all folders', enabled: allParentKeys.length > 0 },
      { id: 'expandAll', label: 'Expand all folders', enabled: allParentKeys.length > 0 },
      SEP,
      ...(a.kind === 'microsoft' && f.role !== 'drafts' && f.role !== 'sent' ? [{ id: 'ruleHere', label: `New rule to move mail into ${f.name}…` }, SEP] : []),
      { id: 'new', label: 'New subfolder…' },
      { id: 'rename', label: 'Rename…', enabled: !special },
      ...(f.role === 'inbox' ? [] : [{ id: 'hide', label: pref?.hidden ? 'Unhide folder' : 'Hide folder' }]),
      { id: 'delete', label: 'Delete folder…', enabled: !special }
    ])
    if (pick === 'ruleHere') return draftRule(a.id, { name: `Into ${f.name}`, moveTo: f.id })
    if (pick === 'collapse') return setCollapsed(subKeys.slice(0, 1), true)
    if (pick === 'collapseAll' || pick === 'expandAll') return setCollapsed(allParentKeys, pick === 'collapseAll')
    if (pick === 'expand') return setCollapsed(subKeys, false)
    if (pick?.startsWith('color:')) {
      const c = pick.slice(6)
      if (c === 'none') return void setFolderPref(a, f, { color: undefined })
      if (c === 'custom') return setColorPick({ title: `Colour for ${f.name}`, initial: pref?.color, onPick: (color) => void setFolderPref(a, f, { color }) })
      return void setFolderPref(a, f, { color: c })
    }
    switch (pick) {
      case 'fav':
        return void setFolderPref(a, f, { favourite: (favs[favs.length - 1] ?? 0) + 1 })
      case 'unfav':
        return void setFolderPref(a, f, { favourite: undefined })
      case 'favUp':
      case 'favDown':
        return void moveFavourite(a, f, pick === 'favUp' ? -1 : 1)
      case 'hide':
        if (!pref?.hidden) say(`${f.name} is hidden. It's still synced; "hidden folders" under ${a.email} shows it again.`)
        return void setFolderPref(a, f, { hidden: pref?.hidden ? undefined : true })
      case 'read':
        return markFolderRead(a.id, f.id, f.name)
      case 'sync':
        return void api.syncNow(a.id).catch(report('sync'))
      case 'empty':
        if (
          !(await api.confirm({ message: `Permanently delete everything in ${f.name}?`, detail: `${a.email}\nThis can't be undone.`, ok: `Empty ${f.name}` }))
        )
          return
        return void api
          .emptyFolder(a.id, f.id)
          .then(() => {
            say(`${f.name} emptied.`)
            // Bin lid (a little surprise): it flaps shut on the folder
            const bin = f.role === 'trash' && surpriseOn(settings, 'bin') && !reducedMotion() && binOf(a.id)
            if (bin) surprise({ kind: 'bin', ...bin })
          })
          .catch(report(`empty ${f.name}`))
      case 'new':
        return newFolderPrompt(a, f)
      case 'rename':
        return setPrompt({
          title: `Rename ${f.name}`,
          label: 'New name',
          initial: f.name,
          ok: 'Rename',
          onSubmit: async (name) => {
            // On IMAP servers a renamed folder gets a new ID, so step out of it first
            leaveIfShowing(a.id, f.id)
            await api.renameFolder(a.id, f.id, name)
            setPrompt(null)
          }
        })
      case 'delete': {
        const detail =
          a.kind === 'microsoft'
            ? 'The folder and everything in it go to Deleted Items.'
            : "The folder, its subfolders and every message in them are deleted from the server. This can't be undone."
        if (!(await api.confirm({ message: `Delete the folder ${f.name}?`, detail, ok: 'Delete folder' }))) return
        leaveIfShowing(a.id, f.id)
        return void api
          .deleteFolder(a.id, f.id)
          .then(() => say(`Deleted ${f.name}.`))
          .catch(report(`delete ${f.name}`))
      }
    }
  }

  const accountMenu = async (e: React.MouseEvent, a: Account) => {
    e.preventDefault()
    const inbox = folders[a.id]?.find((f) => f.role === 'inbox')
    const parentKeys = [...parentsOf(folders[a.id] ?? [])].map((id) => folderKey(prefKey(a.id, id)))
    const pick = await api.showMenu([
      { id: 'sync', label: 'Sync now' },
      { id: 'read', label: 'Mark inbox as read', enabled: !!inbox },
      { id: 'new', label: 'New folder…' },
      SEP,
      { id: 'collapseAll', label: 'Collapse all folders', enabled: parentKeys.length > 0 },
      { id: 'expandAll', label: 'Expand all folders', enabled: parentKeys.length > 0 },
      { id: 'resetOrder', label: 'Put folders back in the usual order', enabled: (folders[a.id] ?? []).some((f) => settings?.folderPrefs[prefKey(a.id, f.id)]?.order !== undefined) },
      SEP,
      { id: 'settings', label: 'Account settings…' },
      { id: 'copy', label: 'Copy address' },
      SEP,
      { id: 'remove', label: 'Remove account…' }
    ])
    switch (pick) {
      case 'sync':
        return void api.syncNow(a.id).catch(report('sync'))
      case 'read':
        return markFolderRead(a.id, inbox!.id, `${a.email} inbox`)
      case 'new':
        return newFolderPrompt(a, null)
      case 'collapseAll':
      case 'expandAll':
        return setCollapsed(parentKeys, pick === 'collapseAll')
      case 'resetOrder': {
        const all = { ...(await api.getSettings()).folderPrefs }
        for (const f of folders[a.id] ?? []) {
          const k = prefKey(a.id, f.id)
          if (all[k]?.order === undefined) continue
          const { order: _, ...rest } = all[k]
          if (Object.keys(rest).length) all[k] = rest
          else delete all[k]
        }
        return void setSettings(await api.saveSettings({ folderPrefs: all }))
      }
      case 'settings':
        setSettingsTab('accounts')
        return setDialog('settings')
      case 'copy':
        return void api.copyText(a.email)
      case 'remove':
        if (
          !(await api.confirm({
            message: `Remove ${a.email} from Letterwing?`,
            detail: 'Your mail stays on the server. The copy on this computer and the saved sign-in are deleted.',
            ok: 'Remove account'
          }))
        )
          return
        leaveIfShowing(a.id)
        try {
          await api.removeAccount(a.id)
          await loadAccounts()
          await loadMessages()
        } catch (err) {
          report('remove the account')(err as Error)
        }
    }
  }

  const unifiedMenu = async (e: React.MouseEvent) => {
    e.preventDefault()
    const pick = await api.showMenu([
      { id: 'read', label: 'Mark all inboxes as read' },
      { id: 'sync', label: 'Sync all accounts', shortcut: sc('syncAll') },
      { type: 'separator' },
      { id: 'openFile', label: 'Open a saved message…', shortcut: sc('openFile') }
    ])
    if (pick === 'read') markFolderRead(null, '*inbox', 'All inboxes')
    else if (pick === 'sync') void api.syncNow().catch(report('sync'))
    else if (pick === 'openFile') void api.openMailFiles().catch(report('open the message'))
  }

  return { accountMenu, folderMenu, messageMenu, moveFolderInto, reorderFolder, setFolderPref, unifiedMenu }
}
