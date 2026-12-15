/** Renderer helpers with no window needed: the settings search and picking release notes after an update */
import assert from 'node:assert/strict'
import { searchSettings, SETTINGS_INDEX } from '../src/renderer/src/settingsIndex'
import { sendLaterChoices } from '../src/renderer/src/sendLater'
import { compareVersions, notesSince, releaseNotes } from '../src/renderer/src/whatsNew'
import { lookCss, uncommentStyles } from '../src/renderer/src/mailHtml'
import { mentionChoices, mentionHtml, mentionQuery } from '../src/renderer/src/mentions'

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

// @mentions
{
  assert.equal(mentionQuery('Hi @Ret'), 'Ret')
  assert.equal(mentionQuery('@'), '', 'just the @: the people on the mail')
  assert.equal(mentionQuery('Hi @jo'), 'jo')
  assert.equal(mentionQuery('(@sam'), 'sam')
  assert.equal(mentionQuery('mail jo@example'), null, 'an address is not a mention')
  assert.equal(mentionQuery('Hi @Retha Botha'), null, 'a space ends it')
  assert.equal(mentionQuery('Hi there'), null)
  const onMail = [{ name: 'Retha Botha', address: 'retha@example.test' }, { name: 'Sipho Dlamini', address: 'sipho@example.test' }]
  const found = [{ name: 'Retha B', address: 'RETHA@example.test' }, { name: 'Rethabile M', address: 'rm@example.test' }]
  assert.deepEqual(mentionChoices('ret', onMail, found).map((c) => c.address), ['retha@example.test', 'rm@example.test'], 'on the mail first, no repeats')
  assert.deepEqual(mentionChoices('bot', onMail, []).map((c) => c.address), ['retha@example.test'], 'by surname too')
  assert.deepEqual(mentionChoices('', onMail, []).length, 2)
  assert.equal(
    mentionHtml({ name: 'Jo <Bloggs>', address: 'jo@x.co.za' }, 'ABC'),
    '<a id="OWAAMABC" class="lw-mention" href="mailto:jo@x.co.za" style="text-decoration:none">@Jo &lt;Bloggs&gt;</a>',
    "Outlook's form, names escaped"
  )
  assert.ok(mentionHtml({ name: '', address: 'sam@x.co.za' }).includes('>@sam</a>'), 'no name: the start of the address')
}
console.log('mention tests passed')

// Dark mode in the reader: a white box in a flipped mail (an Outlook signature's table) shows the theme's background
{
  const dark = { dark: true, bg: '#11141b', text: '#dfe4ee', link: '#6c8cff', muted: '#9aa3b5', border: '#232937' }
  const signature = '<table style="background-color: rgb(255, 255, 255); color: rgb(0, 0, 0)"><tr><td>Regards</td></tr></table>'
  const css = lookCss(dark, signature)
  assert.ok(css.includes('invert(1)'), 'a mail with its own colours is flipped')
  assert.ok(css.includes("[style*='background-color: rgb(255, 255, 255)' i]") && css.includes('background-color: transparent !important'), 'its white boxes show the theme background')
  assert.ok(css.includes("[bgcolor='#ffffff' i]"))
  assert.equal(lookCss({ ...dark, dark: false }, signature), '', 'light mode: the mail as it was made')
}
console.log('reader dark mode tests passed')

// Emoji: typed smileys and the picker's search
{
  const { smileyAtEnd, findEmoji } = await import('../src/renderer/src/emoji')
  assert.deepEqual(smileyAtEnd('Thanks :-)'), { code: ':-)', emoji: '🙂' })
  assert.deepEqual(smileyAtEnd(':)'), { code: ':)', emoji: '🙂' })
  assert.equal(smileyAtEnd("see you ;-)")?.emoji, '😉')
  assert.equal(smileyAtEnd('I <3')?.emoji, '❤️')
  assert.equal(smileyAtEnd('good (y)')?.emoji, '👍')
  assert.equal(smileyAtEnd("sad :'(")?.emoji, '😢')
  assert.equal(smileyAtEnd('(:-)')?.emoji, '🙂', 'after an opening bracket')
  assert.equal(smileyAtEnd('Re:D'), null, 'not inside a word')
  assert.equal(smileyAtEnd('at 10:30)'), null, 'not a time with a bracket')
  assert.equal(smileyAtEnd('C:/'), null)
  assert.equal(smileyAtEnd('http://x.example/a:p'), null)
  assert.equal(smileyAtEnd('hello'), null)
  assert.ok(findEmoji('thumbs').includes('👍'))
  assert.equal(findEmoji('thumbs up')[0], '👍')
  assert.ok(findEmoji('cof').includes('☕'), 'word starts match')
  assert.deepEqual(findEmoji('  '), [])
  console.log('emoji tests passed')
}

// Little surprises: switches, seasons, the sent-mail count and its milestones
{
  const { countSent, lateNight, MILESTONES, season, surpriseOn } = await import('../src/shared/surprises')
  assert.equal(surpriseOn({ surprises: { on: true, off: [] } }, 'pet'), true)
  assert.equal(surpriseOn({ surprises: { on: true, off: ['pet'] } }, 'pet'), false, 'one turned off')
  assert.equal(surpriseOn({ surprises: { on: true, off: ['pet'] } }, 'night'), true)
  assert.equal(surpriseOn({ surprises: { on: false, off: [] } }, 'night'), false, 'all turned off')
  assert.equal(surpriseOn(null, 'night'), false, 'no settings yet')
  assert.equal(season(new Date(2026, 11, 14)), 'december')
  assert.equal(season(new Date(2027, 3, 1)), 'april')
  assert.equal(season(new Date(2027, 3, 2)), null)
  assert.equal(lateNight(new Date(2026, 11, 15, 0, 42)), true)
  assert.equal(lateNight(new Date(2026, 11, 15, 4, 0)), false)
  assert.deepEqual(MILESTONES, [100, 500, 1000, 2500, 5000])
  let st = { sent: 98, milestones: [] as number[] }
  let r = countSent(st)
  assert.equal(r.reached, null)
  r = countSent(r.state)
  assert.equal(r.reached, 100, 'the 100th mail')
  assert.equal(countSent(r.state).reached, null, 'the 101st: nothing')
  st = { sent: 99, milestones: [100] }
  assert.equal(countSent(st).reached, null, 'a milestone shows once only')
  assert.equal(countSent({ sent: 4999, milestones: [] }).reached, 5000)
  console.log('surprise tests passed')
}

// Pasted formatted text: structure stays, the source page's colours, background and fonts go
// (needs a DOM: checked in the screen tests)
