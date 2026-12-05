import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import log from '../../utils/logger'

/**
 * Accessible modal:
 *  - Closes on ESC and backdrop click (unless `closeOnBackdrop={false}`).
 *  - Locks body scroll while open.
 *  - Focuses the first focusable element on open and restores focus on close.
 *  - Stacks: a popup opened from another sits on top of it, and ESC only
 *    closes the top one.
 */
const openStack = [] // ids of open modals, last = top
// Page scroll is locked while ANY modal is open: the first one to open saves
// the original value, the last one to close restores it - so stacked popups
// closing together (in any order) can never leave the page stuck unscrollable.
let savedOverflow = null
const Modal = ({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',          // sm | md | lg | xl | 2xl
  closeOnBackdrop = true,
  // Big forms read better edge-to-edge on phones than as a floating card.
  fullscreenOnMobile = false,
}) => {
  const dialogRef = useRef(null)
  const idRef = useRef(null)
  if (!idRef.current) idRef.current = Symbol('modal')
  const previousFocusRef = useRef(null)

  useEffect(() => {
    if (!open) return
    log.ui('Modal opened', { title })
    previousFocusRef.current = document.activeElement
    const id = idRef.current
    if (openStack.length === 0) savedOverflow = document.body.style.overflow
    openStack.push(id)
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape' && openStack[openStack.length - 1] === id) {
        e.stopPropagation()
        onClose?.()
      }
    }
    document.addEventListener('keydown', onKey)
    // Focus the modal
    setTimeout(() => {
      const focusable = dialogRef.current?.querySelector(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )
      focusable?.focus()
    }, 0)

    return () => {
      document.removeEventListener('keydown', onKey)
      const at = openStack.lastIndexOf(id)
      if (at >= 0) openStack.splice(at, 1)
      if (openStack.length === 0) { document.body.style.overflow = savedOverflow ?? ''; savedOverflow = null }
      previousFocusRef.current?.focus?.()
      log.ui('Modal closed', { title })
    }
  }, [open, onClose, title])

  if (!open) return null

  const maxWidth = { sm: 420, lg: 720, xl: 960, '2xl': 1180 }[size] ?? 520

  return createPortal(
    <div
      className={`modal-backdrop${fullscreenOnMobile ? ' modal-backdrop-fullscreen-mobile' : ''}`}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose?.()
      }}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className={`modal${fullscreenOnMobile ? ' modal-fullscreen-mobile' : ''}`}
        style={{ maxWidth }}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        {title && (
          <div className="modal-header">
            <h3>{title}</h3>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              aria-label="Close dialog"
            >×</button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export default Modal
