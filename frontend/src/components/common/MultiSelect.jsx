import React, { useEffect, useMemo, useRef, useState } from 'react'

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
)

// drawn, not the "×" character - a glyph sits off-centre depending on the font
const CloseIcon = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M2 2l6 6M8 2 2 8" />
  </svg>
)

const SearchIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
  </svg>
)

/**
 * Searchable multi-select: picked values sit above as removable chips; the
 * search box opens a short list (4 rows visible, the rest scroll) to add or
 * remove more. The list opens in place, under the box, so inside a dialog
 * it stays within the dialog (which scrolls if needed) instead of spilling out.
 *
 *   <MultiSelect label="Required operator skills" items={[{ item_id, name }]}
 *     selected={Set<id>} onChange={(nextSet) => ...} />
 * Read-only (chips only) when `onChange` is omitted. `max` caps how many can
 * be picked: once reached, the rest of the list is disabled until one is removed.
 */
const MultiSelect = ({
  label, optional, hint, items, selected, onChange, max,
  placeholder = 'Search…', emptyText = 'Nothing to pick from yet.', noneText = 'None selected.',
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const boxRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)
  // Only arrow keys scroll the list for the highlighted row; with the mouse
  // the user scrolls freely (hovering must never move the list).
  const keyNav = useRef(false)
  const listId = useRef(`ms-${Math.random().toString(36).slice(2, 8)}`).current
  const readOnly = !onChange

  const picked = items.filter((it) => selected.has(it.item_id))
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? items.filter((it) => it.name.toLowerCase().includes(q)) : items
  }, [items, query])

  const full = max != null && selected.size >= max
  const toggle = (id) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else if (full) return
    else next.add(id)
    onChange(next)
  }

  useEffect(() => {
    if (!open) return
    // Bring the whole list into view inside a scrolling dialog body.
    listRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    // Any press outside the search box and its list closes it (capture
    // phase, so a dialog or chip that stops the event can't keep it open).
    const onDown = (e) => {
      if (boxRef.current?.contains(e.target) || listRef.current?.contains(e.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  // Keep the highlighted row in view while arrowing through the list
  // (scrolls the list itself, not the page). Keyboard only.
  useEffect(() => {
    if (!keyNav.current) return
    keyNav.current = false
    const list = listRef.current
    const row = list?.querySelector(`[data-index="${active}"]`)
    if (!row) return
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 4
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 4
    }
  }, [active])

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && open) {
      // Close just the list, not a dialog it sits in.
      e.stopPropagation(); e.preventDefault(); setOpen(false); return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { setOpen(true); return }
      const step = e.key === 'ArrowDown' ? 1 : -1
      keyNav.current = true
      setActive((i) => (filtered.length ? (i + step + filtered.length) % filtered.length : 0))
    } else if (e.key === 'Enter' && open && filtered[active]) {
      e.preventDefault(); toggle(filtered[active].item_id)
    } else if (e.key === 'Backspace' && !query && picked.length) {
      toggle(picked[picked.length - 1].item_id)
    }
  }

  return (
    <div className="ms">
      {label && <div className="field-label" style={{ marginBottom: 'var(--space-2)' }}>{label}{optional && <span className="field-optional">optional</span>}</div>}

      <div className="ms-chips" aria-live="polite">
        {picked.length === 0 && <span className="subtle text-sm">{items.length ? noneText : emptyText}</span>}
        {picked.map((it) => (
          <span key={it.item_id} className="ms-chip">
            {it.name}
            {!readOnly && (
              <button type="button" className="ms-chip-x" onClick={() => toggle(it.item_id)}
                aria-label={`Remove ${it.name}`}><CloseIcon /></button>
            )}
          </span>
        ))}
      </div>

      {!readOnly && items.length > 0 && (
        <div ref={boxRef} className={`ms-box${open ? ' open' : ''}`} onClick={() => { setOpen(true); inputRef.current?.focus() }}>
          <SearchIcon />
          <input ref={inputRef} type="text" className="ms-input" value={query} placeholder={placeholder}
            role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
            aria-label={label ? `Search ${label.toLowerCase()}` : 'Search'}
            aria-activedescendant={open && filtered[active] ? `${listId}-${active}` : undefined}
            onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
            onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true) }} />
          {picked.length > 0 && <span className="ms-count">{picked.length} selected</span>}
        </div>
      )}
      {open && (
        <div ref={listRef} id={listId} className="ms-list" role="listbox" aria-multiselectable="true"
          aria-label={label}>
          {filtered.length === 0 && <div className="ms-empty">No matches for “{query}”</div>}
          {filtered.map((it, i) => {
            const on = selected.has(it.item_id)
            const locked = full && !on
            return (
              <div key={it.item_id} id={`${listId}-${i}`} data-index={i} role="option" aria-selected={on}
                aria-disabled={locked || undefined}
                className={`ms-option${on ? ' on' : ''}${locked ? ' locked' : ''}${i === active ? ' active' : ''}`}
                onMouseDown={(e) => e.preventDefault() /* keep focus in the search box */}
                onMouseEnter={() => setActive(i)} onClick={() => toggle(it.item_id)}>
                <span className="ms-check">{on && <Check />}</span>
                <span className="ms-option-name">{it.name}</span>
              </div>
            )
          })}
        </div>
      )}
      {hint && <div className="field-hint" style={{ marginTop: 'var(--space-2)' }}>{hint}</div>}
    </div>
  )
}

export default MultiSelect
