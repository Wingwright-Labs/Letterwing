import type { MailRule, MessageSummary } from './types'

/**
 * Whether mail that landed in a rule's folder is that rule's, for its alert. Checked from what the message list knows:
 * sender, subject and attachments. "Sent to" and "subject or body" aren't checked (Cc and the whole body aren't known
 * here), so a rule's own mail is never missed.
 */
export function ruleMatches(rule: Pick<MailRule, 'from' | 'subjectContains' | 'hasAttachments'>, m: Pick<MessageSummary, 'from' | 'subject' | 'preview' | 'hasAttachments'>): boolean {
  const has = (text: string, parts: string[]) => parts.some((p) => text.toLowerCase().includes(p.toLowerCase()))
  if (rule.from.length && !has(`${m.from?.address ?? ''} ${m.from?.name ?? ''}`, rule.from)) return false
  if (rule.subjectContains.length && !has(m.subject, rule.subjectContains)) return false
  if (rule.hasAttachments && !m.hasAttachments) return false
  return true
}

/** A message as a mail rule sees it (To and Cc together in `to`) */
export interface RuleCandidate {
  id: string
  subject: string
  from: { address: string; name: string }
  to: { address: string; name: string }[]
  hasAttachments: boolean
  isRead: boolean
  body: string
}

const isAddress = (s: string): boolean => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)

/** Why this rule can't be run here, or null when it can */
export function cantRun(rule: MailRule): string | null {
  if (rule.other.length) return "It has parts made in Outlook that Letterwing can't check, so it can only run on new mail."
  const has = (v: string[]) => v.some((x) => x.trim())
  if (!has(rule.from) && !has(rule.sentTo) && !has(rule.subjectContains) && !has(rule.bodyOrSubjectContains) && !rule.hasAttachments)
    return 'It has no conditions, so it would act on every message.'
  if (!rule.moveTo && !rule.delete && !rule.markRead) return "It doesn't move, delete or mark mail, so there's nothing to run."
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
  return (
    people(rule.from, [m.from]) &&
    people(rule.sentTo, m.to) &&
    contains(rule.subjectContains, m.subject) &&
    contains(rule.bodyOrSubjectContains, `${m.subject}\n${m.body}`) &&
    (!rule.hasAttachments || m.hasAttachments)
  )
}
