/**
 * Emoji in the editor: smileys typed as text (:-) and friends) turned into emoji as you type, as Outlook does,
 * and the list the 😊 picker shows. Emoji go into the mail as ordinary Unicode text, so every mail app shows them.
 */

/** Typed smileys and what they become. Longest first where one starts another (:-) before :)) doesn't matter: matched whole */
export const SMILEYS: Record<string, string> = {
  ':-)': '🙂',
  ':)': '🙂',
  '(:': '🙂',
  ':-(': '🙁',
  ':(': '🙁',
  ';-)': '😉',
  ';)': '😉',
  ':-D': '😃',
  ':D': '😃',
  ':-P': '😛',
  ':P': '😛',
  ':-p': '😛',
  ':p': '😛',
  ':-O': '😮',
  ':O': '😮',
  ':-o': '😮',
  ':o': '😮',
  ":'(": '😢',
  ":'-(": '😢',
  ':-|': '😐',
  ':|': '😐',
  ':-*': '😘',
  ':*': '😘',
  ':-S': '😕',
  ':-s': '😕',
  ':-/': '😕',
  'B-)': '😎',
  '8-)': '😎',
  '>:(': '😠',
  '>:-(': '😠',
  '^_^': '😊',
  '<3': '❤️',
  '</3': '💔',
  '(y)': '👍',
  '(Y)': '👍',
  '(n)': '👎',
  '(N)': '👎'
}

const CODES = Object.keys(SMILEYS).sort((a, b) => b.length - a.length)

/**
 * The smiley that ends this text (the text before the caret), if it stands on its own: at the start or after a
 * space or an opening bracket, so "Re:D", "C:/" and times like "10:30)" are left alone.
 */
export function smileyAtEnd(text: string): { code: string; emoji: string } | null {
  for (const code of CODES) {
    if (!text.endsWith(code)) continue
    const before = text.slice(0, text.length - code.length)
    if (before === '' || /[\s\u00a0([{"']$/.test(before)) return { code, emoji: SMILEYS[code] }
  }
  return null
}

/** Keys that finish a smiley (it changes as you type the next character, as in Outlook) */
export const SMILEY_ENDS = new Set([' ', 'Enter', '.', ',', '!', '?'])

/** The picker's emoji by group, each with words to find it by */
export const EMOJI_GROUPS: { name: string; list: [string, string][] }[] = [
  {
    name: 'Smileys',
    list: [
      ['🙂', 'smile slightly happy'],
      ['😊', 'blush happy smile'],
      ['😀', 'grin happy'],
      ['😃', 'smile big happy'],
      ['😄', 'laugh smile'],
      ['😁', 'grin teeth'],
      ['😆', 'laugh squint'],
      ['😅', 'sweat relief nervous'],
      ['😂', 'tears joy laugh lol'],
      ['🤣', 'rofl rolling laugh'],
      ['😉', 'wink'],
      ['😍', 'love heart eyes'],
      ['🥰', 'love hearts adore'],
      ['😘', 'kiss'],
      ['😋', 'yum tasty'],
      ['😛', 'tongue playful'],
      ['😜', 'wink tongue crazy'],
      ['🤪', 'zany crazy silly'],
      ['🤗', 'hug'],
      ['🤔', 'think hmm'],
      ['🤨', 'raised eyebrow sceptical'],
      ['😐', 'neutral meh'],
      ['😑', 'expressionless'],
      ['🙄', 'eye roll'],
      ['😏', 'smirk'],
      ['😬', 'grimace awkward'],
      ['😌', 'relieved calm'],
      ['😴', 'sleep tired zzz'],
      ['🤒', 'sick ill thermometer'],
      ['🤧', 'sneeze sick'],
      ['😎', 'cool sunglasses'],
      ['🤓', 'nerd geek'],
      ['🥳', 'party celebrate birthday'],
      ['😮', 'surprised wow open mouth'],
      ['😲', 'astonished shocked'],
      ['😳', 'flushed embarrassed'],
      ['🥺', 'pleading puppy eyes'],
      ['😕', 'confused'],
      ['🙁', 'frown sad'],
      ['😢', 'cry sad tear'],
      ['😭', 'sob crying'],
      ['😤', 'huff frustrated'],
      ['😠', 'angry'],
      ['😡', 'rage angry red'],
      ['🤯', 'mind blown exploding'],
      ['😱', 'scream fear'],
      ['🤐', 'zipper mouth secret'],
      ['🤫', 'shush quiet'],
      ['🤭', 'oops giggle hand'],
      ['😇', 'angel innocent halo'],
      ['🙃', 'upside down silly'],
      ['🫠', 'melting'],
      ['🫡', 'salute']
    ]
  },
  {
    name: 'Gestures',
    list: [
      ['👍', 'thumbs up yes ok like'],
      ['👎', 'thumbs down no dislike'],
      ['👌', 'ok perfect'],
      ['✌️', 'peace victory'],
      ['🤞', 'fingers crossed luck'],
      ['🤝', 'handshake deal agree'],
      ['👏', 'clap applause well done'],
      ['🙌', 'raised hands hooray'],
      ['🙏', 'pray please thanks'],
      ['👋', 'wave hello bye'],
      ['💪', 'strong muscle'],
      ['👀', 'eyes look'],
      ['🤷', 'shrug dunno'],
      ['🤦', 'facepalm'],
      ['🙋', 'raise hand me'],
      ['☝️', 'point up one'],
      ['👉', 'point right'],
      ['👈', 'point left'],
      ['✍️', 'writing sign']
    ]
  },
  {
    name: 'Hearts and symbols',
    list: [
      ['❤️', 'heart love red'],
      ['🧡', 'heart orange'],
      ['💛', 'heart yellow'],
      ['💚', 'heart green'],
      ['💙', 'heart blue'],
      ['💜', 'heart purple'],
      ['🖤', 'heart black'],
      ['💔', 'broken heart'],
      ['✅', 'done tick check yes'],
      ['☑️', 'checkbox tick'],
      ['✔️', 'check tick'],
      ['❌', 'cross no wrong'],
      ['⚠️', 'warning caution'],
      ['❗', 'exclamation important'],
      ['❓', 'question'],
      ['💯', 'hundred perfect'],
      ['🔥', 'fire hot lit'],
      ['✨', 'sparkles new'],
      ['⭐', 'star'],
      ['🌟', 'glowing star'],
      ['💡', 'idea bulb'],
      ['🎉', 'party tada celebrate congratulations'],
      ['🎊', 'confetti'],
      ['🎁', 'gift present'],
      ['🏆', 'trophy win'],
      ['🚀', 'rocket launch ship'],
      ['📌', 'pin'],
      ['🔔', 'bell notification'],
      ['🔒', 'lock secure'],
      ['➡️', 'arrow right'],
      ['⬅️', 'arrow left'],
      ['⬆️', 'arrow up'],
      ['⬇️', 'arrow down']
    ]
  },
  {
    name: 'Work',
    list: [
      ['📧', 'email mail'],
      ['✉️', 'envelope letter mail'],
      ['📨', 'incoming mail'],
      ['📎', 'paperclip attachment'],
      ['📅', 'calendar date'],
      ['🗓️', 'calendar schedule'],
      ['⏰', 'alarm clock time'],
      ['⏳', 'hourglass waiting'],
      ['📞', 'phone call'],
      ['📱', 'mobile phone'],
      ['💻', 'laptop computer'],
      ['🖥️', 'desktop computer'],
      ['⌨️', 'keyboard'],
      ['🖨️', 'printer'],
      ['📄', 'document page'],
      ['📁', 'folder'],
      ['📊', 'chart bar'],
      ['📈', 'chart up growth'],
      ['📉', 'chart down'],
      ['📝', 'memo note'],
      ['✏️', 'pencil'],
      ['🔍', 'search magnifier'],
      ['🔧', 'wrench fix tool'],
      ['⚙️', 'gear settings'],
      ['🛠️', 'tools'],
      ['🐛', 'bug'],
      ['☁️', 'cloud'],
      ['🔑', 'key'],
      ['💰', 'money bag'],
      ['💳', 'card payment'],
      ['🧾', 'receipt invoice'],
      ['📦', 'package box delivery'],
      ['🚚', 'truck delivery'],
      ['✈️', 'plane travel flight'],
      ['🏠', 'home house'],
      ['🏢', 'office building']
    ]
  },
  {
    name: 'Food and nature',
    list: [
      ['☕', 'coffee tea'],
      ['🍵', 'tea'],
      ['🍺', 'beer'],
      ['🍷', 'wine'],
      ['🥂', 'cheers toast'],
      ['🍕', 'pizza'],
      ['🍔', 'burger'],
      ['🍰', 'cake'],
      ['🎂', 'birthday cake'],
      ['🍩', 'doughnut'],
      ['🍎', 'apple'],
      ['🌞', 'sun sunny'],
      ['🌧️', 'rain'],
      ['⛈️', 'storm thunder'],
      ['❄️', 'snow cold'],
      ['🌈', 'rainbow'],
      ['🌸', 'blossom flower'],
      ['🌻', 'sunflower'],
      ['🌳', 'tree'],
      ['🐶', 'dog'],
      ['🐱', 'cat'],
      ['🦁', 'lion'],
      ['🐘', 'elephant'],
      ['🦒', 'giraffe'],
      ['🐝', 'bee']
    ]
  }
]

/** Emoji whose words match the search (every word typed must start one of its words) */
export function findEmoji(query: string, max = 48): string[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: string[] = []
  for (const g of EMOJI_GROUPS)
    for (const [e, k] of g.list) {
      const keys = k.split(' ')
      if (words.every((w) => keys.some((key) => key.startsWith(w)))) out.push(e)
      if (out.length >= max) return out
    }
  return out
}

const RECENT_KEY = 'letterwing.recentEmoji'

/** The emoji picked most recently, newest first */
export function recentEmoji(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 16) : []
  } catch {
    return []
  }
}

export function rememberEmoji(e: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, 16)))
  } catch {
    // storage full or off: no recents
  }
}

/** Parts of the editor that aren't your own words: smileys there stay as typed */
const NOT_MINE = '.ink-quoted, .ink-reply-header, .ink-signature, a, code, pre'

/**
 * Called as a key that ends a smiley is pressed in the editor: if a smiley stands just before the caret, it's
 * replaced by its emoji (with the browser's own text insert, so Ctrl+Z turns it back into the typed text).
 * Returns whether it changed anything.
 */
export function autoEmoji(root: HTMLElement): boolean {
  const sel = window.getSelection()
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return false
  const node = sel.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !root.contains(node) || node.parentElement?.closest(NOT_MINE)) return false
  const offset = sel.anchorOffset
  const found = smileyAtEnd((node as Text).data.slice(0, offset))
  if (!found) return false
  const range = document.createRange()
  range.setStart(node, offset - found.code.length)
  range.setEnd(node, offset)
  sel.removeAllRanges()
  sel.addRange(range)
  document.execCommand('insertText', false, found.emoji)
  return true
}
