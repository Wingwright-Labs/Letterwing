import { Notification, type NotificationConstructorOptions } from 'electron'
import { getSettings } from './store'
import { inQuietHours } from '@shared/sounds'

/** Open notifications, so they aren't garbage-collected (and lose their click handler) before they're closed */
const open = new Set<Notification>()

/**
 * Every Letterwing notification goes through here, so Settings → General's auto-hide applies to all of them:
 * the desktop's own timing, a set number of seconds, or staying until closed.
 * In quiet hours (Settings → Sounds) mail alerts aren't shown at all; reminders still are, silently.
 */
export function showNotification(options: NotificationConstructorOptions, onClick?: () => void, kind: 'mail' | 'reminder' = 'reminder'): void {
  if (!Notification.isSupported()) return
  const settings = getSettings()
  const quiet = inQuietHours(settings, new Date())
  if (quiet && kind === 'mail') return
  const { autoHide } = settings
  const keep = !autoHide.on || autoHide.seconds > 0
  const n = new Notification({ ...options, ...(quiet ? { silent: true } : {}), ...(keep ? { timeoutType: 'never' as const } : {}) })
  open.add(n)
  const done = () => open.delete(n)
  n.on('close', done)
  if (onClick) n.on('click', () => (done(), onClick()))
  n.show()
  if (autoHide.on && autoHide.seconds > 0)
    setTimeout(() => {
      if (!open.has(n)) return
      n.close()
      done()
    }, autoHide.seconds * 1000)
}
