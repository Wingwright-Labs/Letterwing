import { parseListUnsubscribe } from '@shared/unsubscribe'
import type { AddressObject, ParsedMail } from 'mailparser'
import type { Address, Invite, MessageBody, SmimeInfo } from '@shared/types'
import { parseInvite } from '../ical'
import { unfold } from '../security'

/** Inline pictures bigger than this stay attachments instead of being embedded in the page */
const MAX_INLINE = 5 * 1024 * 1024

/**
 * A parsed MIME message as the reader shows it (everything but its key). IMAP messages always come this way;
 * Microsoft 365 ones when they're signed or encrypted (S/MIME), since Graph's own view can't show those.
 */
export function bodyFromParsed(p: ParsedMail, accountEmail: string, smime?: SmimeInfo): Omit<MessageBody, 'key'> {
  if (smime?.locked)
    return { html: null, text: smime.locked, cc: flatten(p.cc), attachments: [], hasRemoteContent: false, messageId: p.messageId ?? '', references: [], replyTo: flatten(p.replyTo), smime }
  let html = typeof p.html === 'string' ? p.html : null
  const embedded = new Set<number>()
  // Inline images (cid:) become data: URIs so the sandboxed viewer can show them
  if (html)
    p.attachments.forEach((a, i) => {
      if (!a.cid || a.size > MAX_INLINE) return
      const re = new RegExp(`cid:${a.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi')
      if (!re.test(html!)) return
      html = html!.replace(re, `data:${a.contentType};base64,${a.content.toString('base64')}`)
      embedded.add(i)
    })
  // Meeting invitations, updates and cancellations carry a text/calendar part
  let invite: Invite | undefined
  const calIndex = p.attachments.findIndex((a) => a.contentType === 'text/calendar' || /\.ics$/i.test(a.filename ?? ''))
  if (calIndex >= 0) {
    try {
      invite = parseInvite(p.attachments[calIndex].content.toString('utf8'), accountEmail) ?? undefined
      if (invite) embedded.add(calIndex) // shown as the invite card, not as a file
    } catch {
      // Not a calendar we can read: leave it as a plain attachment
    }
  }
  return {
    ...(invite ? { invite } : {}),
    html,
    text: p.text ?? null,
    cc: flatten(p.cc),
    attachments: p.attachments.map((a, i) => ({
      id: String(i),
      filename: a.filename ?? `attachment-${i + 1}`,
      contentType: a.contentType,
      size: a.size,
      inline: embedded.has(i)
    })),
    hasRemoteContent: !!html && /\b(src|background)\s*=\s*["']?https?:/i.test(html),
    messageId: p.messageId ?? '',
    references: typeof p.references === 'string' ? [p.references] : (p.references ?? []),
    replyTo: flatten(p.replyTo),
    authResults: p.headerLines.filter((h) => h.key === 'authentication-results').map((h) => unfold(h.line.slice(h.line.indexOf(':') + 1))),
    unsubscribe: parseListUnsubscribe(header(p.headerLines, 'list-unsubscribe'), header(p.headerLines, 'list-unsubscribe-post')),
    ...(smime ? { smime } : {})
  }
}

export function flatten(a: AddressObject | AddressObject[] | undefined): Address[] {
  if (!a) return []
  return (Array.isArray(a) ? a : [a]).flatMap((o) => o.value.map((v) => ({ name: v.name, address: v.address ?? '' })))
}

/** One header's value from mailparser's raw header lines */
export function header(lines: readonly { key: string; line: string }[], key: string): string | undefined {
  const h = lines.find((x) => x.key === key)
  return h ? unfold(h.line.slice(h.line.indexOf(':') + 1)).trim() : undefined
}
