/**
 * A handle between two panes: drag to resize, double-click to go back to the default size.
 * Sizes are CSS variables on the page (so the theme's layout rules keep working) and are remembered on this computer.
 */
const STORE = 'letterwing.paneSizes'

function saved(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

/** Put remembered sizes back when the app starts */
export function applyPaneSizes(): void {
  for (const [name, value] of Object.entries(saved())) if (/^--[a-z-]+$/.test(name) && /^\d+px$/.test(value)) document.documentElement.style.setProperty(name, value)
}

export function Splitter({ cssVar, axis, min, max, title }: { cssVar: string; axis: 'x' | 'y'; min: number; max: number; title: string }) {
  return (
    <div
      className={`splitter splitter-${axis}`}
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      title={`${title} (drag; double-click for the default)`}
      onPointerDown={(e) => {
        // The pane before the handle (skipping other handles) is the one that grows or shrinks
        let pane = e.currentTarget.previousElementSibling as HTMLElement | null
        while (pane?.classList.contains('splitter')) pane = pane.previousElementSibling as HTMLElement | null
        if (!pane) return
        e.preventDefault()
        const handle = e.currentTarget
        handle.setPointerCapture(e.pointerId)
        const start = axis === 'x' ? e.clientX : e.clientY
        const startSize = axis === 'x' ? pane.getBoundingClientRect().width : pane.getBoundingClientRect().height
        document.body.classList.add(axis === 'x' ? 'resizing-x' : 'resizing-y')
        let size = startSize
        const moveTo = (ev: PointerEvent) => {
          const delta = (axis === 'x' ? ev.clientX : ev.clientY) - start
          size = Math.round(Math.max(min, Math.min(max, startSize + delta)))
          document.documentElement.style.setProperty(cssVar, `${size}px`)
        }
        const done = () => {
          handle.removeEventListener('pointermove', moveTo)
          handle.removeEventListener('pointerup', done)
          handle.removeEventListener('pointercancel', done)
          document.body.classList.remove('resizing-x', 'resizing-y')
          localStorage.setItem(STORE, JSON.stringify({ ...saved(), [cssVar]: `${size}px` }))
        }
        handle.addEventListener('pointermove', moveTo)
        handle.addEventListener('pointerup', done)
        handle.addEventListener('pointercancel', done)
      }}
      onDoubleClick={() => {
        document.documentElement.style.removeProperty(cssVar)
        const rest = saved()
        delete rest[cssVar]
        localStorage.setItem(STORE, JSON.stringify(rest))
      }}
    />
  )
}
