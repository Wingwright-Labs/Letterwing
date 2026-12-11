/** The quick choices for Send later, worked out from `now` */
export function sendLaterChoices(now = new Date()): { id: string; label: string; at: number }[] {
  const at = (days: number, hour: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() + days)
    d.setHours(hour, 0, 0, 0)
    return d
  }
  const fmt = (d: Date) => d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
  const out: { id: string; label: string; at: number }[] = []
  const inHour = new Date(now.getTime() + 3600_000)
  out.push({ id: 'hour', label: `In 1 hour (${inHour.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })})`, at: inHour.getTime() })
  // Later today, if it's still early enough to mean something
  if (now.getHours() < 16) {
    const d = at(0, 17)
    out.push({ id: 'evening', label: `This afternoon (${fmt(d)})`, at: d.getTime() })
  }
  const tomorrow = at(1, 8)
  out.push({ id: 'tomorrow', label: `Tomorrow morning (${fmt(tomorrow)})`, at: tomorrow.getTime() })
  // Next Monday morning, unless tomorrow is already Monday
  const toMonday = (8 - now.getDay()) % 7 || 7
  if (toMonday > 1) {
    const d = at(toMonday, 8)
    out.push({ id: 'monday', label: `Monday morning (${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, 08:00)`, at: d.getTime() })
  }
  return out
}
