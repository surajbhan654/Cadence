import React from 'react'
import { Link } from 'react-router-dom'

const ForbiddenPage = () => (
  <div className="app-loading">
    <div className="card" style={{ maxWidth: 460 }}>
      <div className="card-body">
        <div className="col" style={{ alignItems: 'center', gap: 12, textAlign: 'center' }}>
          <div className="error-icon" aria-hidden="true" style={{ width: 72, height: 72, fontSize: 30 }}>🔒</div>
          <h2>Access denied</h2>
          <p className="muted text-sm">
            You don't have permission to view this area. If you think this is a
            mistake, please contact your team lead.
          </p>
          <Link to="/" className="btn btn-primary">Back to dashboard</Link>
        </div>
      </div>
    </div>
  </div>
)

export default ForbiddenPage
