import { useEffect, useState } from 'react'
import type { Account, Settings } from '@shared/types'
import { soundLabel, TONES, type Sound, type SoundEvent } from '@shared/sounds'
import { api } from '../api'
import { forgetSound, playSound } from '../sounds'
import { AtOnce, Card, Row, Switch } from './settingsUi'

const EVENTS: { id: SoundEvent; name: string; hint: string }[] = [
  { id: 'newMail', name: 'New mail', hint: 'In an inbox' },
  { id: 'reminder', name: 'Calendar reminder', hint: 'Before a meeting starts' },
  { id: 'sent', name: 'Mail sent', hint: 'When a message has gone' }
]

const ADD = '__add'

/** A sound choice with a ▶ to hear it. `inherit` adds a "use the general one" choice, saved as ''. */
function SoundPicker(props: {
  value: Sound
  onChange(s: Sound): void
  files: string[]
  onFilesChanged(): void
  volume: number
  inherit?: string
  system?: boolean
  setError(e: string | null): void
}) {
  const { value, files, volume } = props
  const shown = value || ''
  return (
    <span className="sound-picker">
      <select
        aria-label="Sound"
        value={shown}
        onChange={(e) => {
          const v = e.target.value
          props.setError(null)
          if (v === ADD) {
            void api
              .addSound()
              .then((s) => {
                if (!s) return
                props.onFilesChanged()
                props.onChange(s)
                void playSound(s, volume).catch(() => {})
              })
              .catch((err: Error) => props.setError(err.message))
            return
          }
          props.onChange(v)
          void playSound(v, volume).catch((err: Error) => props.setError(`Couldn't play that sound: ${err.message}`))
        }}
      >
        {props.inherit !== undefined && <option value="">{props.inherit}</option>}
        {props.system !== false && <option value="system">System sound (your desktop's)</option>}
        <option value="none">No sound</option>
        <optgroup label="Letterwing">
          {TONES.map((t) => (
            <option key={t.id} value={`tone:${t.id}`}>
              {t.name}
            </option>
          ))}
        </optgroup>
        <optgroup label="Your sounds">
          {files.map((f) => (
            <option key={f} value={f}>
              {soundLabel(f)}
            </option>
          ))}
          {/* A file that was removed still shows as chosen until something else is picked */}
          {shown.startsWith('file:') && !files.includes(shown) && <option value={shown}>{soundLabel(shown)} (missing)</option>}
          <option value={ADD}>Add a sound file…</option>
        </optgroup>
      </select>
      <button
        type="button"
        className="ghost small"
        title={value === 'system' ? 'The system sound plays with the notification itself' : 'Play'}
        aria-label="Play"
        disabled={!value || value === 'none' || value === 'system'}
        onClick={() => void playSound(value, volume).catch((err: Error) => props.setError(`Couldn't play that sound: ${err.message}`))}
      >
        ▶
      </button>
    </span>
  )
}

const hourLabel = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}`
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => i / 2)

export function SoundSettings(props: {
  settings: Settings
  accounts: Account[]
  onChange(patch: Partial<Settings>): Promise<unknown> | void
  onAccountChange(id: string, patch: Partial<Account>): Promise<void>
}) {
  const { settings: s, accounts } = props
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [volume, setVolume] = useState(s.soundVolume)
  const refresh = () => void api.listSounds().then(setFiles)
  useEffect(refresh, [])

  const common = { files, onFilesChanged: refresh, volume, setError }
  const used = (f: string) =>
    Object.values(s.sounds).includes(f) || s.senderSounds.some((r) => r.sound === f) || accounts.some((a) => Object.values(a.sounds ?? {}).includes(f))

  return (
    <>
      {error && <div className="error">{error}</div>}

      <Card title="Volume">
        <Row name="Volume" help="For Letterwing's own sounds. The system sound follows your desktop." as="div">
          <input
            type="range"
            className="sound-range"
            aria-label="Volume"
            min={0}
            max={100}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            onPointerUp={() => {
              void props.onChange({ soundVolume: volume })
              void playSound(s.sounds.newMail === 'system' || s.sounds.newMail === 'none' ? 'tone:chime' : s.sounds.newMail, volume).catch(() => {})
            }}
            onKeyUp={() => void props.onChange({ soundVolume: volume })}
          />
          <span className="hint">{volume}%</span>
        </Row>
      </Card>

      <Card
        title="Sounds"
        note={
          !s.notifications && s.sounds.newMail === 'system'
            ? "Desktop notifications for new mail are off (Notifications), so the system sound won't play for new mail. Pick one of Letterwing's sounds to hear it anyway."
            : 'Choosing "Add a sound file…" copies the file into Letterwing at once.'
        }
      >
        {EVENTS.map((ev) => (
          <Row key={ev.id} name={ev.name} help={ev.hint} as="div">
            <SoundPicker {...common} value={s.sounds[ev.id]} system={ev.id !== 'sent'} onChange={(v) => void props.onChange({ sounds: { ...s.sounds, [ev.id]: v } })} />
          </Row>
        ))}
      </Card>

      <Card title="Each mailbox" note={'Give a mailbox its own sounds, to tell by ear which one got mail. "Same as above" uses the sounds above.'}>
        {accounts.map((a) => (
          <div key={a.id} className="cal-settings-group">
            <div className="cal-settings-account" style={{ ['--acct' as string]: a.color }}>
              <span className="badge small">{a.label}</span>
              <span>{a.email}</span>
            </div>
            {EVENTS.map((ev) => (
              <Row key={ev.id} name={ev.name} as="div">
                <SoundPicker
                  {...common}
                  value={a.sounds?.[ev.id] ?? ''}
                  inherit="Same as above"
                  system={ev.id !== 'sent'}
                  onChange={(v) => void props.onAccountChange(a.id, { sounds: { ...a.sounds, [ev.id]: v } })}
                />
              </Row>
            ))}
          </div>
        ))}
      </Card>

      <Card title="Particular senders" note="New mail from these plays its own sound, whichever mailbox it arrives in: a whole address (boss@company.com) or a domain (@company.com). The first match wins.">
        {s.senderSounds.map((r, i) => (
          <div key={i} className="set-row">
            <div className="set-row-line sound-sender">
              <input
                className="grow"
                aria-label="Sender address or domain"
                defaultValue={r.match}
                placeholder="name@company.com or @company.com"
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v !== r.match) void props.onChange({ senderSounds: s.senderSounds.map((x, j) => (j === i ? { ...x, match: v } : x)) })
                }}
              />
              <SoundPicker {...common} value={r.sound} system={false} onChange={(v) => void props.onChange({ senderSounds: s.senderSounds.map((x, j) => (j === i ? { ...x, sound: v } : x)) })} />
              <button
                type="button"
                className="ghost small"
                title="Higher up wins"
                aria-label="Move up"
                disabled={i === 0}
                onClick={() => {
                  const next = [...s.senderSounds]
                  ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                  void props.onChange({ senderSounds: next })
                }}
              >
                ↑
              </button>
              <button type="button" className="ghost small danger" onClick={() => void props.onChange({ senderSounds: s.senderSounds.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
          </div>
        ))}
        <div className="set-add">
          <button type="button" className="ghost small" onClick={() => void props.onChange({ senderSounds: [...s.senderSounds, { match: '', sound: 'tone:sparkle' }] })}>
            + Add a sender
          </button>
        </div>
      </Card>

      <Card title="Quiet hours">
        <Row name="Quiet hours" help="No sounds and no new-mail alerts. Reminders still show, silently." as="div">
          <select aria-label="Quiet from" disabled={!s.quietHours.on} value={s.quietHours.start} onChange={(e) => void props.onChange({ quietHours: { ...s.quietHours, start: Number(e.target.value) } })}>
            {HALF_HOURS.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
          <span>to</span>
          <select aria-label="Quiet until" disabled={!s.quietHours.on} value={s.quietHours.end} onChange={(e) => void props.onChange({ quietHours: { ...s.quietHours, end: Number(e.target.value) } })}>
            {HALF_HOURS.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
          <Switch label="Quiet hours" checked={s.quietHours.on} onChange={(on) => void props.onChange({ quietHours: { ...s.quietHours, on } })} />
        </Row>
        <Row name="Play sounds while I'm using Letterwing" help="Off: only when it's in the background.">
          <Switch checked={s.soundWhenFocused} onChange={(soundWhenFocused) => void props.onChange({ soundWhenFocused })} />
        </Row>
      </Card>

      {files.length > 0 && (
        <Card title="Your sound files" aside={<AtOnce />}>
          {files.map((f) => (
            <Row key={f} name={soundLabel(f)} help={used(f) ? 'In use: places that use it play nothing once it is removed.' : undefined} as="div">
              <button type="button" className="ghost small" aria-label={`Play ${soundLabel(f)}`} onClick={() => void playSound(f, volume).catch((err: Error) => setError(`Couldn't play that sound: ${err.message}`))}>
                ▶
              </button>
              <button
                type="button"
                className="ghost small danger"
                onClick={() =>
                  void api.removeSound(f).then(() => {
                    forgetSound(f)
                    refresh()
                  })
                }
              >
                Remove
              </button>
            </Row>
          ))}
        </Card>
      )}
    </>
  )
}
