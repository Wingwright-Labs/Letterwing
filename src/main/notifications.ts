import { Notification, type NotificationConstructorOptions } from 'electron'
import { getSettings } from './store'

/** Open notifications, so they aren't garbage-collected (and lose their click handler) before they're closed */
const open = new Set<Notification>()

/**
 * Every Letterwing notification goes through here, so Settings → General's auto-hide applies to all of them:
 * the desktop's own timing, a set number of seconds, or staying until closed.
 */
export function showNotification(options: NotificationConstructorOptions, onClick?: () => void): void {
  if (!Notification.isSupported()) return
  const { autoHide } = getSettings()
  const keep = !autoHide.on || autoHide.seconds > 0
  const n = new Notification({ ...options, ...(keep ? { timeoutType: 'never' as const } : {}) })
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
