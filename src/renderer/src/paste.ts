import DOMPurify from 'dompurify'

const purifier = DOMPurify(window)

/** Style properties that come from the page text was copied from, not from the writer: dropped on paste */
const DROPPED = ['background', 'background-color', 'background-image', 'color', 'font-size', 'line-height', 'caret-color', 'text-decoration-color', 'font-family']
const MONO = /mono|courier|consolas|menlo|monaco/i
const CODE_FONT = "Consolas, 'Courier New', monospace"

/**
 * Formatted text pasted into the editor, made to fit the mail: bold, italics, lists, links, tables and code
 * stay; the colours, background, fonts and sizes of the page it was copied from go. Text copied from a dark page
 * (a dark-mode web app or chat window) otherwise brings its dark box and light text, which look right in a dark
 * editor but reach the recipient as a dark grey block. Paragraphs get a blank line between them, as the
 * editor writes its own, so Outlook doesn't run them together when it quotes the mail. Empty paragraphs and
 * paragraph margins from Word or a web page don't add to that: one blank line, never more.
 */
export function cleanPastedHtml(html: string): string {
  const safe = purifier.sanitize(html, {
    FORBID_TAGS: ['style', 'script', 'form', 'input', 'button', 'textarea', 'select', 'meta', 'link', 'title', 'iframe', 'object', 'embed', 'svg'],
    FORBID_ATTR: ['class', 'id']
  }) as string
  const doc = new DOMParser().parseFromString(`<body>${safe}</body>`, 'text/html')
  const body = doc.body
  // Clipboard markers (<!--StartFragment-->) and other comments
  const comments = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT)
  const gone: Node[] = []
  while (comments.nextNode()) gone.push(comments.currentNode)
  for (const c of gone) c.parentNode?.removeChild(c)

  for (const el of Array.from(body.querySelectorAll<HTMLElement>('*'))) {
    el.removeAttribute('bgcolor')
    if (el.tagName === 'FONT') for (const a of ['color', 'face', 'size']) el.removeAttribute(a)
    const mono = MONO.test(el.style.fontFamily) || /^(CODE|PRE|KBD|SAMP|TT)$/.test(el.tagName)
    for (const p of DROPPED) el.style.removeProperty(p)
    // Code keeps a code font (it's how the reader tells it apart once its grey box is gone)
    if (mono) el.style.fontFamily = CODE_FONT
    if (!el.getAttribute('style')) el.removeAttribute('style')
  }
  // Spacing comes from blank lines, as in the editor's own writing: the page's paragraph margins go
  for (const el of Array.from(body.querySelectorAll<HTMLElement>('p, div, h1, h2, h3, h4, h5, h6, blockquote, ul, ol, li'))) {
    const left = el.style.marginLeft
    for (const p of ['margin', 'margin-top', 'margin-bottom', 'padding-top', 'padding-bottom']) el.style.removeProperty(p)
    if (left && !/^0(\w+)?$/.test(left)) el.style.marginLeft = left
    if (!el.getAttribute('style')) el.removeAttribute('style')
  }
  // Paragraphs: the editor's lines, with one blank line between. Word, Outlook and many pages already put an
  // empty paragraph (or a <br>) between theirs: that stays one blank line, not three.
  for (const p of Array.from(body.querySelectorAll('p'))) {
    if (p.closest('li, td, th')) continue
    const div = doc.createElement('div')
    for (const a of Array.from(p.attributes)) div.setAttribute(a.name, a.value)
    div.append(...Array.from(p.childNodes))
    p.replaceWith(div)
    if (isBlank(div)) {
      div.replaceChildren(doc.createElement('br'))
      continue
    }
    div.dataset.para = ''
  }
  // A <br> standing between paragraphs (Google Docs' blank line) becomes a blank line of its own
  for (const br of Array.from(body.querySelectorAll('br'))) {
    const prev = br.previousElementSibling
    if (br.parentElement?.children.length === 1 || !prev || !isLine(prev)) continue
    const blank = doc.createElement('div')
    blank.append(doc.createElement('br'))
    br.replaceWith(blank)
  }
  for (const div of Array.from(body.querySelectorAll<HTMLElement>('div[data-para]'))) {
    delete div.dataset.para
    const next = div.nextElementSibling
    if (next && !isBlank(next)) {
      const blank = doc.createElement('div')
      blank.append(doc.createElement('br'))
      div.after(blank)
    }
  }
  // Never two blank lines in a row, and none before or after what was pasted
  for (const el of Array.from(body.querySelectorAll('div'))) {
    if (!el.isConnected || !isBlank(el)) continue
    while (el.nextElementSibling && isBlank(el.nextElementSibling)) el.nextElementSibling.remove()
  }
  while (body.firstElementChild && body.firstElementChild === firstNode(body) && isBlank(body.firstElementChild)) body.firstElementChild.remove()
  while (body.lastElementChild && isBlank(body.lastElementChild)) body.lastElementChild.remove()
  return body.innerHTML
}

/** A line with nothing in it: only spaces, &nbsp; or <br>, no picture, table or rule */
function isBlank(el: Element): boolean {
  if (!/^(DIV|P)$/.test(el.tagName)) return false
  if (el.querySelector('img, table, hr, video, iframe, svg, input')) return false
  return !(el.textContent ?? '').replace(/[\s\u00a0\u200b]/g, '')
}
/** A block the editor shows as a line of its own */
function isLine(el: Element): boolean {
  return /^(DIV|P|H[1-6]|UL|OL|TABLE|BLOCKQUOTE|PRE)$/.test(el.tagName)
}
/** The first child that isn't just spaces */
function firstNode(el: Element): ChildNode | undefined {
  return Array.from(el.childNodes).find((n) => n.nodeType !== Node.TEXT_NODE || n.textContent?.trim())
}
