import DOMPurify from 'dompurify'
import type { MessageBody } from '@shared/types'

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

/**
 * Style sheets without the <!-- --> wrapped round them, which CSS ignores anyway. Outlook wraps all of its styles
 * that way, and the sanitiser drops any style that contains markup, so Outlook mail lost p.MsoNormal {margin:0}
 * and showed a gap under every line.
 */
export function uncommentStyles(html: string): string {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, open: string, css: string, close: string) => open + css.replace(/<!--|-->/g, '') + close)
}

/** What a quoted mail keeps from its own style sheet: spacing and type, so lines sit as they did */
const KEPT = ['margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'line-height', 'font-size', 'font-family']

/**
 * The spacing and type a mail's <style> blocks give, written onto the elements themselves. The editor (and the
 * mail you send) can't keep <style> blocks, and without Outlook's p.MsoNormal {margin:0} every line of a
 * quoted Outlook mail got a blank line under it. Style already on an element wins, as it would in the mail.
 */
export function inlineStyleRules(html: string): string {
  if (!/<style\b/i.test(html)) return html
  const doc = new DOMParser().parseFromString(uncommentStyles(html), 'text/html')
  const own = new Map<HTMLElement, Set<string>>()
  for (const block of doc.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet()
    try {
      sheet.replaceSync(block.textContent ?? '')
    } catch {
      continue
    }
    for (const rule of Array.from(sheet.cssRules)) {
      // Plain rules only: not @media (phone layouts), @font-face or @page
      if (!(rule instanceof CSSStyleRule)) continue
      let found: NodeListOf<Element>
      try {
        found = doc.body.querySelectorAll(rule.selectorText)
      } catch {
        continue
      }
      for (const el of Array.from(found)) {
        if (!(el instanceof HTMLElement)) continue
        let mine = own.get(el)
        if (!mine) own.set(el, (mine = new Set(Array.from(el.style))))
        for (const prop of KEPT) {
          const value = rule.style.getPropertyValue(prop)
          if (value && !mine.has(prop)) el.style.setProperty(prop, value)
        }
      }
    }
  }
  return doc.body.innerHTML
}

/** A message body made safe to show or print: no scripts or forms; <style> kept since newsletters need it */
export function cleanBody(body: MessageBody): string {
  return body.html
    ? DOMPurify.sanitize(uncommentStyles(body.html), { FORCE_BODY: true, ADD_TAGS: ['style'], FORBID_TAGS: ['form', 'input', 'button'], ADD_ATTR: ['target'] })
    : `<pre class="plain">${escapeHtml(body.text ?? '')}</pre>`
}

/** Messages whose web images were loaded by request; printing them includes those images too */
export const imagesAllowed = new Set<string>()

/** The colours an email is drawn in when it follows the theme; null means exactly as the sender made it */
export interface MailLook {
  dark: boolean
  bg: string
  text: string
  link: string
  muted: string
  border: string
}

/**
 * Does the email set its own colours (newsletters, receipts, most mail from business software)?
 * Those can't simply be given a dark background: their own dark text would vanish. They get inverted instead.
 */
const OWN_COLOURS = /\bbgcolor\s*=|\bbackground(-color)?\s*:|(^|[\s;"'{])color\s*:|<font[^>]+\bcolor\s*=|\btext\s*=\s*["']?#/i

export function hasOwnColours(html: string | null): boolean {
  return !!html && OWN_COLOURS.test(html)
}

/** The colour that becomes `css` after invert(1) hue-rotate(180deg), near enough: so an inverted email sits on the theme's background */
export function preInverted(css: string): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim())?.[1]
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(css.trim())
  let c: number[] | null = null
  if (hex) c = (hex.length === 3 ? hex.split('').map((h) => h + h) : hex.match(/../g)!).map((h) => parseInt(h, 16))
  else if (rgb) c = rgb.slice(1, 4).map(Number)
  if (!c) return '#ffffff'
  // invert, then swap the hue back by mirroring each channel around the grey of the colour
  const inv = c.map((v) => 255 - v)
  const grey = (inv[0] + inv[1] + inv[2]) / 3
  return `rgb(${inv.map((v) => Math.round(Math.max(0, Math.min(255, 2 * grey - v)))).join(', ')})`
}

/**
 * Elements with a plain white background of their own (a signature's table, a white box in a mail). Flipped for
 * dark mode they'd turn black and sit as a black box on the theme's background, so they show that background.
 */
export const WHITE_BACKGROUNDS = [
  "[bgcolor='#ffffff' i]",
  "[bgcolor='#fff' i]",
  "[bgcolor='white' i]",
  ...['background-color', 'background'].flatMap((p) =>
    ['rgb(255, 255, 255)', 'rgb(255,255,255)', '#ffffff', '#fff', 'white'].flatMap((v) => [`[style*='${p}: ${v}' i]`, `[style*='${p}:${v}' i]`])
  )
].join(', ')

/** CSS that makes an email follow the theme, given what kind of email it is */
export function lookCss(look: MailLook | null, html: string | null): string {
  if (!look) return ''
  const plain = `
  body { background: ${look.bg}; color: ${look.text}; }
  a { color: ${look.link}; }
  blockquote { color: ${look.muted}; border-left-color: ${look.border}; }`
  if (!hasOwnColours(html)) return plain
  // Designed emails: dark mode flips them (pictures flipped back so they keep their real colours); light mode leaves them alone
  if (!look.dark) return ''
  return `
  html { filter: invert(1) hue-rotate(180deg); background: ${preInverted(look.bg)}; }
  body { background: transparent; }
  :is(${WHITE_BACKGROUNDS}) { background-color: transparent !important; }
  img, video, picture, canvas, svg, [style*='background-image'], [background], .lw-emoji { filter: invert(1) hue-rotate(180deg); }
  .lw-emoji { display: inline-block; }`
}

/** An emoji, with its skin tone, variation selector and joined parts (👩‍💻) */
const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic}\uFE0F?)*|[\u{1F1E6}-\u{1F1FF}]{2}/gu

/**
 * Emoji are text, so a flipped (dark mode) email flips their colours too: a yellow smiley turns muddy brown.
 * Each one gets a span that's flipped back, as pictures are. Only for display; nothing here is sent.
 */
export function wrapEmoji(html: string): string {
  if (!/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u.test(html)) return html
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest('style, script, title, .lw-emoji')) texts.push(n as Text)
  for (const t of texts) {
    const s = t.data
    EMOJI.lastIndex = 0
    if (!EMOJI.test(s)) continue
    EMOJI.lastIndex = 0
    const frag = doc.createDocumentFragment()
    let last = 0
    for (const m of s.matchAll(EMOJI)) {
      if (m.index! > last) frag.append(s.slice(last, m.index))
      const span = doc.createElement('span')
      span.className = 'lw-emoji'
      span.textContent = m[0]
      frag.append(span)
      last = m.index! + m[0].length
    }
    if (last < s.length) frag.append(s.slice(last))
    t.replaceWith(frag)
  }
  return doc.body.innerHTML
}
