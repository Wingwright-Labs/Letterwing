import assert from 'node:assert/strict'
import { formatQuery, isEmpty, parseQuery } from '../src/shared/search'
import { graphFilter, graphSearch } from '../src/main/connectors/graph'
import { answeredOf, gmailSearch, imapSearch } from '../src/main/connectors/imap'

// Search words
const q = parseQuery('from:jo@firm.com to:"Sales Team" subject:invoice has:attachment is:unread after:2026-01-31 before:1/3/2026 in:"Sent Items" mailbox:ISS budget "quarter two"')
assert.deepEqual(q.from, ['jo@firm.com'])
assert.deepEqual(q.to, ['Sales Team'])
assert.deepEqual(q.subject, ['invoice'])
assert.equal(q.attachment, true)
assert.equal(q.unread, true)
assert.equal(q.after, new Date(2026, 0, 31).getTime())
assert.equal(q.before, new Date(2026, 2, 1).getTime())
assert.equal(q.folder, 'Sent Items')
assert.equal(q.mailbox, 'ISS')
assert.deepEqual(q.words, ['budget', 'quarter two'])
// Round trip through the filter panel
assert.deepEqual(parseQuery(formatQuery(q)), q)
// Not search words: kept as text
assert.deepEqual(parseQuery('meeting 10:30 https://x.com').words, ['meeting', '10:30', 'https://x.com'])
assert.ok(isEmpty(parseQuery('   ')))
assert.equal(parseQuery('is:flagged').flagged, true)

// Microsoft: words and people go to $search; filters alone go to $filter
assert.equal(graphSearch(parseQuery('from:jo has:attachment budget')), '"budget" AND from:"jo" AND hasattachments:true')
assert.equal(graphSearch(parseQuery('is:unread has:attachment')), null)
assert.equal(graphFilter(parseQuery('is:unread has:attachment')), 'hasAttachments eq true and isRead eq false')

// Gmail's own words
assert.equal(gmailSearch(parseQuery('from:jo has:attachment is:flagged after:2026-01-31 "two words"')), '"two words" from:jo has:attachment is:starred after:2026/1/31')

// IMAP: conditions chained so the server ANDs them all
assert.deepEqual(imapSearch(parseQuery('budget from:jo')), { text: 'budget', not: { not: { from: 'jo' } } })
assert.deepEqual(imapSearch(parseQuery('')), { all: true })

// IMAP replied / forwarded flags
assert.equal(answeredOf(new Set(['\\Seen', '\\Answered'])), 'reply')
assert.equal(answeredOf(new Set(['$Forwarded'])), 'forward')
assert.equal(answeredOf(new Set(['\\Answered', '$forwarded'])), 'both')
assert.equal(answeredOf(new Set(['\\Seen'])), undefined)

console.log('search tests passed')
