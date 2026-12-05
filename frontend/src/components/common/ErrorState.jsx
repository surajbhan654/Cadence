import React from 'react'
import Button from './Button'

/**
 * `error` is the parsed {status, message} shape useApi returns - pass it
 * directly and a 403 automatically renders as a distinct "Permission
 * denied" state (lock icon, no retry button - retrying can't fix a missing
 * permission) instead of the generic "Something went wrong" / Try again.
 * Any of title/description/icon/onRetry can still be set explicitly to
 * override the derived defaults.
 */
const ErrorState = ({
  error,
  title,
  description,
  onRetry,
  retryLabel = 'Try again',
  icon,
}) => {
  const isForbidden = error?.status === 403
  const finalTitle = title ?? (isForbidden ? 'Permission denied' : 'Something went wrong')
  const finalDescription = description ?? (isForbidden
    ? "You don't have permission to view this. If you think this is a mistake, contact your admin."
    : (error?.message || 'Please try again. If the problem persists, contact your administrator.'))
  const finalIcon = icon ?? (isForbidden ? '🔒' : '!')
  const finalOnRetry = isForbidden ? undefined : onRetry

  return (
    <div className="error-state" role="alert">
      <div className="error-icon" aria-hidden="true">{finalIcon}</div>
      <h4>{finalTitle}</h4>
      {finalDescription && <p className="text-sm muted" style={{ maxWidth: 420 }}>{finalDescription}</p>}
      {finalOnRetry && (
        <Button variant="secondary" size="sm" onClick={finalOnRetry}>{retryLabel}</Button>
      )}
    </div>
  )
}

export default ErrorState
