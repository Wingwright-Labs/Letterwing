import { app, shell } from 'electron'

/** A Teams meeting link (the join link in an invite), which the Teams app can open itself */
export function teamsAppLink(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || !/^teams\.(microsoft|live)\.com$/i.test(u.hostname)) return null
  if (!/^\/(l\/(meetup-join|meeting)|meet)\//i.test(u.pathname)) return null
  // Teams' own scheme: the same path and query, opened by the desktop app
  return `msteams:${u.pathname}${u.search}${u.hash}`
}

/**
 * Open a web or mail link in the program that handles it. Teams meeting links go to the Teams desktop app
 * when it's installed (it registers msteams:), and to the browser otherwise.
 */
export async function openLink(url: string): Promise<void> {
  if (!/^(https?|mailto):/i.test(url)) return
  const teams = teamsAppLink(url)
  if (teams && app.getApplicationNameForProtocol('msteams://')) {
    try {
      return await shell.openExternal(teams)
    } catch {
      // The app is registered but wouldn't open: the browser still works
    }
  }
  await shell.openExternal(url)
}
