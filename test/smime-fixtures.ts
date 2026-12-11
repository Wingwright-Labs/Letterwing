/** Test certificates for the S/MIME tests: an authority and people with .p12 files (not a test itself) */
import forge from 'node-forge'

// A test authority and two people
const keys = () => forge.pki.rsa.generateKeyPair(2048)
const ca = keys()
export const caCert = forge.pki.createCertificate()
caCert.publicKey = ca.publicKey
caCert.serialNumber = '01'
caCert.validity.notBefore = new Date(Date.now() - 86_400_000)
caCert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
caCert.setSubject([{ name: 'commonName', value: 'Letterwing Test CA' }])
caCert.setIssuer(caCert.subject.attributes)
caCert.setExtensions([{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', keyCertSign: true, cRLSign: true }])
caCert.sign(ca.privateKey, forge.md.sha256.create())

export function person(name: string, email: string, serial: string) {
  const k = keys()
  const c = forge.pki.createCertificate()
  c.publicKey = k.publicKey
  c.serialNumber = serial
  c.validity.notBefore = new Date(Date.now() - 86_400_000)
  c.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
  c.setSubject([{ name: 'commonName', value: name }])
  c.setIssuer(caCert.subject.attributes)
  c.setExtensions([
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', emailProtection: true },
    { name: 'subjectAltName', altNames: [{ type: 1, value: email }] }
  ])
  c.sign(ca.privateKey, forge.md.sha256.create())
  // As a .p12 file with a password, the way people get them; 3DES, as Windows exports by default
  const p12 = forge.pkcs12.toPkcs12Asn1(k.privateKey, [c, caCert], 'secret', { algorithm: '3des' })
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary')
}
