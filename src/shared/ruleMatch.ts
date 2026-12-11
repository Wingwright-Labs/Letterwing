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
