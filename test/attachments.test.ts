import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachablePath, extensionOf, isRunnable } from '../src/main/attachments'

for (const f of ['invoice.exe', 'Invoice.PDF.exe', 'run.js', 'x.hta', 'link.lnk', 'evil.exe.', 'evil.exe  ', 'setup.msi', 'a.ps1', 'b.iso', 'tool.AppImage', 'x.desktop', 'y.sh'])
  assert.ok(isRunnable(f), f)
for (const f of ['report.pdf', 'sheet.xlsx', 'photo.jpg', 'notes.txt', 'archive.zip', 'exe', 'README', 'invoice.exe.pdf'])
  assert.ok(!isRunnable(f), f)
assert.equal(extensionOf('a.b.C '), 'c')

// Attaching: real files yes; Letterwing's own data (tokens, mail cache) no, not even through a link; Outbox copies yes
void (async () => {
  // The real path: macOS's temp folder is behind a link, and Windows may give a short (RUNNER~1) name
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'lw-attach-')))
  const appData = join(root, 'Letterwing')
  mkdirSync(join(appData, 'outbox', 'x'), { recursive: true })
  writeFileSync(join(appData, 'accounts.json'), '{}')
  writeFileSync(join(appData, 'outbox', 'x', '0-a.pdf'), 'pdf')
  writeFileSync(join(root, 'report.pdf'), 'pdf')
  let linked = true
  try {
    symlinkSync(join(appData, 'accounts.json'), join(root, 'innocent.pdf'))
  } catch {
    linked = false // Windows without the right to make links
  }
  assert.equal(await attachablePath(join(root, 'report.pdf'), appData), join(root, 'report.pdf'))
  assert.ok(await attachablePath(join(appData, 'outbox', 'x', '0-a.pdf'), appData))
  await assert.rejects(attachablePath(join(appData, 'accounts.json'), appData), /own data/)
  if (linked) await assert.rejects(attachablePath(join(root, 'innocent.pdf'), appData), /own data/)
  await assert.rejects(attachablePath(root, appData), /not a file/)
  await assert.rejects(attachablePath('report.pdf', appData), /full path/)
  if (process.platform === 'linux') await assert.rejects(attachablePath('/proc/self/environ', appData), /System files/)
  console.log('attachments tests passed')
})()
