import type { Contact } from '@shared/types'

/**
 * @mentions in the message editor, as Outlook does them: type @ and a few letters, pick a person, and their
 * name goes into the text as a link to their address (and they're added to To). The link carries an id starting
 * "OWAAM", the form Outlook writes, so Microsoft 365 can show them they were mentioned.
 */

/** What's typed after an @ at the caret ("@Ret" → "Ret"), or null when the caret isn't in a mention */
export function mentionQuery(before: string): string | null {
  // The @ starts a word (so jo@example.com isn't a mention) and nothing after it ends the name yet
  const m = /(?:^|[\s ([{"'])@([^\s @<>()",;:]{0,40})$/.exec(before)
  return m ? m[1] : null
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** How a person is named in a mention: their name, else the part of the address before the @ */
export const mentionName = (c: Contact): string => c.name.trim() || c.address.split('@')[0]

/** The mention as it goes into the mail */
export function mentionHtml(c: Contact, id = crypto.randomUUID().replace(/-/g, '').toUpperCase()): string {
  return `<a id="OWAAM${id}" class="lw-mention" href="mailto:${esc(c.address)}" style="text-decoration:none">@${esc(mentionName(c))}</a>`
}

/** People to offer: those already on the mail first, then contacts, without repeats */
export function mentionChoices(query: string, onMail: Contact[], contacts: Contact[], max = 8): Contact[] {
  const q = query.toLowerCase()
  const matches = (c: Contact) => !q || c.address.toLowerCase().startsWith(q) || c.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || c.name.toLowerCase().startsWith(q)
  const seen = new Set<string>()
  const out: Contact[] = []
  for (const c of [...onMail.filter(matches), ...contacts]) {
    const key = c.address.toLowerCase()
    if (!c.address || seen.has(key)) continue
    seen.add(key)
    out.push(c)
    if (out.length === max) break
  }
  return out
}

/** A mention link in the editor (made here or by Outlook) */
export const isMention = (n: Node | null | undefined): n is HTMLAnchorElement =>
  !!n && n instanceof HTMLAnchorElement && (n.classList.contains('lw-mention') || /^OWAAM/i.test(n.id))

/** Parts of the editor that aren't your own words: no mentions there */
const NOT_MINE = '.ink-quoted, .ink-reply-header, .ink-signature, a'

/** The "@query" being typed at the caret in the editor, if any */
export function typedMention(root: HTMLElement): { query: string; range: Range } | null {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return null
  const node = sel.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node) || node.parentElement?.closest(NOT_MINE)) return null
  const offset = sel.anchorOffset
  const query = mentionQuery((node as Text).data.slice(0, offset))
  if (query === null) return null
  const range = document.createRange()
  range.setStart(node, offset - query.length - 1)
  range.setEnd(node, offset)
  return { query, range }
}

/** Puts the mention where "@query" was typed, with a space after it, and the caret after that */
export function insertMention(range: Range, c: Contact): void {
  const holder = document.createElement('div')
  holder.innerHTML = mentionHtml(c)
  const link = holder.firstChild!
  const space = document.createTextNode(' ')
  range.deleteContents()
  range.insertNode(space)
  range.insertNode(link)
  const sel = window.getSelection()
  const after = document.createRange()
  after.setStart(space, 1)
  after.collapse(true)
  sel?.removeAllRanges()
  sel?.addRange(after)
}

/** The mention the caret is in or just after (Backspace takes it out whole, as in Outlook) */
export function mentionBeforeCaret(root: HTMLElement): HTMLAnchorElement | null {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return null
  const node = sel.anchorNode
  if (!node || !root.contains(node)) return null
  const inside = (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element))?.closest('a')
  if (isMention(inside)) return inside
  const offset = sel.anchorOffset
  if (node.nodeType === Node.TEXT_NODE) return offset === 0 && isMention(node.previousSibling) ? node.previousSibling : null
  const prev = node.childNodes[offset - 1]
  return isMention(prev) ? prev : null
}
