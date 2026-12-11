/** Release notes from CHANGELOG.md: "## 0.1.34" sections, newest first */
export function releaseNotes(changelog: string): { version: string; text: string }[] {
  return changelog
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const nl = part.indexOf('\n')
      return { version: part.slice(0, nl).trim(), text: part.slice(nl + 1).trim() }
    })
    .filter((s) => /^\d+(\.\d+)*$/.test(s.version))
}

/** -1, 0 or 1, comparing dotted version numbers */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return Math.sign(d)
  }
  return 0
}

/** The notes to show after updating from `seen` to `current` (just `current`'s when `seen` isn't known) */
export function notesSince(changelog: string, seen: string | undefined, current: string): { version: string; text: string }[] {
  return releaseNotes(changelog).filter((s) => compareVersions(s.version, current) <= 0 && (seen ? compareVersions(s.version, seen) > 0 : s.version === current))
}
