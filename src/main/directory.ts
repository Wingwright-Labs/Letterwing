import type { Account, Contact } from '@shared/types'
import { accessToken, NeedsApprovalError, signInAgain } from './oauth'
import { GraphConnector, GraphError } from './connectors/graph'
import { getAccounts, getSettings } from './store'
import { log } from './log'

/**
 * The company address book (Microsoft 365's directory) for the To, Cc and Bcc boxes: people in your
 * organisation you've never written to. Read with the basic-profile permission, asked for the first time
 * it's used. Each search is remembered for a few minutes, so typing back and forth doesn't ask again.
 */

export const DIRECTORY_SCOPES = ['User.ReadBasic.All']
const KEEP_MS = 5 * 60_000
const cache = new Map<string, { at: number; found: Contact[] }>()

/** Microsoft 365 work accounts: one per organisation (shared mailboxes use their own account's sign-in) */
function directoryAccounts(): Account[] {
  const seen = new Set<string>()
  return getAccounts().filter((a) => {
    if (a.kind !== 'microsoft' || a.sharedVia) return false
    const domain = a.email.split('@')[1]?.toLowerCase() ?? ''
    // Personal Microsoft accounts have no company directory
    if (/^(outlook|hotmail|live|msn)\./.test(domain) || seen.has(domain)) return false
    seen.add(domain)
    return true
  })
}

/** Search every organisation's address book; accounts whose permission isn't approved yet are listed instead */
export async function searchDirectory(text: string): Promise<{ found: Contact[]; needsApproval: string[] }> {
  const q = text.trim().replace(/["\\]/g, '')
  if (q.length < 3 || !getSettings().directoryLookup) return { found: [], needsApproval: [] }
  const needsApproval: string[] = []
  const all = await Promise.all(
    directoryAccounts().map(async (a) => {
      const key = `${a.id}\u0000${q.toLowerCase()}`
      const hit = cache.get(key)
      if (hit && Date.now() - hit.at < KEEP_MS) return hit.found
      try {
        const g = new GraphConnector(a, () => accessToken(a, DIRECTORY_SCOPES))
        const r = await g.call<{ value: { displayName?: string; mail?: string; userPrincipalName?: string }[] }>(
          `/users?$search=${encodeURIComponent(`"displayName:${q}" OR "mail:${q}"`)}&$select=displayName,mail,userPrincipalName&$top=8`,
          { headers: { ConsistencyLevel: 'eventual' } }
        )
        const found = r.value.filter((u) => u.mail).map((u) => ({ name: u.displayName ?? '', address: u.mail!.toLowerCase(), directory: true }))
        cache.set(key, { at: Date.now(), found })
        if (cache.size > 200) cache.delete(cache.keys().next().value!)
        return found
      } catch (e) {
        if (e instanceof NeedsApprovalError || (e instanceof GraphError && e.status === 403)) needsApproval.push(a.id)
        else log.warn('[directory]', a.name, (e as Error).message)
        return []
      }
    })
  )
  const byAddress = new Map<string, Contact>()
  for (const c of all.flat()) if (!byAddress.has(c.address)) byAddress.set(c.address, c)
  return { found: [...byAddress.values()].slice(0, 8), needsApproval }
}

/** Approve the address book permission in the browser (where users may approve it themselves) */
export async function allowDirectory(account: Account): Promise<void> {
  await signInAgain(account, DIRECTORY_SCOPES)
  cache.clear()
}
