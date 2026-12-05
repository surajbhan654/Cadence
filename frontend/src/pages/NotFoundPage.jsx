import React from 'react'
import { Link } from 'react-router-dom'

const NotFoundPage = () => (
  <div className="app-loading">
    <div className="card" style={{ maxWidth: 460 }}>
      <div className="card-body">
        <div className="col" style={{ alignItems: 'center', gap: 12, textAlign: 'center' }}>
          <div className="empty-icon" aria-hidden="true" style={{ width: 72, height: 72, fontSize: 30 }}>🧭</div>
          <h2>Page not found</h2>
          <p className="muted text-sm">
            We couldn't find the page you were looking for. It may have been moved or deleted.
          </p>
          <Link to="/" className="btn btn-primary">Back to dashboard</Link>
        </div>
      </div>
    </div>
  </div>
)

export default NotFoundPage
