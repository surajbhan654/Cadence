import React from 'react'
import log from '../utils/logger'

/**
 * A lazy-loaded page chunk (React.lazy + dynamic import()) fails with this
 * exact class of error when the dev/prod server serving it is unreachable
 * (stopped, restarting, network drop) - every bundler phrases it a little
 * differently, so match all the common variants rather than one exact string.
 */
const isChunkLoadError = (error) => {
  const msg = String(error?.message || error?.name || '')
  return /fetch dynamically imported module|loading chunk|chunkloaderror|importing a module script failed/i.test(msg)
}

/**
 * Top-level error boundary. Catches render-time exceptions in the React tree
 * and shows a friendly fallback with a reload button.
 *
 * Async / event handler errors are NOT caught here — those go through the
 * axios interceptor + ToastContext path instead.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null, info: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    log.error('React render boundary caught', { message: error?.message, stack: info?.componentStack })
    this.setState({ info })
  }

  handleReload = () => {
    log.ui('ErrorBoundary: reload clicked')
    if (typeof window !== 'undefined') window.location.reload()
  }

  handleReset = () => {
    log.ui('ErrorBoundary: reset clicked')
    this.setState({ error: null, info: null })
  }

  render() {
    if (!this.state.error) return this.props.children

    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    const connectionIssue = offline || isChunkLoadError(this.state.error)

    const title = connectionIssue
      ? (offline ? "You're offline" : "Can't reach the server")
      : 'Something went wrong'
    const description = connectionIssue
      ? (offline
          ? 'Check your internet connection and try again.'
          : "We couldn't reach the server — it may be restarting or temporarily down. Check your connection and try again in a moment.")
      : 'The app hit an unexpected error. You can try reloading. If the problem keeps happening, please share the details below with your administrator.'

    return (
      <div className="app-loading">
        <div className="card" style={{ maxWidth: 520 }}>
          <div className="card-body">
            <div className="col" style={{ alignItems: 'center', gap: 16, textAlign: 'center' }}>
              <div className="error-icon" aria-hidden="true" style={{ width: 64, height: 64, fontSize: 28 }}>
                {connectionIssue ? '⚡' : '!'}
              </div>
              <h2>{title}</h2>
              <p className="muted text-sm" style={{ maxWidth: 420 }}>{description}</p>
              {!connectionIssue && this.state.error?.message && (
                <details style={{ width: '100%', textAlign: 'left' }}>
                  <summary className="text-sm muted" style={{ cursor: 'pointer' }}>Show error details</summary>
                  <pre className="mono" style={{
                    background: 'var(--color-surface-hover)',
                    padding: 12, borderRadius: 8, marginTop: 8,
                    whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                    maxHeight: 200, overflow: 'auto',
                  }}>{String(this.state.error.message)}</pre>
                </details>
              )}
              <div className="row-tight">
                <button className="btn btn-secondary" onClick={this.handleReset}>
                  {connectionIssue ? 'Try again' : 'Dismiss'}
                </button>
                <button className="btn btn-primary" onClick={this.handleReload}>Reload page</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }
}
