import React, { createContext, useCallback, useMemo, useState } from 'react'
import log from '../utils/logger'

export const ToastContext = createContext(null)

let _id = 0
const nextId = () => ++_id

const DEFAULT_DURATION = 4500

export const ToastProvider = ({ children }) => {
  const [toasts, setToasts] = useState([])

  const dismiss = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id))
  }, [])

  const push = useCallback((toast) => {
    const id = nextId()
    const t = {
      id,
      variant: 'info',
      duration: DEFAULT_DURATION,
      ...toast,
    }
    log.ui('Toast', { id, variant: t.variant, title: t.title, message: t.message })
    setToasts((curr) => [...curr, t])
    if (t.duration > 0) setTimeout(() => dismiss(id), t.duration)
    return id
  }, [dismiss])

  const api = useMemo(() => ({
    toasts,
    dismiss,
    push,
    success: (message, title) => push({ variant: 'success', title, message }),
    error:   (message, title) => push({ variant: 'error',   title, message, duration: 6500 }),
    warning: (message, title) => push({ variant: 'warning', title, message }),
    info:    (message, title) => push({ variant: 'info',    title, message }),
  }), [toasts, dismiss, push])

  return <ToastContext.Provider value={api}>{children}</ToastContext.Provider>
}
