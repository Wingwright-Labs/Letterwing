import type { Account, Importance, MailRule, RuleRunResult, RulesResult } from '@shared/types'
import { GraphConnector } from './connectors/graph'
import { cantRun, matchesForRun } from '@shared/ruleMatch'
import * as db from './db'
import * as activity from './activity'
import { accessToken, adminConsentUrl, MICROSOFT_RULES_SCOPES, NeedsApprovalError, signIn } from './oauth'
import { getSecret, getSettings, saveSettings, setSecret } from './store'

/**
 * Microsoft 365 server rules (Graph messageRules on the Inbox). They run on Microsoft's side, so they work
 * when Letterwing is closed and on every device. Needs the optional MailboxSettings.ReadWrite permission,
 * asked for only here.
 */

const RULES = '/me/mailFolders/inbox/messageRules'

type Addr = { emailAddress: { address: string; name?: string } }
interface GRule {
  id: string
  displayName: string
  sequence: number
  isEnabled: boolean
  isReadOnly?: boolean
  hasError?: boolean
  conditions?: Record<string, unknown> | null
  exceptions?: Record<string, unknown> | null
  actions?: Record<string, unknown> | null
}

export function graph(account: Account): GraphConnector {
  return new GraphConnector(account, () => accessToken(account, MICROSOFT_RULES_SCOPES))
}

function supported(account: Account): boolean {
  // A shared mailbox's rules need its own mailbox-settings permission, which Microsoft doesn't give delegates
  return account.kind === 'microsoft' && !account.sharedVia
}

/**
 * Rule alerts are Letterwing's own: kept with a copy of each rule (to recognise its mail), by account and rule id.
 * `rules` replaces the account's copies, or `change` updates one rule's.
 */
function keepAlerts(accountId: string, rules: MailRule[]): void {
  const others = getSettings().ruleAlerts.filter((a) => a.accountId !== accountId)
  saveSettings({ ruleAlerts: [...others, ...rules.filter((r) => r.id && r.moveTo && r.notify).map((rule) => ({ accountId, rule }))] })
}
function changeAlert(accountId: string, id: string, change: ((r: MailRule) => MailRule) | null): void {
  const mine = getSettings().ruleAlerts.filter((a) => a.accountId === accountId).map((a) => a.rule)
  keepAlerts(accountId, mine.flatMap((r) => (r.id !== id ? [r] : change ? [change(r)] : [])))
}

/** The rules as last read from the server, to say which one filed new mail (Mail history) */
const known = new Map<string, { at: number; rules: MailRule[] }>()

/** An account's rules, read again at most every half hour. Empty when they can't be read. */
export async function knownRules(account: Account): Promise<MailRule[]> {
  if (!supported(account)) return []
  const k = known.get(account.id)
  if (k && Date.now() - k.at < 30 * 60_000) return k.rules
  // Marked as tried first, so a failure doesn't ask again on every sync
  known.set(account.id, { at: Date.now(), rules: k?.rules ?? [] })
  await listRules(account).catch(() => null)
  return known.get(account.id)?.rules ?? []
}

export async function listRules(account: Account): Promise<RulesResult> {
  if (!supported(account)) return { state: 'unsupported' }
  try {
    const notify = new Map(getSettings().ruleAlerts.filter((a) => a.accountId === account.id).map((a) => [a.rule.id, a.rule.notify]))
    const rules = (await fetchRules(account)).map((r) => toRule(account, r)).map((r) => (notify.get(r.id) ? { ...r, notify: notify.get(r.id) } : r))
    known.set(account.id, { at: Date.now(), rules })
    // Fresh copies; rules deleted elsewhere lose their alert
    keepAlerts(account.id, rules)
    return { state: 'ok', rules }
  } catch (e) {
    if (e instanceof NeedsApprovalError || isDenied(e)) return { state: 'needsApproval', adminLink: adminConsentUrl(account) }
    throw e
  }
}

/** Sign in again in the browser asking for the rules permission: works where users may approve it themselves */
export async function allowRules(account: Account): Promise<void> {
  const fresh = await signIn(account, MICROSOFT_RULES_SCOPES)
  const raw = getSecret(account.id, account.name)
  setSecret(account.id, JSON.stringify(raw ? { ...JSON.parse(raw), refreshToken: fresh.refreshToken } : fresh))
}

export async function saveRule(account: Account, rule: MailRule): Promise<void> {
  const g = graph(account)
  let id = rule.id
  if (id) {
    const body = toGraph(rule)
    // Exceptions left out are kept by the server: when the rule had some and has none now, clear them
    if (!body.exceptions) {
      const was = await g.call<GRule>(`${RULES}/${id}`).catch(() => null)
      if (Object.values(was?.exceptions ?? {}).some(isSet)) body.exceptions = {}
    }
    await g.call(`${RULES}/${id}`, { method: 'PATCH', body: JSON.stringify(body) })
  }
  else {
    const existing = await fetchRules(account)
    const sequence = Math.max(0, ...existing.map((r) => r.sequence)) + 1
    id = (await g.call<GRule | undefined>(RULES, { method: 'POST', body: JSON.stringify({ ...toGraph(rule), sequence }) }))?.id ?? ''
  }
  if (!id) return
  // Its alert (or none) with a fresh copy of the rule
  const others = getSettings().ruleAlerts.filter((a) => a.accountId === account.id && a.rule.id !== id).map((a) => a.rule)
  keepAlerts(account.id, [...others, { ...rule, id }])
}

/** Just switch it on or off (works on rules this screen can't otherwise edit) */
export async function setRuleEnabled(account: Account, id: string, enabled: boolean): Promise<void> {
  await graph(account).call(`${RULES}/${id}`, { method: 'PATCH', body: JSON.stringify({ isEnabled: enabled }) })
  changeAlert(account.id, id, (r) => ({ ...r, enabled }))
}

export async function deleteRule(account: Account, id: string): Promise<void> {
  await graph(account).call(`${RULES}/${id}`, { method: 'DELETE' })
  changeAlert(account.id, id, null)
}

/** The rules that alert for mail landing in a folder */
export function alertsFor(accountId: string, folderId: string): MailRule[] {
  return getSettings().ruleAlerts.filter((a) => a.accountId === accountId && a.rule.enabled && a.rule.moveTo === folderId).map((a) => a.rule)
}

/** Folders whose new mail some rule alerts for: checked as often as the inbox */
export function alertFolders(accountId: string): string[] {
  return [...new Set(getSettings().ruleAlerts.filter((a) => a.accountId === accountId && a.rule.enabled && a.rule.moveTo).map((a) => a.rule.moveTo!))]
}

/** Swap a rule with its neighbour: rules run in order */
export async function moveRule(account: Account, id: string, direction: -1 | 1): Promise<void> {
  const rules = await fetchRules(account)
  const i = rules.findIndex((r) => r.id === id)
  const j = i + direction
  if (i < 0 || j < 0 || j >= rules.length) return
  const a = rules[i]
  const b = rules[j]
  // Equal numbers can't be swapped: give them distinct ones first
  const [sa, sb] = a.sequence === b.sequence ? [b.sequence + direction, a.sequence] : [b.sequence, a.sequence]
  const g = graph(account)
  await g.call(`${RULES}/${a.id}`, { method: 'PATCH', body: JSON.stringify({ sequence: sa }) })
  await g.call(`${RULES}/${b.id}`, { method: 'PATCH', body: JSON.stringify({ sequence: sb }) })
}

export async function orderRules(account: Account, ids: string[]): Promise<void> {
  const rules = await fetchRules(account)
  const order = [...ids.map((id) => rules.find((r) => r.id === id)).filter((r): r is GRule => !!r), ...rules.filter((r) => !ids.includes(r.id))]
  // Renumber 1, 2, 3…, changing only the rules whose number is different
  const g = graph(account)
  for (const [i, r] of order.entries()) if (r.sequence !== i + 1) await g.call(`${RULES}/${r.id}`, { method: 'PATCH', body: JSON.stringify({ sequence: i + 1 }) })
}

async function fetchRules(account: Account): Promise<GRule[]> {
  const page = await graph(account).call<{ value: GRule[] }>(RULES)
  return [...page.value].sort((a, b) => a.sequence - b.sequence)
}

export function isDenied(e: unknown): boolean {
  const err = e as { status?: number; message?: string }
  return err.status === 403 || /AccessDenied|Access is denied|ErrorAccessDenied/i.test(err.message ?? '')
}

// ---- Graph <-> Letterwing ----

const IMPORTANCE: Importance[] = ['low', 'normal', 'high']
/** "At least N KB" is a size range up to this (Exchange's sizes are 32-bit KB) */
const MAX_KB = 2_147_483_647

const isSet = (v: unknown): boolean => v !== null && v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0) && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0)
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const addrs = (v: unknown): string[] => (Array.isArray(v) ? (v as Addr[]).map((a) => a?.emailAddress?.address).filter((x): x is string => !!x) : [])
/** People in an action: their address, or the name when Outlook kept only that */
const who = (v: unknown): string => (Array.isArray(v) ? (v as Addr[]).map((a) => a?.emailAddress?.address || a?.emailAddress?.name || 'a contact').join(', ') : '')
const list = (v: string[]): string => v.map((x) => `"${x}"`).join(' or ')
const isAddress = (s: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)

/** Plain words for the parts this screen doesn't edit */
const CONDITION_WORDS: Record<string, (v: unknown) => string> = {
  bodyContains: (v) => `Body contains ${list(strings(v))}`,
  headerContains: (v) => `Message header contains ${list(strings(v))}`,
  sentToMe: () => "I'm on the To line",
  sentOnlyToMe: () => "I'm the only recipient",
  sentCcMe: () => "I'm on the Cc line",
  sentToOrCcMe: () => "I'm on the To or Cc line",
  notSentToMe: () => "I'm not on the To line",
  importance: (v) => `Importance is ${v}`,
  sensitivity: (v) => `Sensitivity is ${v}`,
  categories: (v) => `Has category ${list(strings(v))}`,
  messageActionFlag: (v) => `Flagged for ${v}`,
  withinSizeRange: (v) => {
    const r = v as { minimumSize?: number; maximumSize?: number }
    return `Size between ${r.minimumSize ?? 0} and ${r.maximumSize ?? '∞'} KB`
  },
  isMeetingRequest: () => 'Is a meeting invitation',
  isMeetingResponse: () => 'Is a meeting response',
  isAutomaticReply: () => 'Is an automatic reply',
  isAutomaticForward: () => 'Is an automatic forward',
  isEncrypted: () => 'Is encrypted',
  isSigned: () => 'Is signed',
  isReadReceipt: () => 'Is a read receipt',
  isNonDeliveryReport: () => 'Is a delivery failure report',
  isVoicemail: () => 'Is a voicemail',
  isApprovalRequest: () => 'Is an approval request',
  isPermissionControlled: () => 'Is permission controlled'
}

function toRule(account: Account, r: GRule): MailRule {
  const c = r.conditions ?? {}
  const a = r.actions ?? {}
  const other: string[] = []
  const folderName = (id: unknown) => (typeof id === 'string' ? (db.getFolder(account.id, id)?.name ?? 'a folder') : 'a folder')

  const pick = (addrKey: string, containsKey: string, words: string, from: Record<string, unknown> = c): string[] => {
    const entries = Array.isArray(from[addrKey]) ? (from[addrKey] as Addr[]) : []
    const exact = addrs(entries)
    const parts = strings(from[containsKey])
    // A contact picked by name with no address (Graph gives only the name): describe it, never drop it
    if (entries.some((e) => !e?.emailAddress?.address)) {
      other.push(`${words} ${entries.map((e) => e?.emailAddress?.address || e?.emailAddress?.name || 'a contact').join(' or ')}`)
      if (parts.length) other.push(`${words} contains ${list(parts)}`)
      return []
    }
    // Both set means both must match on the server: not something this screen can show as one list
    if (exact.length && parts.length) {
      other.push(`${words} ${list(exact)}`, `${words} contains ${list(parts)}`)
      return []
    }
    return exact.length ? exact : parts
  }
  const from = pick('fromAddresses', 'senderContains', 'From')
  const sentTo = pick('sentToAddresses', 'recipientContains', 'Sent to')

  const importance = IMPORTANCE.includes(c.importance as Importance) ? (c.importance as Importance) : null
  const size = (c.withinSizeRange ?? null) as { minimumSize?: number; maximumSize?: number } | null
  const sizeMin = size && size.minimumSize ? size.minimumSize : null
  const sizeMax = size && size.maximumSize && size.maximumSize < MAX_KB ? size.maximumSize : null

  const handled = new Set(['fromAddresses', 'senderContains', 'sentToAddresses', 'recipientContains', 'subjectContains', 'bodyOrSubjectContains', 'hasAttachments', 'importance', 'withinSizeRange'])
  for (const [k, v] of Object.entries(c)) {
    if (handled.has(k) || !isSet(v)) continue
    other.push(CONDITION_WORDS[k]?.(v) ?? `Condition: ${k}`)
  }

  // Except if: sender, subject, subject or body here; anything else Outlook allows is described
  const x = r.exceptions ?? {}
  const exceptFrom = pick('fromAddresses', 'senderContains', 'Except if from', x)
  const handledExceptions = new Set(['fromAddresses', 'senderContains', 'subjectContains', 'bodyOrSubjectContains'])
  for (const [k, v] of Object.entries(x)) {
    if (handledExceptions.has(k) || !isSet(v)) continue
    const said = CONDITION_WORDS[k]?.(v) ?? k
    other.push(`Except if ${said.charAt(0).toLowerCase()}${said.slice(1)}`)
  }

  const handledActions = new Set(['moveToFolder', 'markAsRead', 'delete', 'stopProcessingRules', 'copyToFolder', 'assignCategories', 'markImportance'])
  // Forwarding to contacts picked by name only (no address) can't be shown as a list of addresses
  const forwardTo = addrs(a.forwardTo)
  if (Array.isArray(a.forwardTo) && forwardTo.length === (a.forwardTo as unknown[]).length) handledActions.add('forwardTo')
  const actionWords: Record<string, (v: unknown) => string> = {
    copyToFolder: (v) => `Copy to ${folderName(v)}`,
    forwardTo: (v) => `Forward to ${who(v)}`,
    forwardAsAttachmentTo: (v) => `Forward as an attachment to ${addrs(v).join(', ')}`,
    redirectTo: (v) => `Redirect to ${addrs(v).join(', ')}`,
    assignCategories: (v) => `Add category ${list(strings(v))}`,
    markImportance: (v) => `Mark as ${v} importance`,
    permanentDelete: () => 'Delete permanently'
  }
  for (const [k, v] of Object.entries(a)) {
    if (handledActions.has(k) || !isSet(v)) continue
    other.push(actionWords[k]?.(v) ?? `Action: ${k}`)
  }

  return {
    id: r.id,
    name: r.displayName,
    enabled: r.isEnabled,
    from,
    sentTo,
    subjectContains: strings(c.subjectContains),
    bodyOrSubjectContains: strings(c.bodyOrSubjectContains),
    hasAttachments: c.hasAttachments === true,
    importance,
    sizeMin,
    sizeMax,
    exceptFrom,
    exceptSubject: strings(x.subjectContains),
    exceptBodyOrSubject: strings(x.bodyOrSubjectContains),
    moveTo: typeof a.moveToFolder === 'string' ? a.moveToFolder : null,
    copyTo: typeof a.copyToFolder === 'string' ? a.copyToFolder : null,
    categories: strings(a.assignCategories),
    setImportance: IMPORTANCE.includes(a.markImportance as Importance) ? (a.markImportance as Importance) : null,
    forwardTo: handledActions.has('forwardTo') ? forwardTo : [],
    markRead: a.markAsRead === true,
    delete: a.delete === true,
    stop: a.stopProcessingRules === true,
    other,
    readOnly: !!r.isReadOnly,
    hasError: !!r.hasError
  }
}

/**
 * The Graph body for a rule. Entries that are all whole addresses become an exact-address condition;
 * otherwise "contains" (one condition each, since two different ones would both have to match). Only
 * what's set is sent: Microsoft replaces a rule's conditions and actions as a whole on update (and
 * refuses empty lists), so leaving a part out removes it.
 */
function toGraph(rule: MailRule): Record<string, unknown> {
  const words = (v: string[]) => v.map((x) => x.trim()).filter(Boolean)
  const people = (entries: string[], addrKey: string, containsKey: string): Record<string, unknown> => {
    const clean = words(entries)
    if (!clean.length) return {}
    return clean.every(isAddress) ? { [addrKey]: clean.map((address) => ({ emailAddress: { address } })) } : { [containsKey]: clean }
  }
  const conditions: Record<string, unknown> = {
    ...people(rule.from, 'fromAddresses', 'senderContains'),
    ...people(rule.sentTo, 'sentToAddresses', 'recipientContains')
  }
  const subject = words(rule.subjectContains)
  const any = words(rule.bodyOrSubjectContains)
  if (subject.length) conditions.subjectContains = subject
  if (any.length) conditions.bodyOrSubjectContains = any
  if (rule.hasAttachments) conditions.hasAttachments = true
  if (rule.importance) conditions.importance = rule.importance
  if (rule.sizeMin || rule.sizeMax) conditions.withinSizeRange = { minimumSize: rule.sizeMin ?? 0, maximumSize: rule.sizeMax ?? MAX_KB }

  const exceptions: Record<string, unknown> = { ...people(rule.exceptFrom ?? [], 'fromAddresses', 'senderContains') }
  const exceptSubject = words(rule.exceptSubject ?? [])
  const exceptAny = words(rule.exceptBodyOrSubject ?? [])
  if (exceptSubject.length) exceptions.subjectContains = exceptSubject
  if (exceptAny.length) exceptions.bodyOrSubjectContains = exceptAny

  const actions: Record<string, unknown> = { stopProcessingRules: rule.stop }
  if (rule.moveTo) actions.moveToFolder = rule.moveTo
  if (rule.copyTo) actions.copyToFolder = rule.copyTo
  if (rule.markRead) actions.markAsRead = true
  if (rule.delete) actions.delete = true
  const categories = words(rule.categories ?? [])
  if (categories.length) actions.assignCategories = categories
  if (rule.setImportance) actions.markImportance = rule.setImportance
  const forward = words(rule.forwardTo ?? []).filter(isAddress)
  if (forward.length) actions.forwardTo = forward.map((address) => ({ emailAddress: { address } }))

  // Exceptions go only when there are some: an empty set would be refused like empty lists
  return { displayName: rule.name.trim() || 'Rule', isEnabled: rule.enabled, conditions, ...(Object.keys(exceptions).length ? { exceptions } : {}), actions }
}

// ---- Run a rule now, on mail already in folders ----

/** Folders "All folders" runs on: not Drafts, Deleted Items or Junk, and not where the rule moves or copies mail to */
export function allRunFolders(accountId: string, rule: MailRule): string[] {
  return db
    .listFolders(accountId)
    .filter((f) => !['drafts', 'trash', 'junk'].includes(f.role) && !/^outbox$/i.test(f.name) && f.id !== rule.moveTo && f.id !== rule.copyTo)
    .map((f) => f.id)
}

/** Run a rule on the mail already in these folders (null: all folders). The rule doesn't need to be saved. */
export async function runRule(account: Account, rule: MailRule, folderIds: string[] | null, c = new GraphConnector(account, () => accessToken(account))): Promise<RuleRunResult> {
  if (!supported(account)) throw new Error('Rules run on Microsoft 365 accounts only.')
  const why = cantRun(rule)
  if (why) throw new Error(`This rule can't be run now. ${why}`)
  const trash = db.listFolders(account.id).find((f) => f.role === 'trash')?.id ?? 'deleteditems'
  const to = rule.delete ? trash : rule.moveTo
  const folders = (folderIds ?? allRunFolders(account.id, rule)).filter((id) => id !== to && id !== rule.copyTo)
  const withBody = [...rule.bodyOrSubjectContains, ...(rule.exceptBodyOrSubject ?? [])].some((x) => x.trim())
  const withSize = !!(rule.sizeMin || rule.sizeMax)
  const categories = (rule.categories ?? []).map((x) => x.trim()).filter(Boolean)
  let checked = 0
  let matched = 0
  for (const folderId of folders) {
    const found = (await c.ruleCandidates(folderId, withBody, withSize)).filter((m) => (checked++, matchesForRun(rule, m)))
    matched += found.length
    if (!found.length) continue
    // Only what would change: categories it hasn't got yet, a different importance
    const patch = found.flatMap((m) => {
      const body: Record<string, unknown> = {}
      const missing = categories.filter((x) => !m.categories.some((have) => have.toLowerCase() === x.toLowerCase()))
      if (missing.length) body.categories = [...m.categories, ...missing]
      if (rule.setImportance && m.importance !== rule.setImportance) body.importance = rule.setImportance
      return Object.keys(body).length ? [{ id: m.id, body }] : []
    })
    await c.applyRule({ read: rule.markRead ? found.filter((m) => !m.isRead).map((m) => m.id) : [], move: to ? found.map((m) => m.id) : [] }, to, {
      ...(rule.copyTo && rule.copyTo !== folderId ? { copy: { ids: found.map((m) => m.id), to: rule.copyTo } } : {}),
      patch
    })
    // Mail history: one line per message, the main thing the rule did and the rest beside it
    const patched = new Map(patch.map((p) => [p.id, p.body]))
    activity.record(
      found.map((f) => {
        const extra = [
          ...(rule.markRead && !f.isRead ? ['marked read'] : []),
          ...(rule.copyTo && rule.copyTo !== folderId && to ? [`copied to ${db.getFolder(account.id, rule.copyTo)?.name ?? 'a folder'}`] : []),
          ...(patched.get(f.id)?.categories ? [`categories: ${categories.join(', ')}`] : []),
          ...(patched.get(f.id)?.importance ? [`importance ${rule.setImportance}`] : [])
        ]
        const action = to
          ? activity.moveAction(account.id, to)
          : rule.copyTo && rule.copyTo !== folderId
            ? 'copy'
            : rule.markRead && !f.isRead
              ? 'read'
              : patched.get(f.id)?.categories
                ? 'categorise'
                : 'importance'
        const m = { accountId: account.id, folderId, key: f.id, messageId: f.messageId ?? '', subject: f.subject, from: f.from }
        return { m, action, to: to ?? (action === 'copy' ? rule.copyTo : null), cause: `rule:${rule.name}`, ...(extra.length ? { detail: extra.join(' · ') } : {}) }
      })
    )
  }
  return { folders: folders.length, checked, matched }
}

export const forTesting = { toRule, toGraph, keepAlerts, changeAlert }
