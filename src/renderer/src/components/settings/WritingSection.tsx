import { Card, Row, Switch } from '../settingsUi'
import { type SectionProps, FontRow } from './common'

export function WritingSection({ settings, onChange, onAccounts }: SectionProps & { onAccounts(): void }) {
  return (
    <>
      <Card title="New mail" note={
        <>
          Signatures and your name are set for each mailbox in{' '}
          <button className="link" onClick={onAccounts}>
            Accounts
          </button>
          .
        </>
      }>
        <FontRow
          name="Font for new mails"
          help="Recipients without it see their closest match."
          value={settings.mailFont}
          placeholder="Calibri (else Segoe UI or Arial)"
          onChange={(mailFont) => void onChange({ mailFont })}
        />
        <Row name="Size">
          <select value={settings.mailFontSize} onChange={(e) => void onChange({ mailFontSize: Number(e.target.value) })}>
            {[8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20].map((n) => (
              <option key={n} value={n}>
                {n} pt
              </option>
            ))}
          </select>
        </Row>
        <Row
          name="Turn :-) into 🙂 as you type"
          help="Smileys such as :-) ;-) :D <3 and (y) become emoji. Ctrl+Z turns one back."
          more="It happens when you type the space or punctuation after the smiley. Text in quoted mail, signatures and links is left alone. 😊 in the formatting bar picks any emoji."
        >
          <Switch label="Turn :-) into 🙂 as you type" checked={settings.autoEmoji} onChange={(autoEmoji) => void onChange({ autoEmoji })} />
        </Row>
      </Card>
      <Card title="Sending">
        <Row name="Write mail in its own window" help="New mail, replies and forwards open in a window of their own. ⧉ in the editor does it for one mail.">
          <Switch label="Write mail in its own window" checked={settings.composeInWindow} onChange={(v) => void onChange({ composeInWindow: v })} />
        </Row>
        <Row name="Undo send" help="Time to take a message back after Send.">
          <select value={settings.undoSendSeconds} onChange={(e) => void onChange({ undoSendSeconds: Number(e.target.value) })}>
            <option value={0}>Off: send at once</option>
            {[5, 10, 20, 30].map((n) => (
              <option key={n} value={n}>
                {n} seconds
              </option>
            ))}
          </select>
        </Row>
        <Row name="Look people up in the company address book" help="Microsoft 365: people in your organisation show as you type an address, after those you've written to.">
          <Switch label="Look people up in the company address book" checked={settings.directoryLookup} onChange={(directoryLookup) => void onChange({ directoryLookup })} />
        </Row>
        <Row name="Ask before sending without an attachment" help="When your mail says it has an attachment (“attached”, “see the file”…) but nothing is attached.">
          <Switch label="Ask before sending without an attachment" checked={settings.attachmentCheck} onChange={(attachmentCheck) => void onChange({ attachmentCheck })} />
        </Row>
      </Card>
    </>
  )
}
