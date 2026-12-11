import assert from 'node:assert/strict'
import { fromSetting, toSetting } from '../src/main/autoReplies'

const g = fromSetting({
  status: 'scheduled', externalAudience: 'all', internalReplyMessage: '<p>Away</p>', externalReplyMessage: '<p>Away!</p>',
  scheduledStartDateTime: { dateTime: '2026-12-20T08:00:00.0000000', timeZone: 'UTC' }, scheduledEndDateTime: { dateTime: '2027-01-05T08:00:00', timeZone: 'UTC' }
})
assert.equal(g.start, Date.parse('2026-12-20T08:00:00Z'), 'UTC from Graph')
assert.equal(g.end, Date.parse('2027-01-05T08:00:00Z'))
assert.equal(g.audience, 'all')

const back = toSetting(g)
assert.deepEqual(back.scheduledStartDateTime, { dateTime: '2026-12-20T08:00:00.000', timeZone: 'UTC' })
assert.equal(back.externalReplyMessage, '<p>Away!</p>')
assert.equal(toSetting({ ...g, audience: 'none' }).externalReplyMessage, '', 'nobody outside: no outside message')
assert.equal(toSetting({ ...g, status: 'alwaysEnabled' }).scheduledStartDateTime, undefined, 'dates only when scheduled')
assert.equal(fromSetting({ status: 'disabled', externalAudience: 'none' }).start, null)
console.log('auto replies tests passed')
