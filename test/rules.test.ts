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
// Importance, exceptions on the subject, copy, forward and importance are editable here now; "sent to me" isn't
assert.deepEqual(fancy.other, ["I'm on the To line"])
assert.equal(fancy.importance, 'high')
assert.deepEqual(fancy.exceptSubject, ['lunch'])
assert.equal(fancy.copyTo, 'F2')
assert.deepEqual(fancy.forwardTo, ['phone@example.com'])
assert.equal(fancy.setImportance, 'high')

// Richer rules: size, exceptions, categories, importance, copy and forward, both ways
{
  const rich = toRule(acc, {
    id: 'r5',
    displayName: 'Big mail from suppliers',
    sequence: 5,
    isEnabled: true,
    conditions: { senderContains: ['@supplier.example'], withinSizeRange: { minimumSize: 5120, maximumSize: 2147483647 }, importance: 'normal' },
    exceptions: { fromAddresses: [{ emailAddress: { address: 'ceo@supplier.example' } }], bodyOrSubjectContains: ['urgent'] },
    actions: { assignCategories: ['Suppliers', 'Big'], markImportance: 'low', copyToFolder: 'F2', moveToFolder: 'F1' }
  })
  assert.deepEqual(rich.other, [])
  assert.equal(rich.sizeMin, 5120)
  assert.equal(rich.sizeMax, null, '"at least" comes back without the huge upper end')
  assert.deepEqual(rich.exceptFrom, ['ceo@supplier.example'])
  assert.deepEqual(rich.exceptBodyOrSubject, ['urgent'])
  assert.deepEqual(rich.categories, ['Suppliers', 'Big'])
  const g = toGraph(rich) as { conditions: Record<string, unknown>; exceptions?: Record<string, unknown>; actions: Record<string, unknown> }
  assert.deepEqual(g.conditions, { senderContains: ['@supplier.example'], importance: 'normal', withinSizeRange: { minimumSize: 5120, maximumSize: 2147483647 } })
  assert.deepEqual(g.exceptions, { fromAddresses: [{ emailAddress: { address: 'ceo@supplier.example' } }], bodyOrSubjectContains: ['urgent'] })
  assert.deepEqual(g.actions, { stopProcessingRules: false, moveToFolder: 'F1', copyToFolder: 'F2', assignCategories: ['Suppliers', 'Big'], markImportance: 'low' })
  const small = toGraph({ ...rich, sizeMin: null, sizeMax: 100, exceptFrom: [], exceptBodyOrSubject: [], forwardTo: ['pa@example.com', 'not an address'] }) as typeof g
  assert.deepEqual(small.conditions.withinSizeRange, { minimumSize: 0, maximumSize: 100 })
  assert.equal(small.exceptions, undefined, 'no exceptions: none sent')
  assert.deepEqual(small.actions.forwardTo, [{ emailAddress: { address: 'pa@example.com' } }])
  // Exceptions and actions Letterwing doesn't edit are still described
  const odd = toRule(acc, { id: 'r6', displayName: 'x', sequence: 6, isEnabled: true, conditions: { subjectContains: ['a'] }, exceptions: { isAutomaticReply: true }, actions: { redirectTo: [{ emailAddress: { address: 'r@example.com' } }], forwardTo: [{ emailAddress: { name: 'Only a name' } }] } })
  assert.deepEqual(odd.other, ['Except if is an automatic reply', 'Redirect to r@example.com', 'Forward to Only a name'])
  assert.deepEqual(odd.forwardTo, [], 'forwarding to a name with no address stays described, not dropped')
  console.log('richer rules: passed')
}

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


// ---- Run now: strict matching, as Exchange does it ----
{
  const { cantRun, matchesForRun } = await import('../src/shared/ruleMatch')
  const { runRule } = await import('../src/main/rules')
  const { GraphConnector } = await import('../src/main/connectors/graph')
  const msg = (over: Partial<import('../src/shared/ruleMatch').RuleCandidate> = {}) => ({
    id: 'm',
    subject: 'Ticket 42 updated',
    from: { name: 'ISSUE Helpdesk', address: 'helpdesk@example.com' },
    to: [{ name: 'Me', address: 'me@example.com' }],
    hasAttachments: false,
    isRead: false,
    body: 'Hello there',
    importance: 'normal' as const,
    size: 0,
    categories: [] as string[],
    ...over
  })
  const rule = { ...simple, from: ['helpdesk@example.com'] }
  assert.equal(matchesForRun(rule, msg()), true)
  assert.equal(matchesForRun(rule, msg({ from: { name: '', address: 'HelpDesk@Example.com' } })), true, 'addresses match whatever the case')
  assert.equal(matchesForRun(rule, msg({ from: { name: 'helpdesk@example.com', address: 'spoof@evil.test' } })), false, 'an exact address is the address, not the name')
  assert.equal(matchesForRun({ ...rule, from: ['@example.com'] }, msg()), true, 'part of an address')
  assert.equal(matchesForRun({ ...rule, sentTo: ['boss@example.com'] }, msg()), false, 'every kind of condition must match')
  assert.equal(matchesForRun({ ...rule, sentTo: ['boss@example.com'] }, msg({ to: [{ name: '', address: 'boss@example.com' }] })), true, 'Cc counts as sent to')
  assert.equal(matchesForRun({ ...rule, bodyOrSubjectContains: ['there'] }, msg()), true, 'the body is checked')
  assert.equal(matchesForRun({ ...rule, bodyOrSubjectContains: ['invoice'] }, msg()), false)
  assert.equal(matchesForRun({ ...rule, hasAttachments: true }, msg()), false)
  assert.equal(matchesForRun({ ...rule, importance: 'high' }, msg()), false, 'importance must match')
  assert.equal(matchesForRun({ ...rule, importance: 'high' }, msg({ importance: 'high' })), true)
  assert.equal(matchesForRun({ ...rule, sizeMin: 100 }, msg({ size: 50 * 1024 })), false, 'too small')
  assert.equal(matchesForRun({ ...rule, sizeMin: 100, sizeMax: 200 }, msg({ size: 150 * 1024 })), true)
  assert.equal(matchesForRun({ ...rule, sizeMax: 200 }, msg({ size: 300 * 1024 })), false, 'too big')
  assert.equal(matchesForRun({ ...rule, exceptSubject: ['ticket'] }, msg()), false, 'an exception keeps the rule off')
  assert.equal(matchesForRun({ ...rule, exceptSubject: ['invoice'] }, msg()), true)
  assert.equal(matchesForRun({ ...rule, exceptFrom: ['helpdesk@example.com'] }, msg()), false)
  assert.equal(matchesForRun({ ...rule, exceptBodyOrSubject: ['there'] }, msg()), false, 'exceptions check the body too')
  assert.equal(matchesForRun({ ...rule, exceptFrom: [], exceptSubject: [''] }, msg()), true, 'empty exceptions never match')
  assert.match(cantRun({ ...rule, forwardTo: ['x@example.com'] }) ?? '', /forwards/, 'no mass-forwarding of old mail')
  assert.equal(cantRun({ ...rule, moveTo: null, categories: ['Helpdesk'] }), null, 'categorising alone can be run')
  assert.equal(cantRun({ ...simple, from: [], subjectContains: [], sentTo: [], bodyOrSubjectContains: [], hasAttachments: false, importance: 'high' }), null, 'importance alone is a condition')

  const all = { ...simple, from: [], subjectContains: [], sentTo: [], bodyOrSubjectContains: [], hasAttachments: false }
  assert.match(cantRun(all) ?? '', /no conditions/, 'a rule for all mail would move every message: not run')
  assert.match(cantRun({ ...rule, moveTo: null, markRead: false, delete: false }) ?? '', /nothing to run/)
  assert.match(cantRun({ ...rule, other: ['Forward to x'] }) ?? '', /Outlook/)
  assert.equal(cantRun(rule), null)

  // Against a fake Graph: pages are followed, only matches are marked read and moved, the target folder is skipped
  db.saveFolders(acc.id, [
    { id: 'INBOX', name: 'Inbox', parentId: null, role: 'inbox', unread: 0, total: 0 },
    { id: 'F1', name: 'Helpdesk', parentId: null, role: 'other', unread: 0, total: 0 },
    { id: 'TRASH', name: 'Deleted Items', parentId: null, role: 'trash', unread: 0, total: 0 },
    { id: 'DRAFTS', name: 'Drafts', parentId: null, role: 'drafts', unread: 0, total: 0 }
  ])
  const seen: string[] = []
  const posted: { method: string; url: string; body?: unknown }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = decodeURIComponent(String(url))
    if (u.endsWith('/$batch')) {
      const reqs = (JSON.parse(String(init?.body)) as { requests: { id: string; method: string; url: string; body?: unknown }[] }).requests
      posted.push(...reqs)
      return new Response(JSON.stringify({ responses: reqs.map((r) => ({ id: r.id, status: 200 })) }))
    }
    seen.push(u)
    if (u.includes('/mailFolders/INBOX/messages') && !u.includes('page=2'))
      return new Response(
        JSON.stringify({
          value: [
            { id: 'a', subject: 'Ticket 1', from: { emailAddress: { address: 'helpdesk@example.com' } }, isRead: false },
            { id: 'b', subject: 'Lunch', from: { emailAddress: { address: 'friend@example.com' } }, isRead: false }
          ],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/INBOX/messages?page=2'
        })
      )
    if (u.includes('page=2')) return new Response(JSON.stringify({ value: [{ id: 'c', subject: 'Ticket 2', from: { emailAddress: { address: 'helpdesk@example.com' } }, isRead: true }] }))
    return new Response(JSON.stringify({ value: [] }))
  }) as typeof fetch
  const c = new GraphConnector(acc, async () => 'token')
  const r = await runRule(acc, { ...rule, markRead: true }, null, c)
  globalThis.fetch = realFetch
  assert.deepEqual(r, { folders: 1, checked: 3, matched: 2 }, 'all folders: only Inbox here (not Helpdesk, the target, nor Drafts or Deleted Items)')
  {
    // Mail history: one line per message the rule acted on, under the rule's name
    const db = await import('../src/main/db')
    const lines = db.listActivity({ kind: 'rules' })
    assert.equal(lines.length, 2, 'both matches are in Mail history')
    assert.ok(lines.every((l) => l.cause === `rule:${rule.name}` && l.action === 'move' && l.fromFolder === 'Inbox'), JSON.stringify(lines))
    assert.equal(lines.find((l) => l.subject === 'Ticket 1')?.detail, 'marked read', 'the unread one was also marked read')
    assert.equal(lines.find((l) => l.subject === 'Ticket 2')?.detail, undefined, 'the read one only moved')
    db.clearActivity()
  }
  assert.ok(!seen.some((u) => u.includes('$select=') && u.includes('body')), 'the body is only fetched when the rule needs it')
  assert.deepEqual(
    posted.filter((p) => p.method === 'PATCH').map((p) => p.url),
    ['/me/messages/a'],
    'only unread matches are marked read'
  )
  assert.deepEqual(
    posted.filter((p) => p.method === 'POST').map((p) => [p.url, (p.body as { destinationId: string }).destinationId]),
    [
      ['/me/messages/a/move', 'F1'],
      ['/me/messages/c/move', 'F1']
    ],
    'matches are moved to the rule\'s folder'
  )
  await assert.rejects(runRule(acc, all, ['INBOX'], c), /no conditions/)

  // Copy, categorise and set importance: only what would change is sent; size is asked for only when needed
  {
    const sent: { method: string; url: string; body?: Record<string, unknown> }[] = []
    const asked: string[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const u = decodeURIComponent(String(url))
      if (u.endsWith('/$batch')) {
        const reqs = (JSON.parse(String(init?.body)) as { requests: ((typeof sent)[number] & { id: string })[] }).requests
        sent.push(...reqs)
        return new Response(JSON.stringify({ responses: reqs.map((r) => ({ id: r.id, status: 200 })) }))
      }
      asked.push(u)
      if (u.includes('/mailFolders/INBOX/messages'))
        return new Response(
          JSON.stringify({
            value: [
              { id: 'a', subject: 'Ticket 1', from: { emailAddress: { address: 'helpdesk@example.com' } }, isRead: true, categories: ['helpdesk'], importance: 'normal', singleValueExtendedProperties: [{ id: 'Integer 0xe08', value: String(300 * 1024) }] },
              { id: 'b', subject: 'Ticket 2', from: { emailAddress: { address: 'helpdesk@example.com' } }, isRead: true, categories: ['Red'], importance: 'high', singleValueExtendedProperties: [{ id: 'Integer 0xe08', value: String(10 * 1024) }] }
            ]
          })
        )
      return new Response(JSON.stringify({ value: [] }))
    }) as typeof fetch
    const r2 = await runRule(acc, { ...rule, moveTo: null, copyTo: 'F2', categories: ['Helpdesk'], setImportance: 'high', sizeMin: 100 }, ['INBOX'], c)
    globalThis.fetch = realFetch
    assert.deepEqual(r2, { folders: 1, checked: 2, matched: 1 }, 'b is too small')
    assert.ok(asked.some((u) => u.includes("Integer 0x0E08")), 'size was asked for')
    assert.deepEqual(sent.map((x) => [x.method, x.url]), [['POST', '/me/messages/a/copy'], ['PATCH', '/me/messages/a']])
    assert.deepEqual(sent[1].body, { importance: 'high' }, 'it already had the category (any case): only importance changes')
    assert.ok(!sent.some((x) => x.url.endsWith('/move')), 'nothing moved')
    console.log('run now with copy, categories and importance: passed')
  }
}
