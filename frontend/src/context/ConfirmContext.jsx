import React, { createContext, useCallback, useContext, useRef, useState } from 'react'
import Modal from '../components/common/Modal'
import Button from '../components/common/Button'

/**
 * One "Are you sure?" popup for the whole app.
 *
 *   const confirm = useConfirm()
 *   if (!(await confirm({ title: 'Delete Kitchen?', message: "This can't be undone.", confirmLabel: 'Delete' }))) return
 *
 * Resolves true on confirm, false on Cancel / Esc / backdrop. `tone` is
 * 'danger' (default, red button) or 'primary'.
 */
const ConfirmContext = createContext(null)

export const ConfirmProvider = ({ children }) => {
  const [ask, setAsk] = useState(null) // { title, message, confirmLabel, cancelLabel, tone }
  const resolver = useRef(null)

  const confirm = useCallback((opts) => new Promise((resolve) => {
    resolver.current?.(false)          // a newer question replaces an unanswered one
    resolver.current = resolve
    setAsk({ confirmLabel: 'Delete', cancelLabel: 'Cancel', tone: 'danger', ...opts })
  }), [])

  const answer = (ok) => {
    resolver.current?.(ok)
    resolver.current = null
    setAsk(null)
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {ask && (
        <Modal open onClose={() => answer(false)} title={ask.title || 'Are you sure?'} size="sm"
          footer={(
            <>
              <Button variant="ghost" onClick={() => answer(false)}>{ask.cancelLabel}</Button>
              <Button variant={ask.tone === 'danger' ? 'danger' : 'primary'} onClick={() => answer(true)}>
                {ask.confirmLabel}
              </Button>
            </>
          )}>
          <div className="confirm-body">
            {ask.tone === 'danger' && (
              <span className="confirm-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4M12 17h.01" />
                  <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
              </span>
            )}
            <div className="confirm-text">{ask.message}</div>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  )
}

export const useConfirm = () => {
  const confirm = useContext(ConfirmContext)
  if (!confirm) throw new Error('useConfirm must be used inside <ConfirmProvider>')
  return confirm
}
