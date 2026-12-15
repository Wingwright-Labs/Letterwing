import type { Account, Category } from '@shared/types'
import { GraphConnector } from './connectors/graph'
import * as db from './db'
import { accessToken } from './oauth'
import { graph } from './rules'

/** Outlook's category colour presets */
const PRESETS = [
  '#d13438', '#ca5010', '#8e562e', '#c19c00', '#498205', '#038387', '#7a7a2f', '#0078d4', '#8764b8', '#a4262c', '#69797e', '#4a5459', '#7a7574',
  '#5d5a58', '#393939', '#750b1c', '#8e4314', '#5c3a1e', '#7f6a00', '#0b6a0b', '#005b70', '#4b4b1f', '#004e8c', '#5c2e91', '#6e0811'
]
export const presetColour = (preset: string | undefined): string => PRESETS[Number(/^preset(\d+)$/.exec(preset ?? '')?.[1] ?? -1)] ?? '#7a7a7a'

/**
 * The account's categories with Outlook's colours (its master list). Reading that list needs the mailbox
 * settings permission (the rules one); without it, the categories already used on mail, in grey.
 */
export async function listCategories(account: Account): Promise<Category[]> {
  if (account.kind !== 'microsoft') return []
  try {
    // A shared mailbox's master list can't be read with a delegate's permissions: the ones in use, in grey
    if (account.sharedVia) throw new Error('shared')
    const r = await graph(account).call<{ value: { displayName: string; color: string }[] }>('/me/outlook/masterCategories')
    return r.value.map((c) => ({ name: c.displayName, color: presetColour(c.color) }))
  } catch {
    return db.usedCategories(account.id).map((name) => ({ name, color: presetColour(undefined) }))
  }
}

/** Categories on messages older than what's been synced: looked up once per start, and when asked */
export async function refreshCategorised(account: Account): Promise<boolean> {
  if (account.kind !== 'microsoft') return false
  const { found, complete } = await new GraphConnector(account, () => accessToken(account)).categorised()
  return db.setCategoriesByRemote(account.id, found, complete) > 0
}
