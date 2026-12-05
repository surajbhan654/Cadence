import React from 'react'
import ReactDOM from 'react-dom/client'

import './styles/index.css'
import './styles/theme-dark.css'
import { APP_ENV } from './config/env'
import App from './App'
import log from './utils/logger'

log.info('App bootstrap', { mode: APP_ENV.MODE })

// Global handlers — surface in console with consistent prefixes so unhandled
// promise rejections and thrown errors are easy to spot.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (e) => {
    log.error('Unhandled promise rejection', e.reason)
  })
  window.addEventListener('error', (e) => {
    log.error('Uncaught error', e.error || e.message)
  })
}

const ConfigError = () => (
  <div className="app-loading">
    <div className="card" style={{ maxWidth: 520 }}>
      <div className="card-body">
        <h2 style={{ marginBottom: 8 }}>Configuration error</h2>
        <p className="muted text-sm" style={{ marginBottom: 12 }}>
          Required environment variables are missing. Check your <code>.env</code> file
          and restart the dev server.
        </p>
        <ul className="text-sm" style={{ margin: 0, paddingLeft: 20 }}>
          {!APP_ENV.API_URL && <li><code>VITE_API_URL</code> is not set</li>}
        </ul>
      </div>
    </div>
  </div>
)

const rootEl = document.getElementById('root')
if (!rootEl) {
  log.error('Mount point #root not found in index.html')
} else if (!APP_ENV.API_URL) {
  ReactDOM.createRoot(rootEl).render(<ConfigError />)
} else {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}
