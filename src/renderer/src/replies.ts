import { signatureFor } from '@shared/signatures'
import { inertHtml } from './inert'
import { inlineStyleRules } from './mailHtml'
import type { Account, Address, MailtoRequest, MessageBody, MessageSummary, Outgoing } from '@shared/types'
import { whoFull } from './format'

export type ReplyKind = 'reply' | 'replyAll' | 'forward' | 'resend'

/** No spelling underlines in a signature (names, addresses, disclaimers), as in Outlook */
const SIGNATURE = (html: string) => `<div class="ink-signature" spellcheck="false">${html}</div>`

/** A blank message from an account, with its signature */
export function newMessage(account: Account, to: Address[] = []): Outgoing {
  return {
    accountId: account.id,
    to,
    cc: [],
    bcc: [],
    subject: '',
    html: `<div><br></div>${signatureFor(account, 'new') ? SIGNATURE(signatureFor(account, 'new')!) : ''}`,
    attachments: []
  }
}

/** A new message from a mail link (mailto:): its addresses, subject and text, then the signature */
export function messageFromLink(account: Account, link: MailtoRequest): Outgoing {
  const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  const text = link.body
    ? link.body
        .split(/\r?\n/)
        .map((line) => `<div>${line ? esc(line) : '<br>'}</div>`)
        .join('')
    : '<div><br></div>'
  return { ...newMessage(account, link.to), cc: link.cc, bcc: link.bcc, subject: link.subject, html: text + (signatureFor(account, 'new') ? SIGNATURE(signatureFor(account, 'new')!) : '') }
}

/**
 * A reply or forward in the usual business format: "RE:"/"FW:" subject, your text on top, then a
 * From/Sent/To/Subject block and the original message.
 */
export function buildReply(kind: ReplyKind, m: MessageSummary, body: MessageBody, account: Account): Outgoing {
  if (kind === 'resend') return buildResend(m, body, account)
  const me = account.email.toLowerCase()
  const notMe = (a: Address) => a.address.toLowerCase() !== me
  const unique = (list: Address[]) => list.filter((a, i) => list.findIndex((b) => b.address.toLowerCase() === a.address.toLowerCase()) === i)
  const sender = body.replyTo.length ? body.replyTo : m.from ? [m.from] : []
  // Replying to your own sent message goes back to the people you sent it to
  const fromMe = !!m.from && !notMe(m.from)

  let to: Address[] = []
  let cc: Address[] = []
  if (kind === 'reply') to = fromMe ? m.to : sender
  if (kind === 'replyAll') {
    to = unique(fromMe ? m.to : [...sender, ...m.to.filter(notMe)])
    cc = unique(body.cc.filter(notMe)).filter((a) => !to.some((t) => t.address.toLowerCase() === a.address.toLowerCase()))
  }

  // RE: on replies unless already there; FW: on forwards unless already there ("RE: FW: x" is normal)
  const already = kind === 'forward' ? /^(fw|fwd|wg)\s*:/i : /^(re|aw)\s*:/i
  const subject = already.test(m.subject) ? m.subject : (kind === 'forward' ? 'FW: ' : 'RE: ') + m.subject

  const header = `<div class="ink-reply-header"><hr tabindex="-1" style="display:inline-block;width:98%">
<p><b>From:</b> ${esc(m.from ? whoFull(m.from) : '')}<br>
<b>Sent:</b> ${esc(new Date(m.date).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' }))}<br>
<b>To:</b> ${esc(m.to.map(whoFull).join('; '))}<br>${body.cc.length ? `<b>Cc:</b> ${esc(body.cc.map(whoFull).join('; '))}<br>` : ''}
<b>Subject:</b> ${esc(m.subject)}</p></div>`

  const own = replySignature(account)
  const signature = own ? SIGNATURE(own) : ''
  return {
    accountId: account.id,
    to,
    cc,
    bcc: [],
    subject,
    html: `<div><br></div>${signature}${header}<div class="ink-quoted">${quoteHtml(body)}</div>`,
    attachments:
      kind === 'forward'
        ? body.attachments
            .filter((a) => !a.inline)
            .map((a) => ({ id: crypto.randomUUID(), filename: a.filename, contentType: a.contentType, size: a.size, source: { kind: 'message' as const, key: m.key, attachmentId: a.id } }))
        : [],
    inReplyTo: kind === 'forward' ? undefined : { key: m.key, messageId: body.messageId, references: body.references },
    answering: { key: m.key, kind: kind === 'forward' ? 'forward' : 'reply' }
  }
}

/**
 * Resend: the message again as a new one, ready to change before sending: same recipients, subject, text and
 * attachments, no quote block. Usually for something you sent (it bounced, or someone needs it again).
 */
export function buildResend(m: MessageSummary, body: MessageBody, account: Account): Outgoing {
  return {
    accountId: account.id,
    to: m.to,
    cc: body.cc,
    bcc: [],
    subject: m.subject,
    html: quoteHtml(body),
    attachments: body.attachments
      .filter((a) => !a.inline)
      .map((a) => ({ id: crypto.randomUUID(), filename: a.filename, contentType: a.contentType, size: a.size, source: { kind: 'message' as const, key: m.key, attachmentId: a.id } }))
  }
}

/**
 * The original message, safe to put in the editor: no scripts or <style> blocks (they'd restyle
 * the whole app), and nothing that loads from the network while you type (see inert.ts).
 */
export function quoteHtml(body: MessageBody): string {
  return inertHtml(body.html ? inlineStyleRules(body.html) : `<p>${esc(body.text ?? '').replace(/\n/g, '<br>')}</p>`)
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

/** Swap the signature block when the From account changes */
export function swapSignature(html: string, signature: string | undefined): string {
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, 'text/html')
  const root = doc.getElementById('root')!
  const existing = root.querySelector('.ink-signature')
  if (existing) {
    if (signature) existing.innerHTML = signature
    else existing.remove()
  } else if (signature) {
    const first = root.querySelector('.ink-reply-header')
    const div = doc.createElement('div')
    div.className = 'ink-signature'
    div.spellcheck = false
    div.innerHTML = signature
    root.insertBefore(div, first)
  }
  return root.innerHTML
}

/** The signature for replies and forwards: none, the new-mail one, or its own */
export function replySignature(account: Account): string | undefined {
  return signatureFor(account, 'reply')
}
