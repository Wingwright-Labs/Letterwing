export type SettingsTab = 'general' | 'theme' | 'sounds' | 'keyboard' | 'accounts' | 'rules' | 'calendars'

/**
 * Every setting, for the search box in Settings: which tab it's on, its name, the text to find on that tab
 * (to scroll to it), and other words people might search for.
 */
export const SETTINGS_INDEX: { tab: SettingsTab; name: string; find: string; words: string }[] = [
  { tab: 'general', name: 'Layout', find: 'Layout', words: 'window narrow phone fit' },
  { tab: 'general', name: 'Appearance: light or dark', find: 'Appearance', words: 'theme dark mode light mode system' },
  { tab: 'general', name: 'Reading pane', find: 'Reading pane', words: 'preview right bottom off' },
  { tab: 'general', name: 'Density', find: 'Density', words: 'compact comfortable spacing rows' },
  { tab: 'general', name: 'Sync every', find: 'Sync every', words: 'refresh check for new mail interval minutes' },
  { tab: 'general', name: 'Always load remote images', find: 'Always load remote images', words: 'pictures tracking privacy' },
  { tab: 'general', name: 'Show messages as conversations', find: 'Show messages as conversations', words: 'threads grouping' },
  { tab: 'general', name: 'Keep mail on this computer', find: 'Keep mail on this computer', words: 'cache offline storage download months year disk space' },
  { tab: 'accounts', name: 'Signed and encrypted mail (S/MIME certificate)', find: 'Signed and encrypted mail', words: 'smime s/mime certificate sign encrypt pfx p12 digital signature' },
  { tab: 'general', name: 'Encrypt mail on this computer', find: 'Encrypt mail on this computer', words: 'encryption security privacy keyring protect disk cache' },
  { tab: 'general', name: 'Download full messages for reading offline', find: 'Download full messages', words: 'offline bodies cache prefetch' },
  { tab: 'general', name: 'Clicking a conversation shows', find: 'Clicking a conversation shows', words: 'thread newest latest expand' },
  { tab: 'general', name: 'Email colours', find: 'Email colours', words: 'dark emails as designed original' },
  { tab: 'general', name: 'Fonts and size', find: 'App font', words: 'typeface mail font size text' },
  { tab: 'general', name: 'Undo send', find: 'Undo send', words: 'delay cancel take back sending seconds' },
  { tab: 'general', name: 'Mark messages as read', find: 'Mark messages as read', words: 'unread timer delay seconds minutes' },
  { tab: 'general', name: 'Desktop notifications for new mail', find: 'Desktop notification for new mail', words: 'alerts popups toasts' },
  { tab: 'general', name: 'Hide notifications by themselves', find: 'Hide notifications by themselves', words: 'auto-hide autohide timeout dismiss stay' },
  { tab: 'general', name: 'Unread count on the icon', find: 'Show the number of unread messages', words: 'badge taskbar dock bubble' },
  { tab: 'general', name: 'When I close the window', find: 'When I close the window', words: 'close button tray minimise minimize quit exit' },
  { tab: 'general', name: 'Blocked senders', find: 'Blocked senders', words: 'block spam unblock' },
  { tab: 'general', name: 'Mail links (default mail app)', find: 'Mail links', words: 'mailto default email program' },
  { tab: 'general', name: 'Updates', find: 'Updates', words: 'update version automatic' },
  { tab: 'theme', name: 'Theme presets', find: 'Presets', words: 'colours colors accent look' },
  { tab: 'theme', name: 'Custom colours (CSS variables)', find: 'Advanced: raw CSS variables', words: 'colours colors css' },
  { tab: 'sounds', name: 'Volume', find: 'Volume', words: 'loud quiet sound level' },
  { tab: 'sounds', name: 'Sounds for new mail, reminders, sent', find: 'Sounds', words: 'notification sound tone chime' },
  { tab: 'sounds', name: 'A sound for each mailbox', find: 'Each mailbox', words: 'per account sound' },
  { tab: 'sounds', name: 'Sounds for particular senders', find: 'Particular senders', words: 'vip domain sound' },
  { tab: 'sounds', name: 'Quiet hours', find: 'Quiet hours', words: 'night silent do not disturb' },
  { tab: 'sounds', name: 'Your sound files', find: 'Your sound files', words: 'custom wav mp3 own sound' },
  { tab: 'keyboard', name: 'Keyboard shortcuts', find: '', words: 'keys hotkeys bindings shortcuts' },
  { tab: 'accounts', name: 'Accounts', find: 'Accounts', words: 'mailbox email address remove' },
  { tab: 'accounts', name: 'Add account', find: '+ Add account', words: 'new mailbox gmail microsoft imap' },
  { tab: 'accounts', name: 'Sign in again', find: 'Sign in again', words: 'password login token expired' },
  { tab: 'accounts', name: 'Out of office (automatic replies)', find: 'Accounts', words: 'ooo vacation holiday away leave automatic reply' },
  { tab: 'accounts', name: 'Open Teams meetings with', find: 'Open Teams meetings with', words: 'teams meeting join link app profile launcher browser msteams' },
  { tab: 'accounts', name: 'Signatures', find: 'Signature for new mails', words: 'signature replies forwards' },
  { tab: 'accounts', name: 'Mailbox name, badge and colour', find: 'Accounts', words: 'label tag three letter colour color' },
  { tab: 'rules', name: 'Mail rules', find: '+ New rule', words: 'filters move automatically inbox rules alert notification sound notify' },
  { tab: 'calendars', name: 'Working hours', find: 'Working hours', words: 'day start end' },
  { tab: 'calendars', name: 'Colour events by calendar or mailbox', find: 'Colour events by', words: 'color colour event account mailbox badge calendar' },
  { tab: 'calendars', name: 'Reminders', find: 'Reminders', words: 'minutes before alert' },
  { tab: 'calendars', name: 'Reminder notifications per calendar', find: 'Reminder notifications', words: 'which calendars notify' },
  { tab: 'calendars', name: 'Subscribed calendars', find: 'Subscribed calendars', words: 'ics webcal holidays' }
]

/** Settings matching every word typed, best (name) matches first */
export function searchSettings(query: string): typeof SETTINGS_INDEX {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const hay = (e: (typeof SETTINGS_INDEX)[number]) => `${e.name} ${e.words} ${e.tab}`.toLowerCase()
  return SETTINGS_INDEX.filter((e) => words.every((w) => hay(e).includes(w))).sort(
    (a, b) => Number(!words.every((w) => a.name.toLowerCase().includes(w))) - Number(!words.every((w) => b.name.toLowerCase().includes(w)))
  )
}
