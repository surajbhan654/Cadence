import React, { useState } from 'react'
import Button from '../common/Button'

const NEW_TASK_OPTIONS = [
  { key: 'manual', label: 'Manual', description: 'Build one task step by step' },
  { key: 'import', label: 'Import from sheet', description: 'Bulk create from a CSV / Excel file' },
  { key: 'ai', label: 'Generate with AI', description: 'Balanced, diverse tasks drafted for review', badge: 'AI' },
]

// An option whose handler isn't passed is shown but disabled (e.g. while
// that creation path is being rebuilt for the new task format).
const UNAVAILABLE_NOTE = 'Being updated for the new task format'

const NewTaskMenu = ({ onManual, onImport, onAiGenerate }) => {
  const [open, setOpen] = useState(false)
  const rootRef = React.useRef(null)

  React.useEffect(() => {
    if (!open) return
    const onClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const handlers = { manual: onManual, import: onImport, ai: onAiGenerate }
  const pick = (key) => {
    setOpen(false)
    handlers[key]?.()
  }

  return (
    <div className="new-task-menu" ref={rootRef} style={{ position: 'relative' }}>
      <Button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="true" aria-expanded={open}>
        + New task ▾
      </Button>
      {open && (
        <div className="new-task-menu-panel" role="menu">
          {NEW_TASK_OPTIONS.map((opt) => {
            const available = !!handlers[opt.key]
            return (
              <button key={opt.key} type="button" role="menuitem" className="new-task-menu-item"
                disabled={!available} aria-disabled={!available} onClick={() => pick(opt.key)}>
                <span className="new-task-menu-item-main">
                  <span className="new-task-menu-item-label">{opt.label}</span>
                  {opt.badge && <span className="new-task-menu-item-badge">{opt.badge}</span>}
                </span>
                <span className="new-task-menu-item-desc">{available ? opt.description : UNAVAILABLE_NOTE}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default NewTaskMenu