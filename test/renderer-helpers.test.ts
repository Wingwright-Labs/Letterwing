/** Renderer helpers with no window needed: the settings search and picking release notes after an update */
import assert from 'node:assert/strict'
import { searchSettings, SETTINGS_INDEX } from '../src/renderer/src/settingsIndex'
import { sendLaterChoices } from '../src/renderer/src/sendLater'
import { compareVersions, notesSince, releaseNotes } from '../src/renderer/src/whatsNew'
import { uncommentStyles } from '../src/renderer/src/mailHtml'

// Settings search
assert.equal(searchSettings('')[0], undefined)
assert.ok(searchSettings('dark').some((e) => e.name.startsWith('Appearance')))
assert.equal(searchSettings('tray')[0].name, 'When I close the window', 'found by other words')
assert.equal(searchSettings('notification hide')[0].name, 'Hide notifications by themselves')
assert.deepEqual(searchSettings('zzz'), [])
assert.ok(new Set(SETTINGS_INDEX.map((e) => e.name)).size === SETTINGS_INDEX.length, 'names are unique')

// What's new
const log = '# Changelog\n\n## 0.1.35\n\n- New thing\n\n## 0.1.34\n\n**Keep mail**\n- Old thing\n\n## 0.1.9\n\n- Ancient\n'
assert.deepEqual(releaseNotes(log).map((s) => s.version), ['0.1.35', '0.1.34', '0.1.9'])
assert.equal(compareVersions('0.1.10', '0.1.9'), 1, 'numbers, not text')
assert.equal(compareVersions('0.1.9', '0.1.9'), 0)
assert.deepEqual(notesSince(log, '0.1.9', '0.1.35').map((s) => s.version), ['0.1.35', '0.1.34'], 'everything since the version you had')
assert.deepEqual(notesSince(log, undefined, '0.1.35').map((s) => s.version), ['0.1.35'], 'unknown: just this one')
assert.deepEqual(notesSince(log, '0.1.35', '0.1.35'), [])
assert.equal(notesSince(log, '0.1.34', '0.1.35')[0].text, '- New thing')
// Send later choices
{
  const fri = new Date(2026, 11, 11, 10, 0) // a Friday morning
  const c = sendLaterChoices(fri)
  assert.deepEqual(c.map((x) => x.id), ['hour', 'evening', 'tomorrow', 'monday'])
  assert.equal(new Date(c.find((x) => x.id === 'monday')!.at).getDay(), 1)
  assert.equal(new Date(c.find((x) => x.id === 'monday')!.at).getDate(), 14)
  const sunEvening = sendLaterChoices(new Date(2026, 11, 13, 18, 0))
  assert.deepEqual(sunEvening.map((x) => x.id), ['hour', 'tomorrow'], 'tomorrow is Monday already; too late for this afternoon')
  assert.ok(c.every((x) => x.at > fri.getTime()))
}
console.log('renderer helper tests passed')

// Outlook wraps its styles in <!-- -->, which made the sanitiser drop them (and with them p.MsoNormal {margin:0})
const outlook = '<html><head><style><!--\np.MsoNormal {margin:0cm;}\n--></style></head><body><!-- a real comment --><p class=MsoNormal>Hi</p></body></html>'
assert.equal(uncommentStyles(outlook), '<html><head><style>\np.MsoNormal {margin:0cm;}\n</style></head><body><!-- a real comment --><p class=MsoNormal>Hi</p></body></html>')
assert.equal(uncommentStyles('<STYLE type="text/css"><!-- a{} --></STYLE><style>b{}</style>'), '<STYLE type="text/css"> a{} </STYLE><style>b{}</style>')
assert.equal(uncommentStyles('<p>no styles &lt;!-- here --&gt;</p>'), '<p>no styles &lt;!-- here --&gt;</p>')
