import type { SurpriseKey } from './surprises'
import type { Unsubscribe } from './unsubscribe'
import type { Keymap, PresetId } from './keys'

/** How an account connects. Each kind maps to one connector in src/main/connectors. */
export type AccountKind = 'imap' | 'microsoft' | 'google'

/** How a connector proves who it is: a password or an OAuth token set. */
export type AuthKind = 'password' | 'oauth'

export interface ServerSettings {
  host: string
  port: number
  /** 'tls' = implicit TLS (993/465), 'starttls' = upgrade (143/587), 'none' = plain (local testing only) */
  security: 'tls' | 'starttls' | 'none'
}

/** A search kept in the folder list: its search words (from:, has:attachment...), run over all mail */
export interface SavedSearch {
  id: string
  name: string
  query: string
}

/** A named signature (Settings → Accounts), picked in the editor with Signature ▾ */
export interface Signature {
  id: string
  name: string
  html: string
}

export interface Account {
  id: string
  kind: AccountKind
  /** Shown in the sidebar, e.g. "Work" */
  name: string
  email: string
  /** Short badge text (2-4 chars) and colour, like the Teams launchers */
  label: string
  color: string
  auth: AuthKind
  /** Login user name when it differs from the email address */
  username?: string
  imap?: ServerSettings
  smtp?: ServerSettings
  /** OAuth app (client) ID override for this account; blank uses the app default */
  clientId?: string
  /** Microsoft tenant: 'common', 'organizations' or a tenant GUID/domain */
  tenant?: string
  /** Name shown to recipients, e.g. "Sam Smith". The account `name` is only a label in Letterwing. */
  senderName?: string
  /** HTML signature for new messages */
  signature?: string
  /** Add a signature to replies and forwards */
  signatureOnReplies?: boolean
  /** A different signature for replies and forwards; absent uses `signature` */
  replySignature?: string
  /**
   * Named signatures (0.1.46 on). Once set, these and the two choices below replace signature, signatureOnReplies
   * and replySignature, which older versions still read (see shared/signatures.ts).
   */
  signatures?: Signature[]
  /** The signature new mail starts with, by id; '' for none */
  signatureForNew?: string
  /** The signature replies and forwards start with, by id; '' for none */
  signatureForReplies?: string
  /** CalDAV server for IMAP accounts (Fastmail, iCloud, Nextcloud...). Microsoft and Google accounts don't need it. */
  caldavUrl?: string
  /** S/MIME: sign new mail by default (needs the account's certificate) */
  smimeSign?: boolean
  /** This account's own sounds; a missing or '' entry uses Settings → Sounds */
  sounds?: Partial<Record<'newMail' | 'reminder' | 'sent', string>>
  /**
   * What opens this account's Teams meeting links: 'browser', or (Linux) the desktop entry of one Teams app, such as
   * "teams-work.desktop". Absent: the Teams app when it's installed, otherwise the browser.
   */
  teamsApp?: string
  /**
   * Microsoft 365: a shared or delegated mailbox (its address is `email`), opened with the sign-in of the account
   * with this id. It has no password or sign-in of its own, and no calendar, rules or automatic replies here.
   */
  sharedVia?: string
  /** A shared mailbox's mail goes out as the mailbox itself ('as', the default), or from you on its behalf */
  sendAs?: 'as' | 'behalf'
}

/** A muted conversation, for Settings → Manage */
export interface MutedConversation {
  accountId: string
  threadId: string
  /** When it was muted */
  at: number
  /** Its newest message here, if any is still on this computer */
  subject: string
  from: string
  key: string | null
}

/** A Teams app on this computer that meeting links can open in (Linux: one per launcher) */
export interface TeamsApp {
  /** Desktop entry id, e.g. "teams-for-linux.desktop" */
  id: string
  name: string
  /** Its launcher passes the link on (%u in Exec); without that it can't open a meeting */
  takesLinks: boolean
}

/** What the renderer sends to create an account. The secret goes to the keyring, never to disk in plain text. */
export interface NewAccount extends Omit<Account, 'id'> {
  password?: string
}

export type FolderRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'other'

export interface Folder {
  accountId: string
  /** Provider-side ID: the mailbox path for IMAP, the folder ID for Graph */
  id: string
  name: string
  parentId: string | null
  role: FolderRole
  unread: number
  total: number
}

export interface Address {
  name: string
  address: string
}

export interface MessageSummary {
  /** Local key: accountId + folderId + provider message ID */
  key: string
  accountId: string
  folderId: string
  /** Provider-side ID: UID for IMAP, message ID for Graph */
  remoteId: string
  subject: string
  from: Address | null
  to: Address[]
  date: number
  preview: string
  unread: boolean
  flagged: boolean
  hasAttachments: boolean
  /** Replied to, forwarded, or both (the arrows in the list). Absent: neither, or not known. */
  answered?: 'reply' | 'forward' | 'both'
  /** Outlook categories (Microsoft 365) */
  categories?: string[]
  /** RFC 5322 Message-ID, used for threading and to de-duplicate copies across folders */
  messageId: string
  /** Conversation: Graph conversationId, Gmail thread ID, or the root of the References chain */
  threadId: string
  /** Set in conversation view: messages in this conversation across the account, and how many are unread */
  threadCount?: number
  threadUnread?: number
  /** Pinned to the top of its folder (Letterwing's own; in conversation view, the conversation) */
  pinned?: boolean
  /** Its conversation is muted: new mail in it arrives read, with no notification or sound */
  muted?: boolean
}

export interface Attachment {
  id: string
  filename: string
  contentType: string
  size: number
  inline: boolean
}

export interface MessageBody {
  key: string
  html: string | null
  text: string | null
  cc: Address[]
  attachments: Attachment[]
  /** True when the HTML references remote images, so the UI can offer "Load images" */
  hasRemoteContent: boolean
  /** For replies: the original's Message-ID, References chain and Reply-To */
  messageId: string
  references: string[]
  replyTo: Address[]
  /** Set when the message is a meeting invitation, update or cancellation */
  invite?: Invite
  /** Authentication-Results headers as the server wrote them, topmost first */
  authResults?: string[]
  /** Whether the message is really from who it says (worked out from authResults and the sender) */
  security?: SecurityCheck
  /** A mailing list's way to leave it, from its List-Unsubscribe header */
  unsubscribe?: Unsubscribe
  /** Signed and/or encrypted with S/MIME */
  smime?: SmimeInfo
  /** Opened from a saved .eml or .msg file (this is its name), not from a mailbox */
  fromFile?: string
}

/** An S/MIME certificate, as Settings shows it */
export interface SmimeCert {
  subject: string
  emails: string[]
  issuer: string
  notAfter: number
}

/** What S/MIME says about a message */
export interface SmimeInfo {
  encrypted?: boolean
  /** Encrypted, and it couldn't be opened here: why, in plain words */
  locked?: string
  signed?: {
    /** good: signed by the sender, unchanged, from a trusted authority. warning: the signature holds but something's off. bad: changed or unreadable */
    status: 'good' | 'warning' | 'bad'
    /** The signer's name from the certificate */
    by: string
    reason?: string
    issuer?: string
  }
}

export interface SecurityCheck {
  /** danger: failed the sender check; warn: weaker signs; ok: passed; unknown: the server didn't say */
  level: 'ok' | 'warn' | 'danger' | 'unknown'
  /** Plain-language reasons for a warning */
  reasons: string[]
}

export type ResponseStatus = 'accepted' | 'tentative' | 'declined' | 'needsAction' | 'organizer' | 'none'

export interface Attendee extends Address {
  status: ResponseStatus
  optional?: boolean
}

export interface CalendarInfo {
  accountId: string
  id: string
  name: string
  color: string
  readOnly: boolean
  isDefault: boolean
}

/** One occurrence on the calendar. A repeating meeting appears once per occurrence. */
export interface CalendarEvent {
  key: string
  accountId: string
  calendarId: string
  /** Graph: the occurrence's event ID. CalDAV: the URL of the calendar object (shared by every occurrence of a series). */
  remoteId: string
  /** Graph: the series master, for responding to a whole series */
  seriesId?: string
  uid: string
  title: string
  start: number
  end: number
  allDay: boolean
  location: string
  description: string
  organizer: Address | null
  attendees: Attendee[]
  myStatus: ResponseStatus
  isOrganizer: boolean
  recurring: boolean
  /** For one occurrence of a repeating event: the start it originally had in the series (RECURRENCE-ID) */
  recurrenceId?: number
  cancelled: boolean
  showAs: 'free' | 'tentative' | 'busy' | 'oof' | 'elsewhere'
  /** Teams / Zoom / Meet link when there is one */
  joinUrl?: string
}

export type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly'

/** What the event editor sends to create or change an event */
export interface EventInput {
  accountId: string
  calendarId: string
  /** Set when editing */
  key?: string
  title: string
  start: number
  end: number
  allDay: boolean
  location: string
  description: string
  attendees: Address[]
  repeat: Repeat
  /** Microsoft 365: make it a Teams meeting */
  online: boolean
  /** Editing a repeating event: just this occurrence (the default), or the whole series */
  scope?: 'occurrence' | 'series'
}

/** A meeting request, update, reply or cancellation found in a message */
export interface Invite {
  method: 'REQUEST' | 'CANCEL' | 'REPLY' | 'COUNTER' | 'PUBLISH' | 'OTHER'
  uid: string
  title: string
  start: number
  end: number
  allDay: boolean
  location: string
  organizer: Address | null
  myStatus: ResponseStatus
  recurring: boolean
  /** Graph: the event in your calendar to respond to */
  eventId?: string
  /** iCalendar text, for replying by email (iMIP) on servers without a calendar API */
  ics?: string
}

export interface IcsSubscription {
  id: string
  name: string
  url: string
  color: string
}

export type CalendarView = 'day' | 'workweek' | 'week' | 'month'

/** A file to send: from disk, or an attachment of an existing message (forwarding, reopened drafts) */
export interface OutgoingAttachment {
  id: string
  filename: string
  contentType: string
  size: number
  source: { kind: 'file'; path: string } | { kind: 'message'; key: string; attachmentId: string }
}

/** A message being written. Saved to the server's Drafts folder and sent from the account in `accountId`. */
export interface Outgoing {
  accountId: string
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  attachments: OutgoingAttachment[]
  /** Set on replies so the message threads correctly */
  inReplyTo?: { key: string; messageId: string; references: string[] }
  /** The message this replies to or forwards: marked replied / forwarded once this is sent */
  answering?: { key: string; kind: 'reply' | 'forward' }
  /** The server copy of this draft: replaced on every save, deleted when the message is sent */
  serverDraft?: { folderId: string; remoteId: string } | null
  /** Marked as important (high importance) */
  important?: boolean
  /** Sent with Shift held (a little surprise): a wing flutter plays instead of the sent sound. Not part of the mail. */
  flutter?: boolean
  /** Ask for a read report: the recipient's mail program asks them, and may not support it */
  readReceipt?: boolean
  /** Ask the mail servers for a delivery report */
  deliveryReceipt?: boolean
  /** S/MIME: sign with the account's certificate */
  sign?: boolean
  /** S/MIME: encrypt to the recipients' certificates */
  encrypt?: boolean
}

export interface Contact {
  name: string
  address: string
  /** Found in the company address book, not in mail on this computer */
  directory?: boolean
}

export type ReadingPane = 'right' | 'bottom' | 'off'
export type Density = 'compact' | 'comfortable' | 'spacious'

export interface Settings {
  readingPane: ReadingPane
  density: Density
  /** Screen layout: 'auto' fits the window width (tiling window managers, small screens); the others force one */
  layout: 'auto' | 'wide' | 'medium' | 'narrow'
  /** Mail from these goes to Junk: addresses, or whole domains written as "@example.com" */
  blockedSenders: string[]
  /** Email bodies in the theme's colours (dark mode turns designed emails dark too), or exactly as sent */
  mailColors: 'theme' | 'original'
  /** The app's own font (lists, menus, reading plain-text mail); '' is the built-in choice */
  appFont: string
  /** The font new mails are written in, and what recipients see; '' is Calibri (falling back to the system's sans-serif) */
  mailFont: string
  /** Its size in points */
  mailFontSize: number
  /** Light or dark, or follow the operating system */
  theme: 'system' | 'light' | 'dark'
  /** CSS variable overrides, e.g. { "--accent": "#ff8800" }. The whole look is driven by these. */
  themeVars: Record<string, string>
  /** The same for light mode (themeVars is dark mode's) */
  themeVarsLight: Record<string, string>
  /** When an unread message counts as read: when you move off it (default), as soon as it's open, after 5 seconds, or only by hand */
  markRead: 'leave' | 'open' | 'delay' | 'manual'
  /**
   * How much mail is kept on this computer, in every folder: only the newest of each folder (the rest loads
   * when you scroll or search), or everything from the last month(s) / year, or all of it
   */
  keepMail: KeepMail
  /** Also download the full text of mail from the last this-many days in the background, for reading offline (0: only when opened) */
  offlineDays: number
  /** Store message text encrypted, with a key in the system keyring (subjects and senders stay readable) */
  encryptMail: boolean
  /** The newest version whose "What's new" was dismissed with Got it (shown again after each update) */
  seenVersion?: string
  /** Saved texts to start a mail or reply with (Templates ▾ in compose, Quick reply in the reader) */
  templates: MailTemplate[]
  /** Searches kept in the folder list, run again with one click */
  savedSearches: SavedSearch[]
  /** Seconds to change your mind after Send (the message waits in the Outbox); 0 sends at once */
  undoSendSeconds: number
  /** Look people up in the company address book (Microsoft 365) while addressing mail */
  directoryLookup: boolean
  /** Ask before sending a mail that mentions an attachment but has none */
  attachmentCheck: boolean
  /** Seconds the Undo bar stays after a delete, move or archive (the server is told a second later) */
  undoSeconds: number
  /** The hours "Tomorrow morning" and "This afternoon" mean, for Snooze, Follow up and Send later */
  remindMorning: number
  remindAfternoon: number
  /** Which updates to get: releases only, or try new versions first (betas) */
  updateChannel: 'stable' | 'beta'
  /** Write new mail, replies and forwards in a window of their own instead of in the main window */
  composeInWindow: boolean
  /** Typed smileys such as :-) become emoji (🙂) as you write */
  autoEmoji: boolean
  /** Little surprises (shared/surprises.ts): all on or off, and the ones turned off one by one */
  surprises: { on: boolean; off: SurpriseKey[] }
  /** For markRead 'delay': how many seconds a message stays open before it counts as read */
  markReadAfter: number
  /** Group messages into conversations */
  conversations: boolean
  /**
   * What the reading pane shows for a conversation: only its newest message, the conversation with the
   * newest (and anything unread) open, or every message open
   */
  threadView: 'newest' | 'conversation' | 'all'
  /** Desktop notification for new mail in an inbox */
  notifications: boolean
  /** How long notifications stay: off keeps them until closed; seconds 0 leaves it to the desktop */
  autoHide: { on: boolean; seconds: number }
  /** Calendars (prefKey of account and calendar) that give no reminder notifications */
  quietCalendars: string[]
  /** Rules that show an alert or play a sound when they move mail (see MailRule.notify) */
  ruleAlerts: RuleAlert[]
  /** Days Mail history keeps what was done to each message */
  historyDays: number
  /** Where Save as EML, MSG and PDF (and Open a saved message) start; '' is the Downloads folder */
  saveMailFolder: string
  /** Saving starts in that folder every time, or in the last folder mail was saved to (falling back to that folder) */
  saveMailStart: 'chosen' | 'last'
  /** What plays for each event (see shared/sounds.ts for the format) */
  sounds: Record<'newMail' | 'reminder' | 'sent', string>
  /** Sounds for particular senders or domains, first match wins */
  senderSounds: { match: string; sound: string }[]
  /** 0 to 100, for Letterwing's own sounds (the system sound follows the desktop's volume) */
  soundVolume: number
  /** No sounds and no new-mail alerts between these hours (0 to 24); reminders still show, silently */
  quietHours: { on: boolean; start: number; end: number }
  /** Play sounds while Letterwing is the window in front */
  soundWhenFocused: boolean
  /** Load remote images without asking (privacy: off by default) */
  loadRemoteImages: boolean
  /** Base keyboard scheme; Classic unless the user picks another */
  keymapPreset: PresetId
  /** Per-action overrides on top of the preset. [] unbinds an action. */
  keybindings: Partial<Keymap>
  /** Read-only calendars from an ICS / webcal link (holidays, sports fixtures, other people's shared calendars) */
  icsSubscriptions: IcsSubscription[]
  /** Calendars unticked in the calendar sidebar, as "accountId\u0000calendarId" */
  hiddenCalendars: string[]
  /** Which calendars the calendar view shows: 'all' together, 'split' side by side per account, or one account's id */
  calendarScope: string
  /** Calendar colours chosen in Letterwing, by "accountId\u0000calendarId"; otherwise the server's colour */
  calendarColors: Record<string, string>
  /** Events in their calendar's colour, or in their mailbox's badge colour (subscribed calendars keep their own) */
  calendarColorBy: 'calendar' | 'mailbox'
  /** Favourite folders and folder colours, by "accountId\u0000folderId". Kept locally: servers have nothing for this. */
  folderPrefs: Record<string, FolderPref>
  calendarView: CalendarView
  /** Working hours: the time grid scrolls here and shades the rest */
  workDayStart: number
  workDayEnd: number
  /** Check GitHub for new versions */
  autoUpdate: boolean
  /** Closing the window keeps Letterwing running in the tray, so new mail and reminders still arrive */
  closeToTray: boolean
  /** Unread inbox count on the app's icon in the taskbar or dock */
  unreadBadge: boolean
  /** What the window's close button does. 'tray' needs a tray; without one it quits. (closeToTray: false from older versions means 'quit') */
  closeAction: 'tray' | 'minimize' | 'quit' | 'ask'
  /** Start Letterwing when you log in: not at all, with its window open, or quietly in the tray */
  startAtLogin: 'off' | 'open' | 'tray'
  /** The whole window's zoom, in percent (Ctrl + / Ctrl − / Ctrl 0) */
  zoom: number
  /** The text of messages being read, in percent of the sender's size */
  readingTextSize: number
  /** Minutes before an event to show a reminder; 0 turns reminders off */
  reminderMinutes: number
  /** Minutes between background syncs */
  syncInterval: number
  /** Default OAuth client IDs; per-account overrides live on the account */
  microsoftClientId: string
  googleClientId: string
  googleClientSecret: string
}

export interface SyncStatus {
  accountId: string
  state: 'idle' | 'syncing' | 'error'
  message?: string
  /** The saved sign-in stopped working: offer "Sign in again" */
  needsSignIn?: boolean
  at: number
}

export interface UpdateStatus {
  currentVersion: string
  /** auto: downloads and installs itself; notify: links to the release; disabled: dev build */
  mode: 'auto' | 'notify' | 'disabled'
  /** ready: auto-update downloaded, restart to install; downloaded: package saved to Downloads for the user to install */
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'downloaded' | 'up-to-date' | 'error'
  version?: string
  progress?: number
  error?: string
  releaseUrl?: string
  lastChecked?: number
  /** Release file matching this install (notify mode) */
  assetName?: string
  /** Where that file was downloaded */
  file?: string
  /** Command to install a downloaded Linux package */
  installCommand?: string
}

/** An Outlook category and its colour */
export interface Category {
  name: string
  color: string
}

export interface MailTemplate {
  id: string
  name: string
  html: string
  /** Filled in when the mail has no subject yet */
  subject?: string
}

export type KeepMail = 'recent' | '1m' | '3m' | '6m' | '1y' | 'all'

/** The oldest date kept for a keepMail choice: 0 keeps everything, null means just the newest of each folder */
export function keepSince(keep: KeepMail, now = Date.now()): number | null {
  if (keep === 'recent') return null
  if (keep === 'all') return 0
  const d = new Date(now)
  d.setMonth(d.getMonth() - { '1m': 1, '3m': 3, '6m': 6, '1y': 12 }[keep])
  return d.getTime()
}

/** What's stored on this computer, for Settings */
/** Settings → Storage and privacy → Diagnostics */
export interface DiagnosticsInfo {
  version: string
  electron: string
  os: string
  accounts: { name: string; kind: AccountKind; state: 'idle' | 'syncing' | 'error'; error: string | null; lastGoodSync: number | null }[]
  /** Messages waiting in the Outbox */
  outbox: number
  /** Moves, deletes and flag changes not on the server yet (undo window, or no connection) */
  pending: { waiting: number; lastError: string | null }
  logBytes: number
}

export interface CacheInfo {
  messages: number
  /** Of those, how many have their full text downloaded */
  bodies: number
  oldest: number | null
  /** Size of the mail database on disk */
  bytes: number
  /** Still downloading older mail to reach the chosen period */
  filling: boolean
}

export interface FolderPref {
  /** Set when the folder is a favourite; favourites are listed in this order */
  favourite?: number
  /** CSS colour */
  color?: string
  /** Position among its sibling folders, once you've dragged them into your own order */
  order?: number
  /** Left out of the folder list (with its subfolders) until "Show hidden folders"; still synced and searchable */
  hidden?: boolean
}

/** Key for per-folder and per-calendar preferences */
export const prefKey = (accountId: string, id: string): string => `${accountId}\u0000${id}`

/** Colours offered for folders and calendars. The emoji stand in for a swatch in native menus. */
export const PALETTE: { name: string; color: string; swatch: string }[] = [
  { name: 'Red', color: '#e5484d', swatch: '🔴' },
  { name: 'Orange', color: '#f76b15', swatch: '🟠' },
  { name: 'Yellow', color: '#e2a336', swatch: '🟡' },
  { name: 'Green', color: '#30a46c', swatch: '🟢' },
  { name: 'Blue', color: '#3e8ee8', swatch: '🔵' },
  { name: 'Purple', color: '#8e4ec6', swatch: '🟣' },
  { name: 'Brown', color: '#a18072', swatch: '🟤' },
  { name: 'Grey', color: '#8b8d98', swatch: '⚪' }
]

/** What a mailto: link asks for: who to, subject and text (RFC 6068) */
export interface MailtoRequest {
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  body: string
}

/** A message waiting in the Outbox (written while offline, or sending failed for lack of a connection) */
export interface OutboxItem {
  id: string
  accountId: string
  /** Every recipient's address */
  to: string[]
  subject: string
  queuedAt: number
  attempts: number
  /** Why the last try failed */
  error: string
  /** Failed for a reason other than the connection: waits for you instead of retrying */
  stuck: boolean
  /** Sends at this time (send later, or the few seconds you have to undo a send); unset sends when it can */
  sendAt?: number
}

/**
 * A mail rule, in the terms the Rules screen edits. Conditions that are set must all match; within one
 * list any entry matching is enough. For Microsoft 365 it's a server rule (it runs on new Inbox mail even
 * when Letterwing is closed).
 */
export type Importance = 'low' | 'normal' | 'high'

/** Something done to a message, for Mail history */
export type ActivityAction = 'move' | 'delete' | 'archive' | 'junk' | 'notjunk' | 'phishing' | 'read' | 'unread' | 'flag' | 'unflag' | 'copy' | 'categorise' | 'importance' | 'arrived'

/**
 * One line of Mail history. `cause`: 'you'; 'rule:<name>' (Run now); 'server-rule:<name>' (a Microsoft 365 rule
 * on the server, worked out afterwards: probably); 'server' (filed on the server, rule unknown); 'blocked';
 * 'mute'; 'snooze'. Folders are names as they were then.
 */
export interface ActivityEntry {
  id: number
  at: number
  accountId: string
  messageId: string
  subject: string
  sender: string
  action: ActivityAction
  fromFolder: string | null
  toFolder: string | null
  cause: string
  detail?: string
}

export interface ActivityFilter {
  accountId?: string | null
  /** you: your own actions; rules: Run now and server rules; auto: blocked senders, mute and snooze */
  kind?: 'all' | 'rules' | 'you' | 'auto'
  /** Words in the subject or sender */
  text?: string
  /** Older than this entry id (paging) */
  before?: number
  since?: number
  limit?: number
}

export interface MailRule {
  /** The server's id; '' for a new rule */
  id: string
  name: string
  enabled: boolean
  /** Sender addresses, or part of one ("@example.com", "example") */
  from: string[]
  /** Recipient addresses, or part of one */
  sentTo: string[]
  subjectContains: string[]
  /** Words in the subject or the body */
  bodyOrSubjectContains: string[]
  hasAttachments: boolean
  /** Only mail of this importance (absent or null: any) */
  importance?: Importance | null
  /** Only mail at least / at most this big, in KB (absent or null: any size) */
  sizeMin?: number | null
  sizeMax?: number | null
  /** Except when: any one of these keeps the rule off a message ("except if" in Outlook) */
  exceptFrom?: string[]
  exceptSubject?: string[]
  exceptBodyOrSubject?: string[]
  /** Folder id to move matching mail to */
  moveTo: string | null
  /** Also: a copy to this folder */
  copyTo?: string | null
  /** Also: add these Outlook categories */
  categories?: string[]
  /** Also: set the importance */
  setImportance?: Importance | null
  /** Also: forward to these addresses */
  forwardTo?: string[]
  markRead: boolean
  /** To Deleted Items */
  delete: boolean
  /** Don't run later rules on mail this one matched */
  stop: boolean
  /** Parts made elsewhere that this screen can't edit, in plain words. When any, only on/off, order and delete are offered. */
  other: string[]
  /** The server can't change this rule at all */
  readOnly: boolean
  /** The server says the rule is broken (e.g. its folder was deleted) */
  hasError: boolean
  /**
   * With Move to: a desktop alert or a sound when mail lands in that folder. Kept by Letterwing (server rules have no
   * such action), so it happens while Letterwing is running.
   */
  notify?: 'alert' | 'sound'
}

/** What running a rule now did */
export interface RuleRunResult {
  folders: number
  /** Messages looked at */
  checked: number
  /** Messages the rule acted on */
  matched: number
}

/** A rule that notifies, as Letterwing keeps it: a copy of the rule, to recognise its mail */
export interface RuleAlert {
  accountId: string
  rule: MailRule
}

/** What the Rules screen gets for an account */
/** Microsoft 365 automatic replies (out of office) */
export interface AutoReplies {
  status: 'disabled' | 'alwaysEnabled' | 'scheduled'
  /** For 'scheduled' (ms) */
  start: number | null
  end: number | null
  /** To people in your organisation (HTML) */
  internal: string
  /** To everyone else (HTML), if `audience` isn't 'none' */
  external: string
  audience: 'none' | 'contactsOnly' | 'all'
}

export type AutoRepliesResult =
  | { state: 'ok'; replies: AutoReplies }
  | { state: 'needsApproval'; adminLink: string | null }
  | { state: 'unsupported' }

export type RulesResult =
  | { state: 'ok'; rules: MailRule[] }
  /** The rules permission isn't approved yet; `adminLink` is the approval link for an IT admin */
  | { state: 'needsApproval'; adminLink: string | null }
  /** Not available for this kind of account (yet) */
  | { state: 'unsupported' }
