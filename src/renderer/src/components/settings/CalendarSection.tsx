import { useEffect, useState } from 'react'
import { prefKey, type Account, type CalendarInfo, type Settings } from '@shared/types'
import { api } from '../../api'
import { Card, Row, Switch } from '../settingsUi'
import { type SectionProps } from './common'

export const SUB_COLOURS = ['#4cc38a', '#e6c84f', '#e07ab8', '#3cc0c0', '#f0a04b', '#9a7cf0']

export function CalendarSettings({ settings, accounts, onChange }: SectionProps & { accounts: Account[] }) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  useEffect(() => void api.listCalendars().then(setCalendars), [])
  const quiet = new Set(settings.quietCalendars)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const hours = Array.from({ length: 25 }, (_, h) => h)
  const byMailbox = settings.calendarColorBy === 'mailbox'
  // Each mailbox's calendars together, under its badge and address
  const groups = accounts.map((a) => ({ a, cals: calendars.filter((c) => c.accountId === a.id) })).filter((g) => g.cals.length)
  return (
    <>
      <Card title="Working hours" note="The day view opens here, and the hours outside them are shaded.">
        <Row name="Day starts">
          <select value={settings.workDayStart} onChange={(e) => void onChange({ workDayStart: Number(e.target.value) })}>
            {hours.slice(0, 24).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </Row>
        <Row name="Day ends">
          <select value={settings.workDayEnd} onChange={(e) => void onChange({ workDayEnd: Number(e.target.value) })}>
            {hours.slice(1).map((h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, '0')}:00
              </option>
            ))}
          </select>
        </Row>
      </Card>

      <Card title="Display">
        <Row name="Colour events by" help={byMailbox ? "The mailbox's badge colour, so you can tell accounts apart." : "The calendar's colour (right-click a calendar to change it)."}>
          <select value={settings.calendarColorBy} onChange={(e) => void onChange({ calendarColorBy: e.target.value as Settings['calendarColorBy'] })}>
            <option value="calendar">Calendar</option>
            <option value="mailbox">Mailbox</option>
          </select>
        </Row>
      </Card>

      <Card
        title="Reminders"
        aside={
          <label className="inline">
            <span className="hint">Default</span>
            <select aria-label="Default reminder time" value={settings.reminderMinutes} onChange={(e) => void onChange({ reminderMinutes: Number(e.target.value) })}>
              {[0, 5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? 'Off' : `${m} minutes before`}
                </option>
              ))}
            </select>
          </label>
        }
        note={settings.reminderMinutes > 0 ? 'Which calendars pop up a reminder before their events.' : 'Reminders are off. Pick a time to turn them on.'}
      >
        {settings.reminderMinutes > 0 &&
          groups.map(({ a, cals }) => (
            <div key={a.id} className="cal-settings-group">
              <div className="cal-settings-account" style={{ ['--acct' as string]: a.color }}>
                <span className="badge small">{a.label}</span>
                <span>{a.email}</span>
              </div>
              {cals.map((c) => {
                const k = prefKey(c.accountId, c.id)
                return (
                  <Row
                    key={k}
                    name={
                      <>
                        <span className="cal-square" style={{ background: byMailbox ? a.color : (settings.calendarColors[k] ?? c.color) }} aria-hidden />
                        {c.name}
                      </>
                    }
                  >
                    <Switch
                      checked={!quiet.has(k)}
                      onChange={(on) => void onChange({ quietCalendars: on ? settings.quietCalendars.filter((x) => x !== k) : [...settings.quietCalendars, k] })}
                    />
                  </Row>
                )
              })}
            </div>
          ))}
      </Card>

      <Card title="Subscribed calendars" note="Read-only calendars from a link: public holidays, sports fixtures, someone's shared or published calendar (.ics or webcal://).">
        {settings.icsSubscriptions.map((s) => (
          <Row
            key={s.id}
            as="div"
            name={
              <>
                <span className="cal-square" style={{ background: s.color }} aria-hidden />
                {s.name}
              </>
            }
            help={s.url}
          >
            <button className="ghost small danger" onClick={() => void onChange({ icsSubscriptions: settings.icsSubscriptions.filter((x) => x.id !== s.id) })}>
              Remove
            </button>
          </Row>
        ))}
        <div className="row set-add">
          <input placeholder="Name, e.g. SA public holidays" aria-label="Calendar name" value={name} onChange={(e) => setName(e.target.value)} />
          <input className="grow" placeholder="https://… .ics or webcal://…" aria-label="Calendar link" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button
            className="ghost"
            disabled={!/^(https?|webcals?):\/\//i.test(url.trim())}
            onClick={() => {
              const subs = settings.icsSubscriptions
              void onChange({
                icsSubscriptions: [...subs, { id: crypto.randomUUID(), name: name.trim() || 'Subscribed calendar', url: url.trim(), color: SUB_COLOURS[subs.length % SUB_COLOURS.length] }]
              })
              setName('')
              setUrl('')
            }}
          >
            Subscribe
          </button>
        </div>
      </Card>
    </>
  )
}
