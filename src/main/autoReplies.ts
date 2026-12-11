import type { Account, AutoReplies, AutoRepliesResult } from '@shared/types'
import { adminConsentUrl, NeedsApprovalError } from './oauth'
import { graph, isDenied } from './rules'

/**
 * Microsoft 365 automatic replies (out of office), kept on the server: they answer while Letterwing is closed.
 * Same optional permission as rules (MailboxSettings.ReadWrite).
 */

const URL = '/me/mailboxSettings/automaticRepliesSetting'

interface GSetting {
  status: 'disabled' | 'alwaysEnabled' | 'scheduled'
  externalAudience: 'none' | 'contactsOnly' | 'all'
  scheduledStartDateTime?: { dateTime: string; timeZone: string }
  scheduledEndDateTime?: { dateTime: string; timeZone: string }
  internalReplyMessage?: string
  externalReplyMessage?: string
}

/** Graph's "dateTime + timeZone" (UTC here, as we ask for it) to ms */
const fromGraph = (d?: { dateTime: string; timeZone: string }): number | null => (d?.dateTime ? Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(d.dateTime) ? d.dateTime : `${d.dateTime}Z`) : null)
const toGraph = (ms: number) => ({ dateTime: new Date(ms).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })

export function fromSetting(s: GSetting): AutoReplies {
  return {
    status: s.status,
    start: fromGraph(s.scheduledStartDateTime),
    end: fromGraph(s.scheduledEndDateTime),
    internal: s.internalReplyMessage ?? '',
    external: s.externalReplyMessage ?? '',
    audience: s.externalAudience
  }
}

export function toSetting(a: AutoReplies): GSetting {
  return {
    status: a.status,
    externalAudience: a.audience,
    internalReplyMessage: a.internal,
    externalReplyMessage: a.audience === 'none' ? '' : a.external,
    ...(a.status === 'scheduled' && a.start && a.end ? { scheduledStartDateTime: toGraph(a.start), scheduledEndDateTime: toGraph(a.end) } : {})
  }
}

export async function getAutoReplies(account: Account): Promise<AutoRepliesResult> {
  if (account.kind !== 'microsoft') return { state: 'unsupported' }
  try {
    // Ask for UTC so the times come back unambiguous
    const s = await graph(account).call<GSetting>(URL, { headers: { Prefer: 'outlook.timezone="UTC"' } })
    return { state: 'ok', replies: fromSetting(s) }
  } catch (e) {
    if (e instanceof NeedsApprovalError || isDenied(e)) return { state: 'needsApproval', adminLink: adminConsentUrl(account) }
    throw e
  }
}

export async function setAutoReplies(account: Account, replies: AutoReplies): Promise<void> {
  if (replies.status === 'scheduled' && (!replies.start || !replies.end || replies.end <= replies.start)) throw new Error('Choose when the automatic replies start and end (the end after the start).')
  await graph(account).call(URL.replace('/automaticRepliesSetting', ''), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ automaticRepliesSetting: toSetting(replies) })
  })
}
