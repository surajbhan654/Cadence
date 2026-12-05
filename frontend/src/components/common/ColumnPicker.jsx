import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconColumns } from './Icons'

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
)

/**
 * "Columns" button + popover checklist, driven by useColumnVisibility().
 * Rendered by <Table tableId=…> in the toolbar above the table. Columns are
 * listed in the same order they appear in the table.
 *
 * The popover is portalled to <body> and positioned under the button, so
 * a scrolling/clipping parent (e.g. a dialog body) can never cut it off.
 */
const ColumnPicker = ({ state }) => {
  const { hideable, isVisible, toggle, showAll, reset, shownCount, isDefault } = state
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const triggerRef = useRef(null)
  const panelRef = useRef(null)
  const allShown = shownCount === hideable.length

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect()
      if (!r) return
      const top = r.bottom + 8
      setPos({ top, right: Math.max(16, window.innerWidth - r.right), maxHeight: window.innerHeight - top - 16 })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e) => {
      if (triggerRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return
      setOpen(false)
    }
    // Capture phase + stopPropagation: Esc closes just this popover, not a
    // dialog it happens to sit in.
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  if (hideable.length < 2) return null

  return (
    <div className="colpick">
      <button ref={triggerRef} type="button" className={`colpick-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open}>
        <IconColumns width={16} height={16} />
        <span>Columns</span>
      </button>

      {open && pos && createPortal(
        <div ref={panelRef} className="colpick-panel" role="dialog" aria-label="Choose columns"
          style={{ top: pos.top, right: pos.right, maxHeight: pos.maxHeight }}>
          <div className="colpick-head">
            <div className="colpick-title">Columns</div>
            <button type="button" className="colpick-link" onClick={reset} disabled={isDefault}>Reset</button>
          </div>
          <div className="colpick-list">
            {hideable.map((c) => {
              const on = isVisible(c)
              const last = on && shownCount <= 1
              return (
                <button key={c.key} type="button" role="menuitemcheckbox" aria-checked={on}
                  className={`colpick-item${on ? ' on' : ''}`} disabled={last}
                  title={last ? 'At least one column stays visible' : undefined}
                  onClick={() => toggle(c.key)}>
                  <span className="colpick-check">{on && <Check />}</span>
                  <span className="grow">{c.header}</span>
                </button>
              )
            })}
          </div>
          <div className="colpick-foot">
            <button type="button" className="colpick-link" onClick={showAll} disabled={allShown}>Show all</button>
            <button type="button" className="colpick-done" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

export default ColumnPicker
