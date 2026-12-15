import { type Settings } from '@shared/types'
import { Card, Row, Switch } from '../settingsUi'
import { READING_SIZES } from '@shared/zoom'
import { type SectionProps, seconds } from './common'

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`

export function ReadingSection({ settings, onChange }: SectionProps) {
  return (
    <>
      <Card title="Conversations">
        <Row name="Show messages as conversations" help="Replies are grouped with the message they answer.">
          <Switch checked={settings.conversations} onChange={(conversations) => void onChange({ conversations })} />
        </Row>
        <Row name="Clicking a conversation shows" disabled={!settings.conversations}>
          <select disabled={!settings.conversations} value={settings.threadView} onChange={(e) => void onChange({ threadView: e.target.value as Settings['threadView'] })}>
            <option value="newest">Only its newest message</option>
            <option value="conversation">The whole conversation, newest message open</option>
            <option value="all">The whole conversation, every message open</option>
          </select>
        </Row>
      </Card>
      <Card title="Messages">
        <Row name="Mark messages as read">
          <select
            value={settings.markRead === 'delay' ? `delay:${settings.markReadAfter}` : settings.markRead}
            onChange={(e) => {
              const [markRead, after] = e.target.value.split(':')
              void onChange({ markRead: markRead as Settings['markRead'], ...(after ? { markReadAfter: Number(after) } : {}) })
            }}
          >
            <option value="open">As soon as I open them</option>
            <option value="leave">When I move off them</option>
            {[...new Set([5, 10, 30, 60, 120, 300, settings.markReadAfter])]
              .sort((x, y) => x - y)
              .map((s) => (
                <option key={s} value={`delay:${s}`}>
                  After {seconds(s)} open
                </option>
              ))}
            <option value="manual">Never: only when I mark them (Ctrl+Q)</option>
          </select>
        </Row>
        <Row name="Text size when reading" help="Makes emails bigger or smaller, pictures included. The rest of the window stays as it is.">
          <select aria-label="Text size when reading" value={settings.readingTextSize} onChange={(e) => void onChange({ readingTextSize: Number(e.target.value) })}>
            {[...new Set([...READING_SIZES, settings.readingTextSize])]
              .sort((a, b) => a - b)
              .map((z) => (
                <option key={z} value={z}>
                  {z === 100 ? '100% (as sent)' : `${z}%`}
                </option>
              ))}
          </select>
        </Row>
        <Row name="Email colours" help="Dark mode can make emails dark too.">
          <select value={settings.mailColors} onChange={(e) => void onChange({ mailColors: e.target.value as Settings['mailColors'] })}>
            <option value="theme">Match my theme</option>
            <option value="original">As the sender designed them</option>
          </select>
        </Row>
      </Card>
      <Card title="Snooze and follow up" note="The quick times in Snooze, Follow up and Send later.">
        <Row name="Tomorrow morning is at">
          <select aria-label="Tomorrow morning is at" value={settings.remindMorning} onChange={(e) => void onChange({ remindMorning: Number(e.target.value) })}>
            {[5, 6, 7, 8, 9, 10, 11].map((h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </select>
        </Row>
        <Row name="This afternoon is at">
          <select aria-label="This afternoon is at" value={settings.remindAfternoon} onChange={(e) => void onChange({ remindAfternoon: Number(e.target.value) })}>
            {[12, 13, 14, 15, 16, 17, 18, 19, 20].map((h) => (
              <option key={h} value={h}>
                {hour(h)}
              </option>
            ))}
          </select>
        </Row>
      </Card>
    </>
  )
}
