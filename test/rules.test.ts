import assert from 'node:assert/strict'
import type { Account } from '@shared/types'
import * as db from '../src/main/db'
import { alertFolders, alertsFor, forTesting } from '../src/main/rules'
import { ruleMatches } from '../src/shared/ruleMatch'
import { getSettings } from '../src/main/store'

const { toRule, toGraph, keepAlerts, changeAlert } = forTesting
db.openDb(':memory:')
const acc = { id: 'a', kind: 'microsoft', name: 'Work', email: 'me@example.com' } as Account
db.saveFolders(acc.id, [
  { id: 'F1', name: 'Helpdesk', parentId: null, role: 'other', unread: 0, total: 0 },
  { id: 'F2', name: 'Archive copies', parentId: null, role: 'other', unread: 0, total: 0 }
])

// A simple rule made on the web: exact sender, move, stop
const simple = toRule(acc, {
  id: 'r1',
  displayName: 'Helpdesk',
  sequence: 1,
  isEnabled: true,
  conditions: { fromAddresses: [{ emailAddress: { name: 'ISSUE Helpdesk', address: 'helpdesk@example.com' } }], subjectContains: [], hasAttachments: null },
  exceptions: null,
  actions: { moveToFolder: 'F1', stopProcessingRules: true, forwardTo: [], markAsRead: false }
})
assert.deepEqual(simple.from, ['helpdesk@example.com'])
assert.equal(simple.moveTo, 'F1')
assert.equal(simple.stop, true)
assert.equal(simple.markRead, false)
assert.deepEqual(simple.other, [], 'empty and false values from Graph are not "other" parts')

// Saving it back: whole addresses stay an exact-sender condition; only what's set is sent (Microsoft
// replaces conditions and actions whole on update, and refuses empty lists)
const body = toGraph(simple) as { conditions: Record<string, unknown>; actions: Record<string, unknown>; displayName: string }
assert.deepEqual(body.conditions, { fromAddresses: [{ emailAddress: { address: 'helpdesk@example.com' } }] })
assert.deepEqual(body.actions, { stopProcessingRules: true, moveToFolder: 'F1' })

const fresh = toGraph({ ...simple, id: '', from: ['@example.com', 'billing'], moveTo: null, markRead: true, stop: false }) as typeof body
assert.deepEqual(fresh.conditions, { senderContains: ['@example.com', 'billing'] }, 'any partial address: all become "contains", so they stay either-or')
assert.deepEqual(fresh.actions, { stopProcessingRules: false, markAsRead: true })

// Parts this screen can't edit are described, which makes the rule read-only here
const fancy = toRule(acc, {
  id: 'r2',
  displayName: 'Boss',
  sequence: 2,
  isEnabled: false,
  conditions: { senderContains: ['boss'], sentToMe: true, importance: 'high' },
  exceptions: { subjectContains: ['lunch'] },
  actions: { copyToFolder: 'F2', forwardTo: [{ emailAddress: { address: 'phone@example.com' } }], markImportance: 'high' }
})
assert.deepEqual(fancy.from, ['boss'])
assert.deepEqual(fancy.other, [
  "I'm on the To line",
  'Importance is high',
  'Has exceptions ("except if…")',
  'Copy to Archive copies',
  'Forward to phone@example.com',
  'Mark as high importance'
])

// Exact sender AND sender-contains together can't be shown as one either-or list
const both = toRule(acc, {
  id: 'r3',
  displayName: 'Both',
  sequence: 3,
  isEnabled: true,
  conditions: { fromAddresses: [{ emailAddress: { address: 'x@example.com' } }], senderContains: ['example'] },
  actions: { delete: true }
})
assert.deepEqual(both.from, [])
assert.equal(both.other.length, 2)
assert.equal(both.delete, true)

// A contact chosen by name only (no address) is described, so the rule can't be saved without it
const named = toRule(acc, {
  id: 'r4',
  displayName: 'Willem',
  sequence: 4,
  isEnabled: true,
  conditions: { fromAddresses: [{ emailAddress: { name: 'Willem D' } } as never] },
  actions: { moveToFolder: 'F1', stopProcessingRules: true }
})
assert.deepEqual(named.from, [])
assert.deepEqual(named.other, ['From Willem D'])

console.log('rules tests passed')

// Rule alerts ("Set notification"): Letterwing's own, never sent to Microsoft
assert.deepEqual(toGraph({ ...simple, notify: 'alert' }), toGraph(simple), 'the alert stays out of the server rule')
keepAlerts(acc.id, [{ ...simple, notify: 'alert' }, { ...simple, id: 'r2', moveTo: 'F2', notify: 'sound' }, { ...simple, id: 'r3' }, { ...simple, id: 'r4', moveTo: null, notify: 'alert' }])
assert.deepEqual(getSettings().ruleAlerts.map((a) => a.rule.id), ['r1', 'r2'], 'only rules that move mail and notify are kept')
assert.deepEqual(alertFolders(acc.id).sort(), ['F1', 'F2'])
assert.deepEqual(alertsFor(acc.id, 'F1').map((r) => r.notify), ['alert'])
changeAlert(acc.id, 'r2', (r) => ({ ...r, enabled: false }))
assert.deepEqual(alertFolders(acc.id), ['F1'], 'a switched-off rule doesn\'t alert')
changeAlert(acc.id, 'r1', null)
assert.deepEqual(alertsFor(acc.id, 'F1'), [], 'a deleted rule loses its alert')
keepAlerts('other', [{ ...simple, id: 'x', notify: 'sound' }])
assert.equal(getSettings().ruleAlerts.filter((a) => a.accountId === acc.id).length, 1, 'other accounts\' alerts are separate')

// Which rule's mail it is: sender (address or name), subject, attachments
const mail = { from: { name: 'ISSUE Helpdesk', address: 'Helpdesk@Example.com' }, subject: 'Ticket 42 updated', preview: '', hasAttachments: false }
assert.equal(ruleMatches(simple, mail), true, 'sender matches whatever the case')
assert.equal(ruleMatches({ ...simple, from: ['issue helpdesk'] }, mail), true, 'or by name')
assert.equal(ruleMatches({ ...simple, from: ['billing@'] }, mail), false)
assert.equal(ruleMatches({ ...simple, from: [], subjectContains: ['ticket'] }, mail), true)
assert.equal(ruleMatches({ ...simple, subjectContains: ['invoice'] }, mail), false)
assert.equal(ruleMatches({ ...simple, hasAttachments: true }, mail), false)
assert.equal(ruleMatches({ ...simple, from: [], subjectContains: [], hasAttachments: false }, mail), true, 'a rule for all mail')

