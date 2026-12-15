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
  const { birthdayYears, countSent, emptySentLog, flightLog, lateNight, MILESTONES, season, specialDay, streak, surpriseOn, SURPRISES, weekMood, yearReview } =
    await import('../src/shared/surprises')
  assert.equal(surpriseOn({ surprises: { on: true, off: [] } }, 'pet'), true)
  assert.equal(surpriseOn({ surprises: { on: true, off: ['pet'] } }, 'pet'), false, 'one turned off')
  assert.equal(surpriseOn({ surprises: { on: true, off: ['pet'] } }, 'night'), true)
  assert.equal(surpriseOn({ surprises: { on: false, off: [] } }, 'night'), false, 'all turned off')
  assert.equal(surpriseOn(null, 'night'), false, 'no settings yet')
  assert.equal(new Set(SURPRISES.map((x) => x.key)).size, 20, 'twenty, each once')
  assert.equal(season(new Date(2026, 11, 14)), 'december')
  assert.equal(season(new Date(2027, 3, 1)), 'april')
  assert.equal(season(new Date(2027, 3, 2)), null)
  assert.equal(lateNight(new Date(2026, 11, 15, 0, 42)), true)
  assert.equal(lateNight(new Date(2026, 11, 15, 4, 0)), false)
  // Special days and the week
  assert.equal(specialDay(new Date(2026, 11, 31, 19, 59)), null, "New Year's Eve: from 20:00")
  assert.equal(specialDay(new Date(2026, 11, 31, 23, 0)), 'newYearsEve')
  assert.equal(specialDay(new Date(2027, 0, 1, 10)), 'newYear')
  assert.equal(specialDay(new Date(2027, 1, 14)), 'valentine')
  assert.equal(specialDay(new Date(2027, 8, 24)), 'heritage')
  assert.equal(weekMood(new Date(2026, 11, 14, 8, 30)), 'monday', 'Monday 08:30')
  assert.equal(weekMood(new Date(2026, 11, 14, 9, 0)), null, 'Monday 09:00')
  assert.equal(weekMood(new Date(2026, 11, 18, 16, 0)), 'friday', 'Friday 16:00')
  assert.equal(weekMood(new Date(2026, 11, 18, 15, 59)), null)
  // Letterwing's birthday: the week from each anniversary of the install
  const installed = new Date(2026, 11, 10, 8, 17).getTime()
  assert.equal(birthdayYears(new Date(2026, 11, 12), installed), 0, 'not in its first year')
  assert.equal(birthdayYears(new Date(2027, 11, 9), installed), 0, 'the day before')
  assert.equal(birthdayYears(new Date(2027, 11, 10, 7), installed), 1, 'the day itself')
  assert.equal(birthdayYears(new Date(2027, 11, 16, 23), installed), 1, 'a week long')
  assert.equal(birthdayYears(new Date(2027, 11, 17), installed), 0, 'and then over')
  assert.equal(birthdayYears(new Date(2029, 0, 2), new Date(2026, 11, 29).getTime()), 2, 'a week across New Year')
  assert.equal(birthdayYears(new Date(2027, 11, 10), 0), 0, 'install date unknown')
  // Counting sent mail: milestones once each
  assert.deepEqual(MILESTONES, [100, 500, 1000, 2500, 5000])
  const now = new Date(2026, 11, 15, 10)
  let r = countSent({ ...emptySentLog(now), sent: 98 }, now)
  assert.equal(r.reached, null)
  r = countSent(r.state, now)
  assert.equal(r.reached, 100, 'the 100th mail')
  assert.equal(countSent(r.state, now).reached, null, 'the 101st: nothing')
  assert.equal(countSent({ ...emptySentLog(now), sent: 99, milestones: [100] }, now).reached, null, 'a milestone shows once only')
  assert.equal(countSent({ ...emptySentLog(now), sent: 4999 }, now).reached, 5000)
  assert.equal(r.state.days['2026-12-15'], 2)
  assert.equal(r.state.months['2026-12'], 2)
  assert.deepEqual(r.state.busiest, { day: '2026-12-15', n: 2 })
  // Runs of working days: weekends don't break them, and today isn't over yet
  const days = { '2026-12-10': 1, '2026-12-11': 3, '2026-12-14': 2 } // Thu, Fri, (weekend), Mon
  assert.equal(streak(days, new Date(2026, 11, 14, 12)), 3, 'Thu, Fri, Mon')
  assert.equal(streak(days, new Date(2026, 11, 15, 8)), 3, 'Tuesday morning, nothing sent yet: still running')
  assert.equal(streak(days, new Date(2026, 11, 16, 8)), 0, 'a working day missed')
  let log = emptySentLog(new Date(2026, 11, 10))
  for (const [d, n] of [[10, 1], [11, 3], [14, 2]]) for (let i = 0; i < n; i++) log = countSent(log, new Date(2026, 11, d, 9)).state
  assert.equal(log.longest, 3)
  assert.deepEqual(log.busiest, { day: '2026-12-11', n: 3 })
  const fl = flightLog(log, new Date(2026, 11, 15, 8))
  assert.equal(fl.sent, 6)
  assert.equal(fl.current, 3)
  assert.equal(fl.thisMonth, 6)
  assert.equal(fl.last30.length, 30)
  assert.equal(fl.last30[28], 2, 'Monday the 14th: the 29th of the 30 days')
  assert.equal(fl.last30.reduce((a, b) => a + b, 0), 6)
  // Old days are let go (400 days), months kept
  const later = countSent(log, new Date(2028, 0, 20)).state
  assert.equal(Object.keys(later.days).length, 1)
  assert.equal(later.months['2026-12'], 6)
  // Year on the wing
  const yr = yearReview({ ...log, months: { ...log.months, '2026-03': 40, '2025-12': 99 } }, new Date(2026, 11, 31, 9))
  assert.deepEqual([yr.year, yr.sent, yr.busiestMonth], [2026, 46, { month: 2, n: 40 }])
  console.log('surprise tests passed')
}

// Pasted formatted text: structure stays, the source page's colours, background and fonts go
// (needs a DOM: checked in the screen tests)
