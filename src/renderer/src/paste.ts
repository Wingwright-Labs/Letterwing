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
 * editor writes its own, so Outlook doesn't run them together when it quotes the mail.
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
  // Paragraphs: the editor's lines, with a blank line between
  for (const p of Array.from(body.querySelectorAll('p'))) {
    if (p.closest('li, td, th')) continue
    const div = doc.createElement('div')
    for (const a of Array.from(p.attributes)) div.setAttribute(a.name, a.value)
    div.append(...Array.from(p.childNodes))
    p.replaceWith(div)
    const next = div.nextElementSibling
    if (next && next.innerHTML.trim() !== '<br>') {
      const blank = doc.createElement('div')
      blank.append(doc.createElement('br'))
      div.after(blank)
    }
  }
  return body.innerHTML
}
