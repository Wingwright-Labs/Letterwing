import { wrapEmoji } from './mailHtml'
import DOMPurify from 'dompurify'

/**
 * Mail HTML that goes into the message editor (quoted replies and forwards, drafts from the server, signatures)
 * made inert: no scripts, and nothing that fetches from the network while you write. A remote picture would tell
 * the sender you replied (and a \\\\server or //server address can make Windows try to sign in to that server).
 *
 * Anything that would load is parked in a data-ink-* attribute and put back by `restoreRemote` when the mail
 * leaves the editor, so recipients still get the pictures.
 */
const purifier = DOMPurify(window)

/** Leaves the editor as is: pictures already inside the message */
const LOCAL = /^\s*(data:|cid:|blob:)/i

purifier.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof Element)) return
  const park = (attr: string) => {
    const v = node.getAttribute(attr)
    if (v === null) return
    node.removeAttribute(attr)
    if (attr === 'src' && LOCAL.test(v)) return node.setAttribute('src', v)
    node.setAttribute(`data-ink-${attr}`, v.trim())
  }
  park('src')
  park('srcset')
  park('background')
  const style = node.getAttribute('style')
  if (style && /url\s*\(|image-set\s*\(|@import/i.test(style)) {
    node.setAttribute('data-ink-style', style)
    node.setAttribute('style', style.replace(/(url|image-set)\s*\((?:[^()]|\([^)]*\))*\)/gi, 'none').replace(/@import[^;]*;?/gi, ''))
  }
})

const CONFIG = {
  // Tags that load or run something, or restyle the whole window
  FORBID_TAGS: ['style', 'link', 'meta', 'base', 'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'video', 'audio', 'source', 'track', 'svg', 'math', 'form', 'input', 'button', 'textarea', 'select'],
  FORBID_ATTR: ['contenteditable', 'poster', 'ping', 'formaction', 'xlink:href'],
  ADD_ATTR: ['target']
}

export function inertHtml(html: string): string {
  // Emoji marked so the dark editor can show them in their real colours where it flips the colours (signature, quote)
  return wrapEmoji(purifier.sanitize(html, CONFIG) as string)
}

/** The editor's HTML as it should be sent or saved: parked pictures and backgrounds put back */
export function restoreRemote(html: string): string {
  if (!/data-ink-(src|srcset|background|style)=|lw-emoji/i.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  // The emoji marks are for the screen only
  for (const el of doc.body.querySelectorAll('span.lw-emoji')) el.replaceWith(...el.childNodes)
  for (const el of doc.body.querySelectorAll('[data-ink-src], [data-ink-srcset], [data-ink-background], [data-ink-style]')) {
    for (const attr of ['src', 'srcset', 'background', 'style']) {
      const v = el.getAttribute(`data-ink-${attr}`)
      if (v === null) continue
      el.setAttribute(attr, v)
      el.removeAttribute(`data-ink-${attr}`)
    }
  }
  return doc.body.innerHTML
}
