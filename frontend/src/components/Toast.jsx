import React from 'react'
import { useToast } from '../hooks/useToast'

const ICONS = {
  success: '✓',
  error:   '!',
  warning: '!',
  info:    'i',
}

const ToastRegion = () => {
  const { toasts, dismiss } = useToast()
  if (!toasts.length) return null

  return (
    <div className="toast-region" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.variant}`} role={t.variant === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon" aria-hidden="true">{ICONS[t.variant] || 'i'}</span>
          <div className="toast-body">
            {t.title && <div className="toast-title">{t.title}</div>}
            <div>{t.message}</div>
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => dismiss(t.id)}
            aria-label="Dismiss notification"
          >×</button>
        </div>
      ))}
    </div>
  )
}

export default ToastRegion
