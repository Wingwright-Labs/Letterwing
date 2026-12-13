/**
 * Does the text say something is attached? Used to ask "Send without an attachment?" before sending.
 * English and Afrikaans wording. The caller passes only what the user wrote (no quoted mail, no signature),
 * so a disclaimer or the message being replied to doesn't trigger it.
 */
const ATTACHED =
  /\b(attach(?:ed|ment|ments|ing)?|enclosed|enclosing|(?:see|find) the (?:attached )?(?:file|document|pdf|spreadsheet|invoice|quote)|aangeheg|aanhangsel|aanhangsels|ingesluit)\b/i

export function mentionsAttachment(text: string): boolean {
  return ATTACHED.test(text.replace(/\s+/g, ' '))
}
