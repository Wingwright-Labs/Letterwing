import { useState } from 'react'
import { PRESETS, presetColours } from '@shared/themes'
import { type Settings } from '@shared/types'
import { Card, Row } from '../settingsUi'
import { ZOOM_STEPS } from '@shared/zoom'
import { type SectionProps, FontRow, toHex } from './common'

/** Variables exposed in the theme editor. Anything in styles.css :root can also be set via the raw JSON box. */
export const THEME_VARS: [string, string][] = [
  ['--accent', 'Accent'],
  ['--bg-0', 'Window background'],
  ['--bg-1', 'Panels'],
  ['--bg-2', 'Hover / selection'],
  ['--text', 'Text'],
  ['--text-dim', 'Secondary text'],
  ['--unread', 'Unread marker']
]

export function AppearanceSection({ settings, onChange }: SectionProps) {
  // Custom colours belong to a mode: this edits the set for the mode showing now
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  const varsKey = dark ? 'themeVars' : 'themeVarsLight'
  const themeVars = settings[varsKey]
  const [raw, setRaw] = useState(JSON.stringify(themeVars, null, 2))
  const [rawError, setRawError] = useState<string | null>(null)
  const css = getComputedStyle(document.documentElement)
  const setVars = (next: Record<string, string>) => {
    setRaw(JSON.stringify(next, null, 2))
    void onChange({ [varsKey]: next })
  }
  return (
    <>
      <Card title="Look">
        <Row name="Light or dark" help="Saved when you click Save; the rest of this page shows as you change it.">
          <select value={settings.theme} onChange={(e) => void onChange({ theme: e.target.value as Settings['theme'] })}>
            <option value="system">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </Row>
        <Row name="Density" help="How much space rows and panels take.">
          <select value={settings.density} onChange={(e) => void onChange({ density: e.target.value as Settings['density'] })}>
            <option value="compact">Compact</option>
            <option value="comfortable">Comfortable</option>
            <option value="spacious">Spacious</option>
          </select>
        </Row>
        <FontRow name="App font" help="Any installed font; empty is the built-in one." value={settings.appFont} placeholder="Built-in (Inter, else your system font)" onChange={(appFont) => void onChange({ appFont })} />
        <Row name="Zoom" help="Everything bigger or smaller, in every Letterwing window. Ctrl + and Ctrl − change it anywhere; Ctrl 0 goes back to 100%.">
          <select aria-label="Zoom" value={settings.zoom} onChange={(e) => void onChange({ zoom: Number(e.target.value) })}>
            {[...new Set([...ZOOM_STEPS, settings.zoom])]
              .sort((a, b) => a - b)
              .map((z) => (
                <option key={z} value={z}>
                  {z}%
                </option>
              ))}
          </select>
        </Row>
      </Card>
      <Card title="Layout">
        <Row name="Layout" help="Narrow windows show one pane at a time.">
          <select value={settings.layout} onChange={(e) => void onChange({ layout: e.target.value as Settings['layout'] })}>
            <option value="auto">Fit the window</option>
            <option value="wide">Always wide</option>
            <option value="medium">Always medium (folders in a drawer)</option>
            <option value="narrow">Always narrow (one pane at a time)</option>
          </select>
        </Row>
        <Row name="Reading pane">
          <select value={settings.readingPane} onChange={(e) => void onChange({ readingPane: e.target.value as Settings['readingPane'] })}>
            <option value="right">Right</option>
            <option value="bottom">Bottom</option>
            <option value="off">Off</option>
          </select>
        </Row>
      </Card>
      <Card title="Colours" note={`For ${dark ? 'dark' : 'light'} mode. Switch modes with the ${dark ? '☀' : '☾'} button at the top right to change the other set.`}>
        <Row name="Preset" as="div">
          <span className="presets">
            {Object.entries(PRESETS[dark ? 'dark' : 'light']).map(([name, vars]) => {
              const c = presetColours(dark ? 'dark' : 'light', vars)
              return (
                <button key={name} className="ghost small preset" onClick={() => setVars(vars)}>
                  <span className="swatch" aria-hidden="true" style={{ background: c['--bg-1'], borderColor: c['--accent'] }}>
                    <span style={{ background: c['--accent'] }} />
                  </span>
                  {name}
                </button>
              )
            })}
          </span>
        </Row>
        {THEME_VARS.map(([k, name]) => (
          <Row key={k} name={name}>
            <input type="color" value={toHex(themeVars[k] ?? css.getPropertyValue(k).trim())} onChange={(e) => setVars({ ...themeVars, [k]: e.target.value })} />
          </Row>
        ))}
        <details className="set-details">
          <summary>Advanced: raw CSS variables</summary>
          <textarea
            className="raw"
            spellCheck={false}
            aria-label="CSS variables as JSON"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            onBlur={() => {
              try {
                const parsed = JSON.parse(raw || '{}') as Record<string, string>
                setRawError(null)
                void onChange({ [varsKey]: parsed })
              } catch (e) {
                setRawError((e as Error).message)
              }
            }}
          />
          {rawError && <div className="error">{rawError}</div>}
        </details>
      </Card>
    </>
  )
}
