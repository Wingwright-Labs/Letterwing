import type { Account, Signature } from './types'

/**
 * An account's signatures: its named list and which one new mail and replies start with. Accounts set up before
 * 0.1.46 had one signature and an optional separate one for replies; those read as a list of one or two.
 */
export function signaturesOf(a: Account): { list: Signature[]; forNew: string; forReplies: string } {
  if (a.signatures) {
    const has = (id: string | undefined) => (id && a.signatures!.some((s) => s.id === id) ? id : '')
    return { list: a.signatures, forNew: has(a.signatureForNew), forReplies: has(a.signatureForReplies) }
  }
  const list: Signature[] = []
  if (a.signature) list.push({ id: 'main', name: 'Signature', html: a.signature })
  if (a.replySignature !== undefined) list.push({ id: 'reply', name: 'For replies', html: a.replySignature })
  const forNew = a.signature ? 'main' : ''
  const forReplies = !a.signatureOnReplies ? '' : a.replySignature !== undefined ? 'reply' : forNew
  return { list, forNew, forReplies }
}

/** The signature a new mail or a reply starts with, or undefined for none */
export function signatureFor(a: Account, kind: 'new' | 'reply'): string | undefined {
  const { list, forNew, forReplies } = signaturesOf(a)
  const id = kind === 'new' ? forNew : forReplies
  return list.find((s) => s.id === id)?.html || undefined
}

/**
 * The account fields to save after changing signatures. The old fields are kept in step too, so a copy that goes
 * back to an older version still has the signatures it knows about.
 */
export function signaturePatch(list: Signature[], forNew: string, forReplies: string): Partial<Account> {
  const html = (id: string) => list.find((s) => s.id === id)?.html
  return {
    signatures: list,
    signatureForNew: forNew,
    signatureForReplies: forReplies,
    signature: html(forNew) ?? '',
    signatureOnReplies: !!forReplies,
    replySignature: forReplies && forReplies !== forNew ? html(forReplies) : undefined
  }
}
