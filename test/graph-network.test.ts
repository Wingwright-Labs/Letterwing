/**
 * GraphConnector on a flaky connection (global fetch replaced): dropped requests are retried when it's
 * safe to send them twice, and a request that never gets through says why in plain words.
 */
import assert from 'node:assert/strict'
import type { Account } from '../src/shared/types'
import { GraphConnector } from '../src/main/connectors/graph'

let drops = 0 // how many of the next requests fail before reaching the server
let calls = 0
const dropped = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET', message: 'read ECONNRESET' } })
globalThis.fetch = (async () => {
  calls++
  if (drops > 0) {
    drops--
    throw dropped()
  }
  return new Response(JSON.stringify({ mail: 'me@work.test' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch

const account = { id: 'm', kind: 'microsoft', name: 'Work', email: 'me@work.test', label: 'W', color: '#000', auth: 'oauth' } as Account
const c = new GraphConnector(account, async () => 'token')

// Two drops, then it gets through: the caller never notices
drops = 2
calls = 0
assert.deepEqual(await c.call('/me'), { mail: 'me@work.test' })
assert.equal(calls, 3)

// Three drops in a row: a clear message instead of "fetch failed"
drops = 3
calls = 0
await assert.rejects(c.call('/me'), /^Error: Couldn't reach Microsoft 365 \(the connection dropped\)\. Check your internet connection/)
assert.equal(calls, 3)

// A POST that may have reached the server (sending, moving) is not sent twice
drops = 1
calls = 0
await assert.rejects(c.call('/me/sendMail', { method: 'POST', body: '{}' }), /Couldn't reach Microsoft 365/)
assert.equal(calls, 1)
drops = 0

// ...unless the caller says it's safe (a $batch of reads)
drops = 1
calls = 0
await c.call('/$batch', { method: 'POST', body: '{}' }, { safe: true })
assert.equal(calls, 2)

// An unknown cause still says something useful
drops = 3
globalThis.fetch = (async () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: { message: 'certificate has expired' } })
}) as typeof fetch
await assert.rejects(c.call('/me'), /Couldn't reach Microsoft 365 \(certificate has expired\)/)

console.log('graph network tests passed')
