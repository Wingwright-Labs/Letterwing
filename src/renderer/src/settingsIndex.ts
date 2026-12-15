export type SettingsTab = 'general' | 'appearance' | 'reading' | 'writing' | 'notifications' | 'storage' | 'sounds' | 'keyboard' | 'accounts' | 'rules' | 'history' | 'calendars' | 'manage' | 'surprises' | 'about'

/** The sidebar, in order */
export const SETTINGS_TABS: [SettingsTab, string][] = [
  ['general', 'General'],
  ['appearance', 'Appearance'],
  ['reading', 'Reading'],
  ['writing', 'Writing'],
  ['notifications', 'Notifications'],
  ['storage', 'Storage and privacy'],
  ['sounds', 'Sounds'],
  ['keyboard', 'Keyboard'],
  ['accounts', 'Accounts'],
  ['rules', 'Rules'],
  ['history', 'Mail history'],
  ['calendars', 'Calendars'],
  ['manage', 'Manage'],
  ['surprises', 'Little surprises'],
  ['about', 'About']
]

/**
 * Every setting, for the search box in Settings: which tab it's on, its name, the text to find on that tab
 * (to scroll to it), and other words people might search for.
 */
export const SETTINGS_INDEX: { tab: SettingsTab; name: string; find: string; words: string }[] = [
  { tab: 'appearance', name: 'Layout', find: 'Layout', words: 'window narrow phone fit' },
  { tab: 'appearance', name: 'Appearance: light or dark', find: 'Light or dark', words: 'theme dark mode light mode system' },
  { tab: 'appearance', name: 'Reading pane', find: 'Reading pane', words: 'preview right bottom off' },
  { tab: 'appearance', name: 'Density', find: 'Density', words: 'compact comfortable spacing rows' },
  { tab: 'appearance', name: 'Zoom', find: 'Zoom', words: 'bigger smaller scale size magnify larger accessibility' },
  { tab: 'storage', name: 'Save mail in', find: 'Save mail in', words: 'folder downloads documents save as eml msg pdf export location default where files' },
  { tab: 'storage', name: 'Sync every', find: 'Sync every', words: 'refresh check for new mail interval minutes' },
  { tab: 'storage', name: 'Always load remote images', find: 'Always load remote images', words: 'pictures tracking privacy' },
  { tab: 'reading', name: 'Show messages as conversations', find: 'Show messages as conversations', words: 'threads grouping' },
  { tab: 'storage', name: 'Keep mail on this computer', find: 'Keep mail on this computer', words: 'cache offline storage download months year disk space' },
  { tab: 'accounts', name: 'Signed and encrypted mail (S/MIME certificate)', find: 'Signed and encrypted mail', words: 'smime s/mime certificate sign encrypt pfx p12 digital signature' },
  { tab: 'storage', name: 'Encrypt mail on this computer', find: 'Encrypt mail on this computer', words: 'encryption security privacy keyring protect disk cache' },
  { tab: 'storage', name: 'Download full messages for reading offline', find: 'Download full messages', words: 'offline bodies cache prefetch' },
  { tab: 'reading', name: 'Clicking a conversation shows', find: 'Clicking a conversation shows', words: 'thread newest latest expand' },
  { tab: 'reading', name: 'Text size when reading', find: 'Text size when reading', words: 'font bigger smaller larger zoom message size eyes accessibility' },
  { tab: 'reading', name: 'Email colours', find: 'Email colours', words: 'dark emails as designed original' },
  { tab: 'surprises', name: 'Little surprises', find: 'Little surprises', words: 'easter eggs fun animations milestones santa moon paper plane about flutter confetti hidden birthday coffee sunglasses fireworks heart' },
  { tab: 'surprises', name: 'Flight log', find: 'Flight log', words: 'stats statistics numbers sent received mails count streak busiest day incoming mailbox' },
  { tab: 'appearance', name: 'App font', find: 'App font', words: 'typeface font text' },
  { tab: 'writing', name: 'Font and size for new mails', find: 'Font for new mails', words: 'typeface mail font size text pt' },
  { tab: 'writing', name: 'Turn :-) into 🙂 as you type', find: 'Turn :-) into', words: 'emoji smiley smileys emoticon auto autocorrect faces' },
  { tab: 'writing', name: 'Write mail in its own window', find: 'Write mail in its own window', words: 'separate window pop out popout new window compose writing' },
  { tab: 'writing', name: 'Undo send', find: 'Undo send', words: 'delay cancel take back sending seconds' },
  { tab: 'reading', name: 'Mark messages as read', find: 'Mark messages as read', words: 'unread timer delay seconds minutes' },
  { tab: 'notifications', name: 'Desktop notifications for new mail', find: 'Desktop notification for new mail', words: 'alerts popups toasts' },
  { tab: 'notifications', name: 'Hide notifications by themselves', find: 'Hide notifications by themselves', words: 'auto-hide autohide timeout dismiss stay' },
  { tab: 'notifications', name: 'Unread count on the icon', find: 'Unread count on the icon', words: 'badge taskbar dock bubble' },
  { tab: 'general', name: 'When I close the window', find: 'When I close the window', words: 'close button tray minimise minimize quit exit' },
  { tab: 'general', name: 'Start with the computer', find: 'Start with the computer', words: 'startup login autostart boot launch tray hidden' },
  { tab: 'storage', name: 'Blocked senders', find: 'Blocked senders', words: 'block spam unblock' },
  { tab: 'general', name: 'Mail links (default mail app)', find: 'Default mail app', words: 'mailto default email program' },
  { tab: 'about', name: 'Diagnostics', find: 'Diagnostics', words: 'log logs bug report problem support troubleshoot version error' },
  { tab: 'about', name: 'Updates', find: 'Check for updates automatically', words: 'update version automatic' },
  { tab: 'about', name: 'Get beta versions', find: 'Get beta versions', words: 'beta pre-release prerelease early test channel try new versions first' },
  { tab: 'about', name: 'Version', find: 'Version', words: 'about which version electron' },
  { tab: 'appearance', name: 'Theme presets', find: 'Preset', words: 'colours colors accent look' },
  { tab: 'appearance', name: 'Custom colours (CSS variables)', find: 'Advanced: raw CSS variables', words: 'colours colors css' },
  { tab: 'sounds', name: 'Volume', find: 'Volume', words: 'loud quiet sound level' },
  { tab: 'sounds', name: 'Sounds for new mail, reminders, sent', find: 'Sounds', words: 'notification sound tone chime' },
  { tab: 'sounds', name: 'A sound for each mailbox', find: 'Each mailbox', words: 'per account sound' },
  { tab: 'sounds', name: 'Sounds for particular senders', find: 'Particular senders', words: 'vip domain sound' },
  { tab: 'sounds', name: 'Quiet hours', find: 'Quiet hours', words: 'night silent do not disturb' },
  { tab: 'sounds', name: 'Your sound files', find: 'Your sound files', words: 'custom wav mp3 own sound' },
  { tab: 'keyboard', name: 'Keyboard shortcuts', find: '', words: 'keys hotkeys bindings shortcuts' },
  { tab: 'accounts', name: 'Accounts', find: '+ Add account', words: 'mailbox email address remove' },
  { tab: 'accounts', name: 'Add account', find: '+ Add account', words: 'new mailbox gmail microsoft imap' },
  { tab: 'accounts', name: 'Sign in again', find: 'Sign in again', words: 'password login token expired' },
  { tab: 'accounts', name: 'Out of office (automatic replies)', find: 'Out of office', words: 'ooo vacation holiday away leave automatic reply' },
  { tab: 'accounts', name: 'Open Teams meetings with', find: 'Open Teams meetings with', words: 'teams meeting join link app profile launcher browser msteams' },
  { tab: 'accounts', name: 'Signatures', find: 'Signatures', words: 'signature replies forwards several named more than one' },
  { tab: 'accounts', name: 'Mailbox name, badge and colour', find: 'Edit', words: 'label tag three letter colour color' },
  { tab: 'rules', name: 'Mail rules', find: '+ New rule', words: 'filters move automatically inbox rules alert notification sound notify' },
  { tab: 'general', name: 'Undo bar after delete, move or archive', find: 'Undo bar', words: 'undo delete move archive seconds take back how long' },
  { tab: 'general', name: 'Export or import settings', find: 'Export settings', words: 'backup back up restore move another computer file import export json' },
  { tab: 'writing', name: 'Ask before sending without an attachment', find: 'Ask before sending without an attachment', words: 'forgot attachment attached check warning reminder' },
  { tab: 'writing', name: 'Look people up in the company address book', find: 'Look people up in the company address book', words: 'directory gal global address list contacts colleagues organisation autocomplete lookup' },
  { tab: 'reading', name: 'Morning and afternoon for Snooze and Follow up', find: 'Tomorrow morning is at', words: 'snooze follow up reminder default time hour send later morning afternoon' },
  { tab: 'manage', name: 'Templates', find: 'Templates', words: 'template saved text quick reply delete rename' },
  { tab: 'manage', name: 'Saved searches', find: 'Saved searches', words: 'search saved delete rename' },
  { tab: 'manage', name: 'Hidden folders', find: 'Hidden folders', words: 'hide hidden folder show unhide' },
  { tab: 'manage', name: 'Muted conversations', find: 'Muted conversations', words: 'mute muted unmute silent conversation thread' },
  { tab: 'history', name: 'Mail history', find: 'What handled your mail', words: 'audit log activity what happened rule moved marked read why folder history' },
  { tab: 'history', name: 'Keep history for', find: 'Keep history for', words: 'audit log activity days clear' },
  { tab: 'calendars', name: 'Working hours', find: 'Day starts', words: 'day start end' },
  { tab: 'calendars', name: 'Colour events by calendar or mailbox', find: 'Colour events by', words: 'color colour event account mailbox badge calendar' },
  { tab: 'calendars', name: 'Reminders', find: 'Reminders', words: 'minutes before alert default reminder time' },
  { tab: 'calendars', name: 'Reminder notifications per calendar', find: 'Reminders', words: 'which calendars notify' },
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
