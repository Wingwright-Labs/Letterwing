import type { Importance, MailRule, MessageSummary } from './types'

/**
 * Whether mail that landed in a rule's folder is that rule's, for its alert. Checked from what the message list knows:
 * sender, subject and attachments. "Sent to" and "subject or body" aren't checked (Cc and the whole body aren't known
 * here), so a rule's own mail is never missed.
 */
export function ruleMatches(
  rule: Pick<MailRule, 'from' | 'subjectContains' | 'hasAttachments' | 'exceptFrom' | 'exceptSubject'>,
  m: Pick<MessageSummary, 'from' | 'subject' | 'preview' | 'hasAttachments'>
): boolean {
  const has = (text: string, parts: string[]) => parts.some((p) => p.trim() && text.toLowerCase().includes(p.trim().toLowerCase()))
  const sender = `${m.from?.address ?? ''} ${m.from?.name ?? ''}`
  if (rule.from.length && !has(sender, rule.from)) return false
  if (rule.subjectContains.length && !has(m.subject, rule.subjectContains)) return false
  if (rule.hasAttachments && !m.hasAttachments) return false
  // Exceptions that are known from the list (sender, subject) rule mail out
  if (has(sender, rule.exceptFrom ?? []) || has(m.subject, rule.exceptSubject ?? [])) return false
  return true
}

/** A message as a mail rule sees it (To and Cc together in `to`) */
export interface RuleCandidate {
  id: string
  /** The Message-ID header, for Mail history */
  messageId?: string
  subject: string
  from: { address: string; name: string }
  to: { address: string; name: string }[]
  hasAttachments: boolean
  isRead: boolean
  body: string
  importance: Importance
  /** Bytes; 0 when it wasn't asked for */
  size: number
  categories: string[]
}

const isAddress = (s: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)

/** Why this rule can't be run here, or null when it can */
export function cantRun(rule: MailRule): string | null {
  if (rule.other.length) return "It has parts made in Outlook that Letterwing can't check, so it can only run on new mail."
  const has = (v: string[] | undefined) => (v ?? []).some((x) => x.trim())
  if (has(rule.forwardTo)) return 'It forwards mail, and forwarding a whole folder of old mail is rarely wanted: it forwards new mail only.'
  if (
    !has(rule.from) &&
    !has(rule.sentTo) &&
    !has(rule.subjectContains) &&
    !has(rule.bodyOrSubjectContains) &&
    !rule.hasAttachments &&
    !rule.importance &&
    !rule.sizeMin &&
    !rule.sizeMax
  )
    return 'It has no conditions, so it would act on every message.'
  if (!rule.moveTo && !rule.delete && !rule.markRead && !rule.copyTo && !has(rule.categories) && !rule.setImportance)
    return "It doesn't move, copy, delete, mark or categorise mail, so there's nothing to run."
  return null
}

/**
 * Whether a message matches for Run now, strictly, the way Exchange checks: every kind of condition set must match, any entry of one
 * kind will do. Entries that are all whole addresses are exact; otherwise "contains" (as toGraph saves them).
 */
export function matchesForRun(rule: MailRule, m: RuleCandidate): boolean {
  const words = (v: string[]) => v.map((x) => x.trim().toLowerCase()).filter(Boolean)
  const people = (entries: string[], who: RuleCandidate['from'][]): boolean => {
    const want = words(entries)
    if (!want.length) return true
    if (want.every(isAddress)) return who.some((p) => want.includes(p.address.toLowerCase()))
    return who.some((p) => {
      const text = `${p.name} <${p.address}>`.toLowerCase()
      return want.some((w) => text.includes(w))
    })
  }
  const contains = (entries: string[], text: string) => {
    const want = words(entries)
    return !want.length || want.some((w) => text.toLowerCase().includes(w))
  }
  // An exception is one entry list that matches when any of its entries does (empty: never)
  const excepted = (entries: string[] | undefined, test: (e: string[]) => boolean) => words(entries ?? []).length > 0 && test(entries ?? [])
  const kb = m.size / 1024
  return (
    people(rule.from, [m.from]) &&
    people(rule.sentTo, m.to) &&
    contains(rule.subjectContains, m.subject) &&
    contains(rule.bodyOrSubjectContains, `${m.subject}\n${m.body}`) &&
    (!rule.hasAttachments || m.hasAttachments) &&
    (!rule.importance || m.importance === rule.importance) &&
    (!rule.sizeMin || kb >= rule.sizeMin) &&
    (!rule.sizeMax || kb <= rule.sizeMax) &&
    !excepted(rule.exceptFrom, (e) => people(e, [m.from])) &&
    !excepted(rule.exceptSubject, (e) => contains(e, m.subject)) &&
    !excepted(rule.exceptBodyOrSubject, (e) => contains(e, `${m.subject}\n${m.body}`))
  )
}
