// Screen tests: builds the app (unless --no-build), makes a test mailbox, starts Letterwing on it hidden and
// runs the checks in checks.mjs. Linux without a display: run under xvfb-run.
// UI_KEYRING=gnome-libsecret (or kwallet6...) uses the real system keyring instead of none; UI_KEEP=1 keeps the test profile.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electron from 'electron'
import { menuPicks, steps } from './checks.mjs'

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...opts })
if (!process.argv.includes('--no-build')) {
  const b = run('npx', ['electron-vite', 'build'], { stdio: 'inherit' })
  if (b.status !== 0) process.exit(1)
}
const esb = run('npx', ['esbuild', 'test/ui/fixture.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--alias:electron=./test/electron-stub.ts', '--alias:@shared=./src/shared', '--outfile=out/test-ui/fixture.mjs', '--log-level=warning'], { stdio: 'inherit' })
if (esb.status !== 0) process.exit(1)

const profile = mkdtempSync(join(tmpdir(), 'letterwing-ui-'))
const shots = mkdtempSync(join(tmpdir(), 'letterwing-ui-shots-'))
// A saved email to open from disk (outside the profile: Letterwing won't open its own data files)
const savedEml = join(shots, 'Site photos.eml')
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
writeFileSync(
  savedEml,
  ['From: "Thandi M" <thandi@example.test>', 'To: me@example.test', 'Subject: Site photos', 'Date: Fri, 11 Dec 2026 14:05:00 +0200', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
    '--b', 'Content-Type: text/plain; charset=utf-8', '', 'Photos from Thursday attached.', '--b', 'Content-Type: image/png; name="site.png"', 'Content-Disposition: attachment; filename="site.png"', 'Content-Transfer-Encoding: base64', '', pixel,
    '--b', 'Content-Type: text/plain; name="notes.txt"', 'Content-Disposition: attachment; filename="notes.txt"', '', 'Site notes', '--b--', ''].join('\r\n')
)
let code = 1
try {
  const f = run(electron, ['out/test-ui/fixture.mjs', profile], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  if (f.status !== 0) throw new Error(`fixture failed:\n${f.stdout}${f.stderr}`)
  const r = run(electron, ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], {
    timeout: 180_000,
    env: {
      ...process.env,
      LETTERWING_PROFILE: profile,
      LETTERWING_CAPTURE: shots,
      // Forward slashes work on Windows too, and need no escaping inside the steps' JavaScript
      LETTERWING_STEPS: JSON.stringify([['wait', 1500], ...steps]).replaceAll('__SAVED_EML__', savedEml.replaceAll('\\', '/')),
      LETTERWING_MENU_PICKS: menuPicks.join('|'),
      LETTERWING_PASSWORD_STORE: process.env.UI_KEYRING || 'basic',
      ELECTRON_ENABLE_LOGGING: '0'
    }
  })
  const out = `${r.stdout}\n${r.stderr}`
  const lines = out.split('\n').filter((l) => l.startsWith('[check]'))
  // The message right-click menu (printed by the run): things that must be in it
  const menu = out.slice(out.indexOf('[menu]'))
  for (const [name, id] of [['right-click → Save as EML', 'saveEml'], ['right-click → Save as MSG', 'saveMsg'], ['right-click → Show conversation', 'conversation'], ['right-click → History of this message', 'history']]) {
    lines.push(`[check] ${menu.includes(`[${id}]`) ? 'ok' : 'FAIL'} ${name}`)
    steps.push(['check'])
  }
  // The first message menu (one message): a short top level, the rest in submenus
  const first = menu.split('[menu]')[1] ?? ''
  const top = first.split('\n').filter((l) => l.trim() && !l.startsWith(' ') && !l.startsWith('[')).length
  lines.push(`[check] ${top > 0 && top <= 14 ? 'ok' : 'FAIL'} the message right-click menu is short (${top} items at the top)`)
  steps.push(['check'])
  for (const l of lines) console.log(l.replace('[check] ok', '  ✓').replace('[check] FAIL', '  ✗'))
  const want = steps.filter(([k]) => k === 'check').length
  const ok = lines.filter((l) => l.startsWith('[check] ok')).length
  const crashed = /Uncaught|renderer gone|unresponsive/.exec(out)
  if (crashed) console.log(out.split('\n').filter((l) => /Uncaught|renderer gone|unresponsive|error/i.test(l)).slice(0, 20).join('\n'))
  if (ok === want && !crashed) {
    console.log(`screen tests passed (${ok})`)
    code = 0
  } else {
    if (lines.length < want) console.log(`only ${lines.length} of ${want} checks ran (exit ${r.status}${r.error ? `, ${r.error.message}` : ''})\n${out.slice(-3000)}`)
    console.log(`✗ screen tests: ${want - ok} failed. Last screenshot: ${shots}/last.png`)
  }
} finally {
  if (process.env.UI_KEEP) console.log(`test profile kept: ${profile}`)
  else rmSync(profile, { recursive: true, force: true })
  if (code === 0) rmSync(shots, { recursive: true, force: true })
}
process.exit(code)
