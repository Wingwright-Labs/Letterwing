import assert from 'node:assert/strict'
import { safeStorage } from 'electron'
import { getSecret, KeyringError, setSecret } from '../src/main/store'

// A pretend keyring: "encrypts" by prefixing, and can be switched to a different/locked one
let keyring = 'kwallet'
Object.assign(safeStorage, {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (v: string) => Buffer.from(`${keyring}:${v}`),
  decryptString: (b: Buffer) => {
    const s = b.toString()
    if (!s.startsWith(`${keyring}:`)) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.')
    return s.slice(keyring.length + 1)
  }
})

// Nothing saved: really not signed in
assert.equal(getSecret('acc1', 'Work'), null)

setSecret('acc1', 'token-1')
assert.equal(getSecret('acc1', 'Work'), 'token-1')

// The keyring that answers can't decrypt it (locked, or GNOME Keyring answered instead of KWallet):
// a KeyringError that says the account is fine, never "not signed in"
keyring = 'gnome-empty'
assert.throws(() => getSecret('acc1', 'Work'), (e: unknown) => {
  assert.ok(e instanceof KeyringError)
  assert.match((e as Error).message, /^Work: Letterwing can't unlock your saved sign-in/)
  assert.match((e as Error).message, /don't remove it/)
  assert.match((e as Error).message, /tried "gnome_libsecret"/)
  return true
})
// Other accounts' unreadable secrets don't get in the way of a missing one
assert.equal(getSecret('acc2'), null)

// Once the right keyring is back, the same saved sign-in works again
keyring = 'kwallet'
assert.equal(getSecret('acc1'), 'token-1')
console.log('keyring ok')
