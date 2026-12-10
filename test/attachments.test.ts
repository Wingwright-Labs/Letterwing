import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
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
  const root = mkdtempSync(join(tmpdir(), 'lw-attach-'))
  const appData = join(root, 'Letterwing')
  mkdirSync(join(appData, 'outbox', 'x'), { recursive: true })
  writeFileSync(join(appData, 'accounts.json'), '{}')
  writeFileSync(join(appData, 'outbox', 'x', '0-a.pdf'), 'pdf')
  writeFileSync(join(root, 'report.pdf'), 'pdf')
  symlinkSync(join(appData, 'accounts.json'), join(root, 'innocent.pdf'))
  assert.equal(await attachablePath(join(root, 'report.pdf'), appData), join(root, 'report.pdf'))
  assert.ok(await attachablePath(join(appData, 'outbox', 'x', '0-a.pdf'), appData))
  await assert.rejects(attachablePath(join(appData, 'accounts.json'), appData), /own data/)
  await assert.rejects(attachablePath(join(root, 'innocent.pdf'), appData), /own data/)
  await assert.rejects(attachablePath(root, appData), /not a file/)
  await assert.rejects(attachablePath('report.pdf', appData), /full path/)
  if (process.platform === 'linux') await assert.rejects(attachablePath('/proc/self/environ', appData), /System files/)
  console.log('attachments tests passed')
})()
