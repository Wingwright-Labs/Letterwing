import assert from 'node:assert/strict'
import { parseListUnsubscribe } from '../src/shared/unsubscribe'

assert.equal(parseListUnsubscribe(undefined, undefined), undefined)
assert.deepEqual(parseListUnsubscribe('<https://x.example/u?id=1>, <mailto:leave@x.example?subject=stop>', 'List-Unsubscribe=One-Click'), {
  http: 'https://x.example/u?id=1', mailto: { to: 'leave@x.example', subject: 'stop', body: 'unsubscribe' }, oneClick: true
})
assert.deepEqual(parseListUnsubscribe('<https://x.example/u>', undefined), { http: 'https://x.example/u', oneClick: false }, 'no POST header: a page to visit')
assert.deepEqual(parseListUnsubscribe('<mailto:u@x.example>', 'List-Unsubscribe=One-Click'), { mailto: { to: 'u@x.example', subject: 'unsubscribe', body: 'unsubscribe' }, oneClick: false })
assert.equal(parseListUnsubscribe('<http://plain.example/u>', undefined), undefined, 'never plain http')
assert.equal(parseListUnsubscribe('<javascript:alert(1)>', undefined), undefined)
assert.deepEqual(parseListUnsubscribe('<https://x.example/very/\n long>', undefined), { http: 'https://x.example/very/long', oneClick: false }, 'folded header')
console.log('unsubscribe tests passed')
