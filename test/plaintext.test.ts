import assert from 'node:assert/strict'
import { checkCalendarUrl, checkSecurity, isThisComputer } from '../src/main/plaintext'

for (const h of ['localhost', '127.0.0.1', '127.0.0.53', '::1', '[::1]']) assert.ok(isThisComputer(h), h)
for (const h of ['mail.example.com', '10.0.0.5', '192.168.1.2', 'localhost.evil.com', '127.0.0.1.evil.com']) assert.ok(!isThisComputer(h), h)
// "None" sends the password in the clear: only to this computer
assert.doesNotThrow(() => checkSecurity({ host: '127.0.0.1', port: 1143, security: 'none' }, 'Incoming (IMAP)'))
assert.throws(() => checkSecurity({ host: 'mail.example.com', port: 143, security: 'none' }, 'Incoming (IMAP)'), /unencrypted/)
assert.doesNotThrow(() => checkSecurity({ host: 'mail.example.com', port: 587, security: 'starttls' }, 'Outgoing (SMTP)'))
// CalDAV gets a password: https only (or this computer)
assert.doesNotThrow(() => checkCalendarUrl('https://dav.example.com/'))
assert.doesNotThrow(() => checkCalendarUrl('http://localhost:5232/'))
assert.throws(() => checkCalendarUrl('http://dav.example.com/'), /https/)
console.log('plaintext tests passed')
