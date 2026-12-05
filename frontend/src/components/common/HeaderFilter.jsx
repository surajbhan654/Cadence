import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Funnel icon for a table header (Table column `headerExtra`): opens a short
 * multi-select list - click an option to add it, click again to remove it
 * (the menu stays open). `value` is an array; [] = no filter. A small count
 * on the icon shows how many are picked, and Clear (in the menu) drops them
 * all. The list floats over the page (portal), so the table's scroll box
 * can't clip it.
 *
 *   <HeaderFilter label="Status" value={['assigned']} onChange={setStatuses}
 *     options={[{ value: 'assigned', label: 'Assigned' }, { value: 'rejected', label: 'Rejected' }]} />
 *
 * Several filters under one icon: pass `sections` instead - each
 * { label, value, onChange, options, emptyNote? } gets its own heading.
 *   <HeaderFilter label="Location" sections={[{ label: 'Domain', ... }, { label: 'Room', ... }]} />
 */
const isSet = (v) => v !== '' && v != null
const has = (list, v) => list.some((x) => String(x) === String(v))

const HeaderFilter = ({ label, value, onChange, options, sections }) => {
  const [pos, setPos] = useState(null) // { left, top } while open
  const btnRef = useRef(null)
  const menuRef = useRef(null)
  const scrollRef = useRef(null) // the options list (scrolls; the footer stays put)
  const multi = !!sections
  const groups = (sections || [{ value, onChange, options }]).map((g) => ({ ...g, value: g.value ?? [] }))
  // what's picked, for the icon's tooltip: "Status: Assigned, Rejected"
  const picked = groups.flatMap((g) => g.options.filter((o) => has(g.value, o.value)).map((o) => o.label))
  const count = groups.reduce((n, g) => n + g.value.length, 0)
  const active = count > 0

  useEffect(() => {
    if (!pos) return undefined
    const close = (e) => {
      if (!menuRef.current?.contains(e.target) && !btnRef.current?.contains(e.target)) setPos(null)
    }
    const onKey = (e) => { if (e.key === 'Escape') { setPos(null); btnRef.current?.focus() } }
    // close when the page moves under it - but not for the scroll that
    // brought the icon into view as it was tapped (phones)
    const openedAt = performance.now()
    const onScroll = (e) => {
      if (performance.now() - openedAt > 300 && !menuRef.current?.contains(e.target)) setPos(null)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    // focus the first picked option and scroll the list (not the page) to it
    const first = menuRef.current?.querySelector('[aria-checked="true"]') || menuRef.current?.querySelector('[role="menuitemcheckbox"]')
    if (first) {
      first.focus({ preventScroll: true })
      scrollRef.current.scrollTop = Math.max(0, first.offsetTop - 4)
    }
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [pos])

  const toggle = (e) => {
    e.stopPropagation()
    if (pos) { setPos(null); return }
    const r = btnRef.current.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 208)), top: r.bottom + 6 })
  }
  const pick = (g, v) => {
    g.onChange(has(g.value, v) ? g.value.filter((x) => String(x) !== String(v)) : [...g.value, v])
  }
  const clearAll = () => {
    groups.forEach((g) => { if (g.value.length) g.onChange([]) })
    setPos(null)
    btnRef.current?.focus()
  }

  const onMenuKey = (e) => {
    const items = [...menuRef.current.querySelectorAll('[role="menuitemcheckbox"], .th-filter-clear')]
    const i = items.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(0, i - 1)]?.focus() }
    else if (e.key === 'Tab') setPos(null)
  }

  return (
    <>
      <button ref={btnRef} type="button" className={`th-filter${active ? ' on' : ''}`}
        aria-label={`Filter ${label}${active ? ` (${picked.join(', ')})` : ''}`}
        title={active ? `${label}: ${picked.join(', ')}` : `Filter ${label}`}
        aria-haspopup="menu" aria-expanded={!!pos} onClick={toggle}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill={active ? 'currentColor' : 'none'} stroke="currentColor"
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />
        </svg>
        {active && <span className="th-filter-count" aria-hidden="true">{count}</span>}
      </button>
      {pos && createPortal(
        <div ref={menuRef} className={`th-filter-menu${multi ? ' multi' : ''}`} role="menu" aria-label={`Filter ${label}`}
          style={{ left: pos.left, top: pos.top }} onKeyDown={onMenuKey}>
          <div className="th-filter-scroll" ref={scrollRef}>
            {groups.map((g, gi) => (
              <div key={g.label || gi} role="group" aria-label={g.label} className="th-filter-group">
                {multi && <div className="th-filter-heading" aria-hidden="true">{g.label}</div>}
                {g.emptyNote
                  ? <div className="th-filter-note">{g.emptyNote}</div>
                  : g.options.filter((o) => isSet(o.value)).map((o) => {
                    const on = has(g.value, o.value)
                    return (
                      <button key={o.value} type="button" role="menuitemcheckbox" aria-checked={on}
                        className={`th-filter-option${on ? ' on' : ''}`} onClick={() => pick(g, o.value)}>
                        <span className="th-filter-box" aria-hidden="true">
                          {on && (
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                              strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                          )}
                        </span>
                        {o.label}
                      </button>
                    )
                  })}
              </div>
            ))}
          </div>
          {active && (
            <div className="th-filter-foot">
              <button type="button" className="th-filter-clear" onClick={clearAll}>Clear</button>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}

export default HeaderFilter
