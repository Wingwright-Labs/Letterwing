import { Component, type ComponentType, type ReactNode } from 'react'

interface Props {
  /** What broke, in words: "the reading pane" */
  what: string
  /** Changes to this clear the error by themselves (another message opened) */
  resetKey?: unknown
  /** The whole window: offers a reload instead of trying again in place */
  whole?: boolean
  children: ReactNode
}

/**
 * A rendering bug shows a message in the part of the window it happened in, instead of blanking the window.
 * Everything else keeps working; "Try again" draws that part again.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null; key: unknown }> {
  state = { error: null as Error | null, key: this.props.resetKey }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: { error: Error | null; key: unknown }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error(`[letterwing] ${this.props.what} failed:`, error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className={`crash ${this.props.whole ? 'whole' : ''}`} role="alert">
        <h3>Something went wrong in {this.props.what}.</h3>
        <p className="hint">The rest of Letterwing still works, and your mail is safe. If it keeps happening, the details below help fix it.</p>
        <div className="actions left">
          <button className="primary" onClick={() => (this.props.whole ? location.reload() : this.setState({ error: null }))}>
            {this.props.whole ? 'Reload Letterwing' : 'Try again'}
          </button>
          <button className="ghost" onClick={() => void navigator.clipboard.writeText(`${error.name}: ${error.message}\n${error.stack ?? ''}`)}>
            Copy details
          </button>
        </div>
        <details>
          <summary>Details</summary>
          <pre>{`${error.name}: ${error.message}\n${error.stack ?? ''}`}</pre>
        </details>
      </div>
    )
  }
}

/** A component that can't take the window down with it; `resetOn` picks the prop that clears the error */
export function guarded<P extends object>(Inner: ComponentType<P>, what: string, resetOn?: (props: P) => unknown): ComponentType<P> {
  const Guarded = (props: P) => (
    <ErrorBoundary what={what} resetKey={resetOn?.(props)}>
      <Inner {...props} />
    </ErrorBoundary>
  )
  Guarded.displayName = `Guarded(${Inner.displayName ?? Inner.name})`
  return Guarded
}
