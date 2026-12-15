import { Card, Row, Switch } from '../settingsUi'
import { type SectionProps, seconds } from './common'

export function NotificationsSection({ settings, onChange, onSounds }: SectionProps & { onSounds(): void }) {
  return (
    <>
      <Card title="Desktop notifications" note={
        <>
          Sounds are in{' '}
          <button className="link" onClick={onSounds}>
            Sounds
          </button>
          .
        </>
      }>
        <Row name="Desktop notification for new mail">
          <Switch checked={settings.notifications} onChange={(notifications) => void onChange({ notifications })} />
        </Row>
        <Row name="Hide notifications by themselves" help={settings.autoHide.on ? 'For every notification: new mail, reminders, the Outbox.' : 'Off: notifications stay until you close them.'} as="div">
          {settings.autoHide.on && (
            <select value={settings.autoHide.seconds} onChange={(e) => void onChange({ autoHide: { on: true, seconds: Number(e.target.value) } })} aria-label="Hide notifications after">
              <option value={0}>When the desktop does</option>
              {[5, 10, 20, 30, 60, 120].map((n) => (
                <option key={n} value={n}>
                  After {seconds(n)}
                </option>
              ))}
            </select>
          )}
          <Switch label="Hide notifications by themselves" checked={settings.autoHide.on} onChange={(on) => void onChange({ autoHide: { ...settings.autoHide, on } })} />
        </Row>
        <Row name="Unread count on the icon" help="On Letterwing's icon in the taskbar or dock.">
          <Switch checked={settings.unreadBadge} onChange={(unreadBadge) => void onChange({ unreadBadge })} />
        </Row>
      </Card>
    </>
  )
}
