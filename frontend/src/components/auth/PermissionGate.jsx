import React from 'react'
import { useAuth } from '../../hooks/useAuth'

/**
 * Render `children` only when the current user has the given permission(s).
 * Accepts a single code or an array (OR logic). Optional `fallback`.
 */
const PermissionGate = ({ permission, fallback = null, children }) => {
  const { hasPermission, hasAnyPermission } = useAuth()
  const ok = Array.isArray(permission)
    ? hasAnyPermission(permission)
    : hasPermission(permission)
  return ok ? <>{children}</> : fallback
}

export default PermissionGate
