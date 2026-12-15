/**
 * Which release file a non-self-updating install should download, and how to install it.
 * Names follow electron-builder's artifact naming for our artifactName pattern
 * (${productName}-${version}-${os}-${arch}.${ext}); see builder-util getArtifactArchName.
 */

export type InstallKind = 'deb' | 'rpm' | 'pacman' | 'tar.gz' | 'portable'

const ARCH_NAMES: Record<InstallKind, Partial<Record<string, string>>> = {
  deb: { x64: 'amd64', arm64: 'arm64' },
  rpm: { x64: 'x86_64', arm64: 'aarch64' },
  pacman: { x64: 'x64', arm64: 'aarch64' },
  'tar.gz': { x64: 'x64', arm64: 'arm64' },
  portable: { x64: 'x64' }
}

/** The release file name for this kind of install on this CPU, or null if we don't build one. */
export function assetName(kind: InstallKind, arch: string, version: string): string | null {
  const a = ARCH_NAMES[kind][arch]
  if (!a) return null
  if (kind === 'portable') return `Letterwing-${version}-portable-${a}.exe`
  return `Letterwing-${version}-linux-${a}.${kind}`
}

/** A command the user can paste to install a downloaded package, if there is one. */
export function installCommand(kind: InstallKind, file: string, opts: { zypper?: boolean } = {}): string | null {
  const q = `"${file.replace(/"/g, '\\"')}"`
  switch (kind) {
    case 'deb':
      return `sudo apt install ${q}`
    case 'rpm':
      return opts.zypper ? `sudo zypper install ${q}` : `sudo dnf install ${q}`
    case 'pacman':
      return `sudo pacman -U ${q}`
    default:
      return null
  }
}

/** A file's SHA-512 (hex) from a sha512sum listing ("<hex>  <name>", or "<hex> *<name>" in binary mode) */
export function expectedSum(listing: string, name: string): string | null {
  for (const line of listing.split(/\r?\n/)) {
    const m = /^([0-9a-f]{128}) [ *](.+)$/i.exec(line.trim())
    if (m && m[2] === name) return m[1].toLowerCase()
  }
  return null
}

/** Whether version a is newer than b: 0.1.57 > 0.1.57-beta.2 > 0.1.57-beta.1 > 0.1.56 */
export function isNewer(a: string, b: string): boolean {
  const [ma, pa = ''] = a.split(/-(.*)/s)
  const [mb, pb = ''] = b.split(/-(.*)/s)
  const na = ma.split('.').map((n) => parseInt(n, 10) || 0)
  const nb = mb.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) if ((na[i] ?? 0) !== (nb[i] ?? 0)) return (na[i] ?? 0) > (nb[i] ?? 0)
  // Same version: the release is newer than its betas, and beta.10 newer than beta.9
  if (!pa || !pb) return !pa && !!pb
  const xa = pa.split('.')
  const xb = pb.split('.')
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined || xb[i] === undefined) return xb[i] === undefined
    if (xa[i] === xb[i]) continue
    const da = /^\d+$/.test(xa[i])
    const db = /^\d+$/.test(xb[i])
    if (da && db) return Number(xa[i]) > Number(xb[i])
    return da === db ? xa[i] > xb[i] : !da
  }
  return false
}
