/** Saving messages as files: .eml (the message exactly as the server has it) or Outlook's .msg */
import { dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { simpleParser } from 'mailparser'
import * as db from './db'
import * as sync from './sync'
import { account, safeName } from './mail'
import { isSmime, openSmime } from './smimeCore'
import { identityFor } from './smime'
import { buildMsg, msgInputFrom } from './msgFile'
import { here } from './windows'
import { mailFolder, rememberMailFolder } from './store'

export type MailFileFormat = 'eml' | 'msg'

/** One message as a file's contents */
export async function mailFile(key: string, format: MailFileFormat): Promise<{ name: string; data: Buffer }> {
  const m = db.getMessage(key)
  if (!m) throw new Error('That message is no longer here')
  const raw = await sync.connector(account(m.accountId)).fetchRaw(m.folderId, m.remoteId)
  const day = new Date(m.date).toISOString().slice(0, 10)
  const name = safeName(`${day} ${m.subject || '(no subject)'}`.replace(/\s+/g, ' ').trim()).slice(0, 120)
  if (format === 'eml') return { name: `${name}.eml`, data: raw }

  // .msg: from the message as shown. Signed mail is saved as its content; encrypted mail stays encrypted
  let mime = raw
  if (isSmime(raw)) {
    const o = openSmime(raw, undefined, identityFor(m.accountId))
    if (o?.info.encrypted)
      throw new Error(`"${m.subject}" is encrypted. Save it as EML instead: an Outlook file would hold it unencrypted.`)
    if (o) mime = o.mime
  }
  const p = await simpleParser(mime, { keepCidLinks: true })
  return { name: `${name}.msg`, data: buildMsg(msgInputFrom(p, !m.unread)) }
}

/** Asks where, then saves: one message to a file, several to a folder. Returns how many were saved. */
export async function saveMessages(keys: string[], format: MailFileFormat): Promise<number> {
  if (!keys.length) return 0
  const kind = format === 'eml' ? { name: 'Email message', extensions: ['eml'] } : { name: 'Outlook message', extensions: ['msg'] }
  if (keys.length === 1) {
    const f = await mailFile(keys[0], format)
    const r = await dialog.showSaveDialog(here()!, { defaultPath: join(mailFolder(), f.name), filters: [kind] })
    if (r.canceled || !r.filePath) return 0
    await writeFile(r.filePath, f.data)
    rememberMailFolder(dirname(r.filePath))
    return 1
  }
  const r = await dialog.showOpenDialog(here()!, {
    title: `Save ${keys.length} messages as ${format.toUpperCase()}`,
    buttonLabel: 'Save here',
    defaultPath: mailFolder(),
    properties: ['openDirectory', 'createDirectory']
  })
  if (r.canceled || !r.filePaths[0]) return 0
  rememberMailFolder(r.filePaths[0])
  const used = new Set<string>()
  let saved = 0
  for (const key of keys) {
    const f = await mailFile(key, format)
    // Same date and subject: "name (2).eml"
    let name = f.name
    for (let i = 2; used.has(name.toLowerCase()); i++) name = f.name.replace(/(\.\w+)$/, ` (${i})$1`)
    used.add(name.toLowerCase())
    await writeFile(join(r.filePaths[0], name), f.data, { flag: 'wx' }).catch(async (e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e
      // Already a file by that name there: keep it, add a number
      for (let i = 2; ; i++) {
        const alt = name.replace(/(\.\w+)$/, ` (${i})$1`)
        try {
          return await writeFile(join(r.filePaths[0], alt), f.data, { flag: 'wx' })
        } catch (e2) {
          if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw e2
        }
      }
    })
    saved++
  }
  return saved
}
