import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Settings } from '@shared/types'
import type { SettingsTab } from '../../settingsIndex'

/**
 * What "Reset this section to defaults" puts back, for each section that has one. Lists you made (blocked
 * senders, templates, subscribed calendars, rules), mailboxes' own settings and mail encryption are never reset.
 */
export const SECTION_KEYS: Partial<Record<SettingsTab, (keyof Settings)[]>> = {
  general: ['closeAction', 'closeToTray', 'startAtLogin', 'undoSeconds'],
  appearance: ['theme', 'density', 'appFont', 'zoom', 'layout', 'readingPane', 'themeVars', 'themeVarsLight'],
  reading: ['conversations', 'threadView', 'markRead', 'markReadAfter', 'readingTextSize', 'mailColors', 'remindMorning', 'remindAfternoon'],
  writing: ['mailFont', 'mailFontSize', 'autoEmoji', 'composeInWindow', 'undoSendSeconds', 'attachmentCheck', 'directoryLookup'],
  notifications: ['notifications', 'autoHide', 'unreadBadge'],
  storage: ['syncInterval', 'keepMail', 'offlineDays', 'saveMailFolder', 'saveMailStart', 'loadRemoteImages'],
  sounds: ['sounds', 'senderSounds', 'soundVolume', 'quietHours', 'soundWhenFocused'],
  keyboard: ['keymapPreset', 'keybindings'],
  calendars: ['workDayStart', 'workDayEnd', 'calendarColorBy', 'reminderMinutes', 'quietCalendars'],
  history: ['historyDays'],
  surprises: ['surprises'],
  about: ['autoUpdate', 'updateChannel']
}

/** The section's settings as they are by default, or null if they already are */
export function sectionDefaults(tab: SettingsTab, settings: Settings): Partial<Settings> | null {
  const keys = SECTION_KEYS[tab]
  if (!keys) return null
  const differ = keys.filter((k) => JSON.stringify(settings[k]) !== JSON.stringify(DEFAULT_SETTINGS[k]))
  return differ.length ? (Object.fromEntries(differ.map((k) => [k, structuredClone(DEFAULT_SETTINGS[k])])) as Partial<Settings>) : null
}
