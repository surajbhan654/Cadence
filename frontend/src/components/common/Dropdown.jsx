import React, { useEffect, useRef, useState } from 'react'

/**
 * Single-choice dropdown that looks like a .select but opens a short list:
 * 5 rows visible, the rest scroll (a native <select> list can't be limited).
 *
 *   <Dropdown ariaLabel="Change type" value={v} onChange={setV}
 *     options={[{ value: '', label: 'All' }, { header: 'Group' }, { value: 'a', label: 'A' }]} />
 * Keyboard: Enter / Space / arrows open; arrows move; Enter picks; Esc closes.
 */
const Dropdown = ({ value, onChange, options, ariaLabel, className = '', style }) => {
  const [open, setOpen] = useState(false)
  const choices = options.filter((o) => !o.header)
  const current = choices.find((o) => String(o.value) === String(value)) || choices[0]
  const [active, setActive] = useState(0)
  const boxRef = useRef(null)
  const listRef = useRef(null)
  const btnRef = useRef(null)
  const keyNav = useRef(true)   // only keys / opening scroll the list, never hover
  const listId = useRef(`dd-${Math.random().toString(36).slice(2, 8)}`).current

  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  // keep the highlighted row in view (keyboard) / the picked one on open
  useEffect(() => {
    if (open && keyNav.current) listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const show = () => { keyNav.current = true; setActive(Math.max(0, choices.indexOf(current))); setOpen(true) }
  const pick = (o) => { onChange(o.value); setOpen(false); btnRef.current?.focus() }

  const onKey = (e) => {
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); show() }
      return
    }
    keyNav.current = true
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(choices.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(choices.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(choices[active]) }
    else if (e.key === 'Tab') setOpen(false)
  }

  let i = -1
  return (
    <div className={`dd ${className}`} ref={boxRef} style={style}>
      <button ref={btnRef} type="button" className="select dd-btn" aria-label={ariaLabel}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}>
        <span className="dd-value">{current?.label}</span>
        <svg className="dd-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <ul className="dd-list" id={listId} role="listbox" aria-label={ariaLabel} ref={listRef}>
          {options.map((o) => {
            if (o.header) return <li key={`h-${o.header}`} className="dd-header" role="presentation">{o.header}</li>
            i += 1
            const n = i
            const on = o === current
            return (
              <li key={o.value} id={`${listId}-${n}`} data-i={n} role="option" aria-selected={on}
                className={`dd-option${n === active ? ' active' : ''}${on ? ' on' : ''}`}
                onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => { keyNav.current = false; setActive(n) }} onClick={() => pick(o)}>
                {o.label}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export default Dropdown
