import type { Account, ActivityEntry, ActivityFilter, MailRule, RuleRunResult, RulesResult, MailtoRequest, OutboxItem, AccountKind, ServerSettings, CalendarEvent, CalendarInfo, Contact, EventInput, Folder, MessageBody, MessageSummary, NewAccount, Outgoing, OutgoingAttachment, Settings, SyncStatus, UpdateStatus, CacheInfo, DiagnosticsInfo, AutoReplies, AutoRepliesResult, Category, SmimeCert, TeamsApp, MutedConversation } from './types'
import type { FlightLog, YearReview } from './surprises'

/** One entry of a right-click menu. The menu is drawn by the OS; the renderer gets back the id that was clicked. */
export interface MenuItem {
  id?: string
  label?: string
  type?: 'separator'
  enabled?: boolean
  /** Shown as a tick */
  checked?: boolean
  /** A keybinding as written in the keymap ("Ctrl+R"); shown next to the label when the OS can draw it */
  shortcut?: string
  submenu?: MenuItem[]
}

/** Paging position in a message list: the last row shown */
export interface Cursor {
  date: number
  key: string
}

/**
 * Every method callable from the renderer. The main process implements this
 * interface and the preload bridges it over a single IPC channel.
 */
export interface Api {
  getSettings(): Promise<Settings>
  /** How much mail is stored on this computer */
  cacheInfo(): Promise<CacheInfo>
  /** Version, account and sync state for Settings → Diagnostics */
  diagnostics(): Promise<DiagnosticsInfo>
  /** Save that and the log files as one text file (asks where); the path, or null if cancelled */
  saveDiagnostics(): Promise<string | null>
  openLogFolder(): Promise<void>
  saveSettings(patch: Partial<Settings>): Promise<Settings>
  /** Open a link outside Letterwing. `accountId`: whose link it is, so Teams meetings open in that account's choice of app. */
  openExternal(url: string, accountId?: string): Promise<void>
  /** Teams apps meeting links can open in, to choose one per account (Linux; empty elsewhere) */
  teamsApps(): Promise<TeamsApp[]>
  /** Show a native right-click menu at the mouse (or at x/y in window coordinates). Resolves with the chosen id, or null if dismissed. */
  showMenu(items: MenuItem[], at?: { x: number; y: number }): Promise<string | null>
  /** Native yes/no question. Resolves true when the user picks `ok`. */
  confirm(question: { message: string; detail?: string; ok: string }): Promise<boolean>
  /** Native question with several answers (plus Cancel). Resolves with the chosen option's index, or -1 for Cancel. */
  choose(question: { message: string; detail?: string; options: string[] }): Promise<number>
  /** Print a ready-made page through the system dialog, or (pdf) save it as a PDF. False if cancelled. */
  printDocument(html: string, title: string, pdf: boolean): Promise<boolean>
  copyText(text: string): Promise<void>
  /** Mail links (mailto:) that arrived before the window was ready; the renderer asks once it has loaded */
  takePendingMailto(): Promise<MailtoRequest[]>
  /** Whether Letterwing opens mail links, and making it do so */
  mailAppStatus(): Promise<{ isDefault: boolean; canSet: boolean }>
  setDefaultMailApp(): Promise<boolean>

  listAccounts(): Promise<Account[]>
  /** Who hosts this address, and whether this build can sign in there */
  detectProvider(email: string): Promise<{ kind: AccountKind; reason: string; signInAvailable: boolean; imap?: ServerSettings; smtp?: ServerSettings }>
  /** Tests the connection (and runs OAuth sign-in when needed) before saving */
  addAccount(account: NewAccount): Promise<Account>
  /** Stop waiting for a browser sign-in */
  cancelSignIn(): Promise<void>
  /** Microsoft 365: the link an organisation's admin opens to approve Letterwing once for everyone there */
  adminConsentUrl(email: string): Promise<string | null>
  updateAccount(id: string, patch: Partial<Account>): Promise<Account>
  removeAccount(id: string): Promise<void>

  listFolders(accountId: string): Promise<Folder[]>
  /** Messages in one folder, or across all inboxes when folderId is '*inbox'. Grouped by conversation if that setting is on. */
  listMessages(accountId: string | null, folderId: string, limit: number, before?: Cursor): Promise<MessageSummary[]>
  /** Fetch older mail from the server into the cache. False when there's nothing older. */
  loadOlder(accountId: string, folderId: string): Promise<boolean>
  getThread(key: string): Promise<MessageSummary[]>
  /** Every mail in this one's conversation, from every folder of its account (Trash and Junk too), oldest first */
  listConversation(key: string): Promise<MessageSummary[]>
  /** One message's summary (for a message shown in its own window); null if it's gone */
  getMessage(key: string): Promise<MessageSummary | null>
  /** Show a message in its own window */
  popOut(key: string): Promise<void>
  /** Mail history (Settings): newest first */
  listActivity(filter: ActivityFilter): Promise<ActivityEntry[]>
  /** How many things each cause did in the last `days` days, most first */
  activityStats(days: number, accountId: string | null): Promise<{ cause: string; count: number }[]>
  /** What was done to this message, oldest first */
  messageHistory(key: string): Promise<ActivityEntry[]>
  clearActivity(): Promise<void>
  /** Open the message a history line is about, in its own window. False when it's no longer on this computer. */
  openActivity(accountId: string, messageId: string): Promise<boolean>
  /** Write this mail in a window of its own */
  openComposeWindow(out: Outgoing): Promise<void>
  /** From a message window: write this mail in that window (a new writing window from anywhere else) */
  composeHere(out: Outgoing): Promise<void>
  /** A writing window's mail, by the id in its address */
  composeSeed(id: string): Promise<Outgoing | null>
  /** A writing window sent its mail: the main window shows "Sent" (and Undo) */
  composeSent(result: { result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }, later: boolean): Promise<void>
  /** From a message window: reply, forward or resend in the main window, where writing happens */
  composeFrom(kind: 'reply' | 'replyAll' | 'forward' | 'resend', key: string): Promise<void>
  /** Search mail stored on this computer (fast). `scope`: one folder, or everywhere when null. */
  search(query: string, limit: number, scope?: { accountId: string; folderId: string } | null): Promise<MessageSummary[]>
  /**
   * Search the servers too, for mail never downloaded: what they find is stored, then the local search runs again.
   * `failed` names accounts whose server search didn't work (offline, or no search there).
   */
  searchServer(query: string, limit: number, scope?: { accountId: string; folderId: string } | null): Promise<{ messages: MessageSummary[]; failed: string[] }>
  /**
   * Leave the mailing list a message came from: one-click where the sender supports it, else an unsubscribe
   * email from the account it came to, else the sender's unsubscribe page in the browser
   */
  unsubscribe(key: string): Promise<'oneClick' | 'email' | 'browser'>
  getBody(key: string): Promise<MessageBody>
  setRead(keys: string[], read: boolean): Promise<void>
  setFlagged(keys: string[], flagged: boolean): Promise<void>
  /** Pin messages to the top of their folder (Letterwing's own), or unpin them */
  setPinned(keys: string[], on: boolean): Promise<void>
  /** Mute the conversations of these messages: new mail in them arrives read, with no notification or sound */
  setMuted(keys: string[], on: boolean): Promise<void>
  /** Move to another folder of the same account */
  moveMessages(keys: string[], toFolderId: string): Promise<string | null>
  /** Move to Trash; messages already in Trash are deleted for good */
  deleteMessages(keys: string[]): Promise<string | null>
  archiveMessages(keys: string[]): Promise<string | null>
  /** Undo a move, delete, archive or report (the id they returned) if the server hasn't been told yet; false when too late */
  undoAction(id: string): Promise<boolean>
  /** To Junk; on Microsoft 365 reported to its spam filter too */
  junkMessages(keys: string[]): Promise<string | null>
  /** Out of Junk back to the Inbox; reported as "not junk" where the provider takes that */
  notJunkMessages(keys: string[]): Promise<string | null>
  /** Report as phishing (Microsoft 365) and move to Junk */
  reportPhishing(keys: string[]): Promise<string | null>
  /** Block an address, or "@domain" for everyone there: their mail goes to Junk. Returns how many cached messages moved. */
  blockSender(entry: string, fromMessageKey?: string): Promise<number>
  unblockSender(entry: string): Promise<void>
  /** Mark every message in a folder read on the server, not only the cached ones. folderId '*inbox' means every account's inbox. */
  markFolderRead(accountId: string | null, folderId: string): Promise<void>
  /** Permanently delete everything in a folder (for Trash and Junk) */
  emptyFolder(accountId: string, folderId: string): Promise<void>
  createFolder(accountId: string, parentId: string | null, name: string): Promise<void>
  renameFolder(accountId: string, folderId: string, name: string): Promise<void>
  /** Put a folder inside another (null: at the top of the mailbox) */
  moveFolder(accountId: string, folderId: string, parentId: string | null): Promise<void>
  /** Deletes the folder and everything in it */
  deleteFolder(accountId: string, folderId: string): Promise<void>
  openAttachment(key: string, attachmentId: string): Promise<void>
  saveAttachment(key: string, attachmentId: string): Promise<boolean>
  /** Save every attachment of a message into a folder the user picks; how many were saved (0: cancelled) */
  saveAllAttachments(key: string): Promise<number>
  /**
   * Shows an attachment without another app: a picture comes back to show in the window; a PDF or an attached
   * message opens in a window of its own ('window'). Null when it isn't something Letterwing can show.
   */
  previewAttachment(key: string, attachmentId: string): Promise<{ kind: 'image'; dataUrl: string } | { kind: 'window' } | null>
  /** Open saved .eml / .msg files: asks which when no paths are given (Ctrl+O), each in its own window */
  openMailFiles(paths?: string[]): Promise<number>
  /** Saves messages as .eml or Outlook .msg files (asks where). Returns how many were saved. */
  saveMessages(keys: string[], format: 'eml' | 'msg'): Promise<number>
  syncNow(accountId?: string): Promise<void>
  syncStatus(): Promise<SyncStatus[]>
  getUpdateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<UpdateStatus>
  installUpdate(): Promise<void>
  showUpdateFile(): Promise<void>
  openReleasePage(): Promise<void>

  // writing
  suggestContacts(prefix: string): Promise<Contact[]>
  /** The company address book (Microsoft 365), and the accounts whose permission for it isn't approved yet */
  searchDirectory(text: string): Promise<{ found: Contact[]; needsApproval: string[] }>
  /** Approve reading the company address book for this account, in the browser */
  allowDirectory(accountId: string): Promise<void>
  pickFiles(): Promise<OutgoingAttachment[]>
  /** Choose a picture (for a signature): returned as a data: URL, or null if cancelled */
  pickImage(): Promise<string | null>
  /** Add a sound file: copied into Letterwing's sounds folder; returns its sound name, or null if cancelled */
  addSound(): Promise<string | null>
  /** Sound files added so far, as sound names */
  listSounds(): Promise<string[]>
  removeSound(sound: string): Promise<void>
  /** An added sound file's bytes, for playing */
  soundData(sound: string): Promise<Uint8Array>
  attachPaths(paths: string[]): Promise<OutgoingAttachment[]>
  /** Saves to the server's Drafts folder; returns the message with its new server copy recorded */
  saveDraft(message: Outgoing): Promise<Outgoing>
  /** 'queued' when there's no connection: it waits in the Outbox and sends itself later */
  sendMessage(message: Outgoing, sendAt?: number): Promise<{ result: 'sent' | 'queued' | 'scheduled'; id?: string; sendAt?: number }>
  /** Undo send / change a send-later message: it comes back out of the Outbox to edit */
  unsendMessage(id: string): Promise<Outgoing | null>
  /** A send-later message: send it now (null) or at another time */
  rescheduleOutbox(id: string, sendAt: number | null): Promise<void>
  listOutbox(): Promise<OutboxItem[]>
  /** Try the Outbox now (one message, or all of them) */
  retryOutbox(id?: string): Promise<void>
  removeFromOutbox(id: string): Promise<void>
  /** Take a message back out of the Outbox to change it */
  editFromOutbox(id: string): Promise<Outgoing>
  discardDraft(message: Outgoing): Promise<void>
  /** Reopen a message from Drafts for editing */
  openDraft(key: string): Promise<Outgoing>

  // calendar
  listCalendars(): Promise<CalendarInfo[]>
  listEvents(from: number, to: number): Promise<CalendarEvent[]>
  saveEvent(input: EventInput): Promise<void>
  /** For a repeating event: just this occurrence (default) or the whole series */
  deleteEvent(key: string, scope?: 'occurrence' | 'series'): Promise<void>
  respondToEvent(key: string, answer: 'accepted' | 'tentative' | 'declined', comment?: string): Promise<void>
  /** Answer the invitation in a message; the message then moves to Deleted Items */
  respondToInvite(messageKey: string, answer: 'accepted' | 'tentative' | 'declined', comment?: string): Promise<void>
  syncCalendars(): Promise<void>

  // mail rules
  /** Microsoft 365 automatic replies (out of office) */
  /** Outlook categories for an account (Microsoft 365), with their colours */
  /** S/MIME: the account's own certificate, if one was added */
  smimeStatus(accountId: string): Promise<SmimeCert | null>
  /** Settings → Save mail in: pick a folder (null when cancelled); saved with the other settings */
  chooseMailFolder(): Promise<string | null>
  /** The folder saving mail starts in now (the chosen one, or Downloads if it's unset or gone) */
  mailFolder(): Promise<string>
  /** Little surprises: mails sent with Letterwing on this computer, and the version (for /about) */
  surpriseStats(): Promise<FlightLog & { version: string; installed: number }>
  yearReview(): Promise<YearReview | null>
  /** Open a Microsoft 365 shared or delegated mailbox with this account's sign-in; asks for its permissions in the browser the first time */
  addSharedMailbox(ownerId: string, mailbox: { email: string; name: string; label: string; color: string; sendAs: 'as' | 'behalf' }): Promise<Account>
  /** Settings → Manage: muted conversations, and unmuting one */
  mutedConversations(): Promise<MutedConversation[]>
  unmuteConversation(accountId: string, threadId: string): Promise<void>
  /** Settings → About: every setting (no passwords or sign-in tokens) to a file; the path, or null if cancelled */
  exportSettings(): Promise<string | null>
  /** A settings file, checked and matched to these mailboxes, for Settings to show before Save; null if cancelled */
  importSettings(): Promise<{ settings: Partial<Settings>; accounts: { id: string; patch: Partial<Account> }[]; file: string } | null>
  downloadsFolder(): Promise<string>
  /** S/MIME: choose a .p12/.pfx file (its name, or null when cancelled); then smimeImport with its password */
  smimeChooseFile(): Promise<string | null>
  smimeImport(accountId: string, password: string): Promise<SmimeCert>
  smimeRemove(accountId: string): Promise<void>
  /** Of these addresses, the ones encrypted mail can't go to yet (no certificate from them) */
  smimeMissing(addresses: string[]): Promise<string[]>
  /** Move messages to a Snoozed folder until `until`, then back where they were, unread, with a notification */
  snooze(keys: string[], until: number): Promise<void>
  /** A follow-up reminder: flagged now (with a due date in Outlook), a notification at `due`; null clears it */
  followUp(keys: string[], due: number | null): Promise<void>
  listCategories(accountId: string): Promise<Category[]>
  /** Put a category on messages, or take it off */
  setCategory(keys: string[], name: string, on: boolean): Promise<void>
  getAutoReplies(accountId: string): Promise<AutoRepliesResult>
  setAutoReplies(accountId: string, replies: AutoReplies): Promise<void>
  listRules(accountId: string): Promise<RulesResult>
  /** Browser sign-in asking for the rules permission (where people may approve it themselves) */
  allowRules(accountId: string): Promise<void>
  /** Sign an account in again in the browser, when its saved sign-in stopped working */
  signInAgain(accountId: string): Promise<void>
  /** Create (id '') or update a rule */
  saveRule(accountId: string, rule: MailRule): Promise<void>
  setRuleEnabled(accountId: string, id: string, enabled: boolean): Promise<void>
  deleteRule(accountId: string, id: string): Promise<void>
  /** Up (-1) or down (1) in the order rules run */
  moveRule(accountId: string, id: string, direction: -1 | 1): Promise<void>
  /** Put the rules in this order (dragged into place); rules not listed keep their place after them */
  orderRules(accountId: string, ids: string[]): Promise<void>
  /** Run a rule (saved or not) on mail already in these folders; null: every folder but Drafts, Deleted Items and Junk */
  runRule(accountId: string, rule: MailRule, folderIds: string[] | null): Promise<RuleRunResult>
}

export type ApiMethod = keyof Api

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** Push events from main to renderer */
export type EventChannel = 'outbox:changed' | 'compose:mailto' | 'sync:status' | 'mail:changed' | 'mail:error' | 'zoom:changed' | 'open:file' | 'key:forward' | 'open:message' | 'calendar:changed' | 'open:event' | 'update:status' | 'compose:new' | 'compose:from' | 'compose:sent' | 'sound:play' | 'surprise:milestone'
export type SyncEvent = SyncStatus
