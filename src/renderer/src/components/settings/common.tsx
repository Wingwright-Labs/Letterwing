import { useEffect, useState } from 'react'
import { type Settings } from '@shared/types'
import { installedFonts } from '../../fonts'
import { Row } from '../settingsUi'

export const seconds = (n: number) => (n < 60 ? `${n} seconds` : n === 60 ? '1 minute' : `${n / 60} minutes`)

export interface SectionProps {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

/** A font row: any installed font (from the list), or typed. Kept as typed until the field is left. */
export function FontRow({ name, help, value, placeholder, onChange }: { name: string; help: string; value: string; placeholder: string; onChange(v: string): void }) {
  const [fonts, setFonts] = useState<string[]>([])
  const [text, setText] = useState(value)
  useEffect(() => {
    void installedFonts().then(setFonts)
  }, [])
  const listId = `fonts-${name.replace(/\W/g, '')}`
  return (
    <Row name={name} help={help}>
      <datalist id={listId}>
        {fonts.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <input list={listId} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => text.trim() !== value && onChange(text.trim())} />
    </Row>
  )
}

/** <input type=color> only takes #rrggbb */
export function toHex(v: string): string {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('')
  const c = document.createElement('canvas').getContext('2d')!
  c.fillStyle = v || '#000'
  return /^#[0-9a-f]{6}$/i.test(c.fillStyle) ? c.fillStyle : '#000000'
}
