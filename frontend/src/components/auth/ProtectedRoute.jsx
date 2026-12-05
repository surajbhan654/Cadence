import React from 'react'
import { Navigate, useLocation, Outlet } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import Spinner from '../common/Spinner'
import log from '../../utils/logger'

/**
 * Gate for authenticated routes. While the session probe is in flight, shows
 * a spinner. If anonymous, redirects to /login and preserves the desired URL
 * so we can bounce back after a successful login.
 *
 * Optional `permission` prop gates by permission code(s):
 *   <ProtectedRoute permission="tasks.create"> ... </ProtectedRoute>
 *   <ProtectedRoute permission={['tasks.update', 'tasks.delete_own']}> ... </ProtectedRoute>
 */
const ProtectedRoute = ({ permission, children }) => {
  const { isAuthenticated, isChecking, hasPermission, hasAnyPermission, viewLost } = useAuth()
  const location = useLocation()

  if (isChecking) {
    return (
      <div className="app-loading">
        <div className="col" style={{ alignItems: 'center' }}>
          <Spinner size="lg" />
          <span className="muted text-sm">Checking your session…</span>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    // the home page itself: show the public landing page instead of the sign-in form
    if (location.pathname === '/' && !location.search) return <Navigate to="/welcome" replace />
    log.route('Redirecting to /login', { from: location.pathname })
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  if (permission) {
    const ok = Array.isArray(permission)
      ? hasAnyPermission(permission)
      : hasPermission(permission)
    if (!ok) {
      log.perm('Permission denied for route', { path: location.pathname, permission })
      // Their recorder / QA view was just turned off - go home, not "denied".
      return <Navigate to={viewLost ? '/' : '/403'} replace />
    }
  }

  return children ?? <Outlet />
}

export default ProtectedRoute
