import assert from 'node:assert/strict'
import { teamsAppLink } from '../src/main/links'

const join = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d'
assert.equal(teamsAppLink(join), 'msteams:/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d')
assert.equal(teamsAppLink('https://teams.microsoft.com/meet/123456?p=abc'), 'msteams:/meet/123456?p=abc', 'the newer short meeting links')
assert.equal(teamsAppLink('https://teams.live.com/meet/9876'), 'msteams:/meet/9876')
assert.equal(teamsAppLink('https://teams.microsoft.com/l/chat/0/0'), null, 'only meeting links')
assert.equal(teamsAppLink('https://evil.example/l/meetup-join/x'), null)
assert.equal(teamsAppLink('http://teams.microsoft.com/l/meetup-join/x'), null)
assert.equal(teamsAppLink('not a url'), null)
console.log('links tests passed')
