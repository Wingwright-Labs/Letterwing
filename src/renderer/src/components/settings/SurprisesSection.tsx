import { useEffect, useState } from 'react'
import { type Account } from '@shared/types'
import { api } from '../../api'
import { Card, Row, Switch } from '../settingsUi'
import { SURPRISE_GROUPS, SURPRISES, surpriseOn, type FlightLog, type MailCounts, type SurpriseKey } from '@shared/surprises'
import { type SectionProps } from './common'

/** Settings → Little surprises: one switch for all of them, each one folded away under it, and the Flight log */
export function SurprisesSection({ settings, onChange, accounts }: SectionProps & { accounts: Account[] }) {
  const { on, off } = settings.surprises ?? { on: true, off: [] }
  const set = (key: SurpriseKey, yes: boolean) => void onChange({ surprises: { on, off: yes ? off.filter((k) => k !== key) : [...off.filter((k) => k !== key), key] } })
  const chosen = SURPRISES.length - off.length
  return (
    <>
      <Card title="Little surprises">
        <Row name="Little surprises" help="Small animations and notes hidden around Letterwing. They never change or send mail.">
          <Switch label="Little surprises" checked={on} onChange={(yes) => void onChange({ surprises: { on: yes, off } })} />
        </Row>
        <details className="set-details surprise-pick">
          <summary>
            Choose which ones <span className="hint">({on ? `${chosen} of ${SURPRISES.length} on` : 'all off'})</span>
          </summary>
          {SURPRISE_GROUPS.map((group, g) => (
            <div key={group} className="surprise-group" role="group" aria-label={group}>
              <h4>{group}</h4>
              <div className="surprise-list">
                {SURPRISES.filter((s) => s.group === g).map((s) => (
                  <label key={s.key} className={on ? '' : 'off'}>
                    <input type="checkbox" checked={!off.includes(s.key)} disabled={!on} onChange={(e) => set(s.key, e.target.checked)} />
                    <span>
                      {s.name}
                      <small className="hint">{s.help}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </details>
      </Card>
      {surpriseOn(settings, 'flightLog') && <FlightLogCard accounts={accounts} />}
    </>
  )
}

const dayName = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** Settings → Little surprises → Flight log: your mail in numbers, for all mailboxes or one, counted on this computer only */
export function FlightLogCard({ accounts }: { accounts: Account[] }) {
  const [log, setLog] = useState<FlightLog | null>(null)
  const [box, setBox] = useState('')
  useEffect(() => {
    void api.surpriseStats().then(setLog)
  }, [])
  if (!log) return null
  const days = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`
  const one = box ? log.boxes.find((b) => b.accountId === box) : undefined
  const empty: MailCounts = { total: 0, thisMonth: 0, busiest: null, last30: Array(30).fill(0) }
  const sent: MailCounts = box ? (one?.sent ?? empty) : { total: log.sent, thisMonth: log.thisMonth, busiest: log.busiest, last30: log.last30 }
  const received: MailCounts = box ? (one?.received ?? empty) : log.received
  return (
    <Card
      title="Flight log"
      aside={
        <select aria-label="Flight log for" value={box} onChange={(e) => setBox(e.target.value)}>
          <option value="">All mail</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.email})
            </option>
          ))}
        </select>
      }
    >
      <div className="flight-log">
        <FlightPart title="Sent" counts={sent} since={box ? null : log.since} what="sent" />
        <FlightPart title="Received" counts={received} since={log.receivedSince} what="received" />
        {!box && (
          <div className="flight-stats one">
            <div>
              <b>{days(log.longest)}</b>
              <span>your longest run of mail sent in a row{log.current ? ` (now: ${days(log.current)})` : ''}</span>
            </div>
          </div>
        )}
        <small className="hint">
          Counted on this computer only, each message once: nothing about it leaves this computer. Sent mail is mail sent from Letterwing (each mailbox's own from 0.1.56 on); received mail
          leaves out Junk and Deleted.
        </small>
      </div>
    </Card>
  )
}

function FlightPart({ title, counts, since, what }: { title: string; counts: MailCounts; since: string | null; what: string }) {
  const top = Math.max(1, ...counts.last30)
  return (
    <div className="flight-part" role="group" aria-label={title}>
      <h4>{title}</h4>
      <div className="flight-stats">
        <div>
          <b>{counts.total.toLocaleString()}</b>
          <span>
            mails {what}
            {since ? ` since ${dayName(since)}` : ''}
          </span>
        </div>
        <div>
          <b>{counts.thisMonth.toLocaleString()}</b>
          <span>this month</span>
        </div>
        <div>
          <b>{counts.busiest ? counts.busiest.n.toLocaleString() : '–'}</b>
          <span>{counts.busiest ? `on the busiest day, ${dayName(counts.busiest.day)}` : 'on the busiest day'}</span>
        </div>
      </div>
      <div className="flight-bars" role="img" aria-label={`Mails ${what} each day for the last 30 days: ${counts.last30.join(', ')}`}>
        {counts.last30.map((n, i) => (
          <span key={i} style={{ height: `${Math.round((n / top) * 100)}%` }} title={`${n}`} />
        ))}
      </div>
      <small className="hint">The last 30 days</small>
    </div>
  )
}
