import assert from 'node:assert/strict'
import { expectedSum } from '../src/main/updateAsset'

const a = 'a'.repeat(128)
const b = 'B'.repeat(128)
const listing = `${a}  Letterwing-1.0.0-linux-amd64.deb\n${b} *Letterwing-1.0.0-linux-x86_64.rpm\r\n${'c'.repeat(64)}  short.txt\n`
assert.equal(expectedSum(listing, 'Letterwing-1.0.0-linux-amd64.deb'), a)
assert.equal(expectedSum(listing, 'Letterwing-1.0.0-linux-x86_64.rpm'), b.toLowerCase(), 'binary-mode line, upper-case hex')
assert.equal(expectedSum(listing, 'short.txt'), null, 'not a SHA-512')
assert.equal(expectedSum(listing, 'Letterwing-1.0.0-linux-amd64.deb.part'), null)
assert.equal(expectedSum(listing, 'missing.deb'), null)
console.log('update checksum tests passed')
