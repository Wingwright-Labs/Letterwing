/** How a mailing list says to leave it (List-Unsubscribe, RFC 2369; one-click POST, RFC 8058) */
export interface Unsubscribe {
  /** https link: POSTed to directly when oneClick, otherwise opened in the browser */
  http?: string
  /** Address to send an unsubscribe email to, with the subject/body the list asks for */
  mailto?: { to: string; subject: string; body: string }
  /** The sender supports unsubscribing with a single POST, no page to visit */
  oneClick: boolean
}

export function parseListUnsubscribe(header: string | undefined, post: string | undefined): Unsubscribe | undefined {
  if (!header) return undefined
  const uris = [...header.matchAll(/<\s*([^>]+?)\s*>/g)].map((m) => m[1].replace(/\s+/g, ''))
  const http = uris.find((u) => /^https:\/\//i.test(u))
  const mail = uris.find((u) => /^mailto:/i.test(u))
  let mailto: Unsubscribe['mailto']
  if (mail) {
    try {
      const u = new URL(mail)
      const to = decodeURIComponent(u.pathname)
      if (/^[^\s@]+@[^\s@]+$/.test(to)) mailto = { to, subject: u.searchParams.get('subject') || 'unsubscribe', body: u.searchParams.get('body') || 'unsubscribe' }
    } catch {
      // not a usable address
    }
  }
  if (!http && !mailto) return undefined
  return { ...(http ? { http } : {}), ...(mailto ? { mailto } : {}), oneClick: !!http && /List-Unsubscribe\s*=\s*One-Click/i.test(post ?? '') }
}
