/**
 * Search words people can type (as in most mail apps), all optional and combinable:
 *   from:jo@firm.com   to:sales   subject:invoice   has:attachment   is:unread   is:read   is:flagged
 *   after:2026-01-31   before:2026-03-01   in:"Sent Items"   mailbox:ISS
 * Anything else is looked for in the subject, people and text. "Quoted words" stay together.
 */
export interface SearchQuery {
  /** Free words (and "phrases") */
  words: string[]
  from: string[]
  to: string[]
  subject: string[]
  attachment?: boolean
  unread?: boolean
  flagged?: boolean
  /** Inclusive start of a day, local time */
  after?: number
  /** Exclusive: before this day starts */
  before?: number
  /** A folder name (or part of one) */
  folder?: string
  /** An account's badge, name or address */
  mailbox?: string
}

export function emptyQuery(): SearchQuery {
  return { words: [], from: [], to: [], subject: [] }
}

/** Split on spaces, keeping "quoted parts" and key:"quoted values" together */
function tokens(text: string): string[] {
  return text.match(/(?:[^\s"]+:)?"[^"]*"?|[^\s]+/g) ?? []
}

const unquote = (s: string) => s.replace(/^"|"$/g, '').trim()

/** 2026-03-01, 2026/3/1 or 1/3/2026 (day first, as in South Africa and most of the world) */
export function parseDay(s: string): number | undefined {
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime()
  return undefined
}

export function parseQuery(text: string): SearchQuery {
  const q = emptyQuery()
  for (const t of tokens(text)) {
    const m = t.match(/^([a-z]+):(.*)$/i)
    if (!m) {
      const w = unquote(t)
      if (w) q.words.push(w)
      continue
    }
    const key = m[1].toLowerCase()
    const value = unquote(m[2])
    const v = value.toLowerCase()
    if (!value) continue
    if (key === 'from') q.from.push(value)
    else if (key === 'to' || key === 'cc') q.to.push(value)
    else if (key === 'subject') q.subject.push(value)
    else if (key === 'has' && /^attach/.test(v)) q.attachment = true
    else if (key === 'is' && v === 'unread') q.unread = true
    else if (key === 'is' && v === 'read') q.unread = false
    else if (key === 'is' && (v === 'flagged' || v === 'starred')) q.flagged = true
    else if ((key === 'after' || key === 'since') && parseDay(value) !== undefined) q.after = parseDay(value)
    else if (key === 'before' && parseDay(value) !== undefined) q.before = parseDay(value)
    else if (key === 'in' || key === 'folder') q.folder = value
    else if (key === 'mailbox' || key === 'account') q.mailbox = value
    // Not a search word after all (a time like 10:30, a link): search for it as typed
    else q.words.push(unquote(t))
  }
  return q
}

/** Turn a query back into text (for the search box, after filling in the filter panel) */
export function formatQuery(q: SearchQuery): string {
  const quote = (s: string) => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '')}"` : s)
  const day = (ms: number) => {
    const d = new Date(ms)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  return [
    ...q.from.map((x) => `from:${quote(x)}`),
    ...q.to.map((x) => `to:${quote(x)}`),
    ...q.subject.map((x) => `subject:${quote(x)}`),
    q.attachment ? 'has:attachment' : '',
    q.unread === true ? 'is:unread' : q.unread === false ? 'is:read' : '',
    q.flagged ? 'is:flagged' : '',
    q.after !== undefined ? `after:${day(q.after)}` : '',
    q.before !== undefined ? `before:${day(q.before)}` : '',
    q.folder ? `in:${quote(q.folder)}` : '',
    q.mailbox ? `mailbox:${quote(q.mailbox)}` : '',
    ...q.words.map(quote)
  ]
    .filter(Boolean)
    .join(' ')
}

/** Nothing to search for */
export function isEmpty(q: SearchQuery): boolean {
  return (
    !q.words.length &&
    !q.from.length &&
    !q.to.length &&
    !q.subject.length &&
    q.attachment === undefined &&
    q.unread === undefined &&
    q.flagged === undefined &&
    q.after === undefined &&
    q.before === undefined &&
    !q.folder &&
    !q.mailbox
  )
}
