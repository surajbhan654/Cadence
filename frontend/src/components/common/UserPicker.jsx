import React, { useState, useRef, useEffect, useMemo } from 'react'
import Badge from './Badge'
import { roleLabel } from '../../utils/format'

/**
 * "Assign to" style user picker - a custom dropdown (not a native <select>)
 * so each row can show name/email + role badge instead of a single flat
 * text line. One box, not two: closed, it shows the selected user's name
 * (or placeholder); opening it turns that same box into the search field
 * directly - there's no separate "search" input stacked below it.
 */
const UserPicker = ({
  label, hint, error, required,
  users = [],       // [{user_id, name, email, role}]
  value,
  onChange,
  loading = false,
  placeholder = 'Select a user',
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const openPicker = () => {
    setQuery('')
    setOpen(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const selected = users.find((u) => String(u.user_id) === String(value))
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) => u.name.toLowerCase().includes(q)
        || (u.email || '').toLowerCase().includes(q)
        || roleLabel(u.role).toLowerCase().includes(q),
    )
  }, [users, query])

  return (
    <div className="field">
      {label && (
        <label className="field-label">
          {label}
          {required && <span className="required" aria-hidden="true">*</span>}
        </label>
      )}
      <div className="user-picker" ref={rootRef}>
        {open ? (
          <div className="user-picker-trigger user-picker-search-mode">
            <span className="user-picker-search-icon" aria-hidden="true">🔎</span>
            <input
              ref={inputRef}
              type="text"
              className="user-picker-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or role…"
              aria-label="Search users"
            />
          </div>
        ) : (
          <button
            type="button"
            className="user-picker-trigger"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-invalid={!!error || undefined}
            onClick={openPicker}
          >
            {selected ? (
              <span className="user-picker-selected">
                <span className="user-picker-name">{selected.name}</span>
              </span>
            ) : (
              <span className="user-picker-placeholder">{loading ? 'Loading users…' : placeholder}</span>
            )}
            <span className="user-picker-caret" aria-hidden="true">▾</span>
          </button>
        )}
        {open && (
          <div className="user-picker-panel" role="listbox">
            <div className="user-picker-list">
              {filtered.length === 0 && <div className="user-picker-empty">No matching users.</div>}
              {filtered.map((u) => {
                const isActive = String(u.user_id) === String(value)
                return (
                  <button
                    type="button"
                    key={u.user_id}
                    className={`user-picker-item ${isActive ? 'active' : ''}`}
                    role="option"
                    aria-selected={isActive}
                    onClick={() => { onChange(u.user_id); setOpen(false) }}
                  >
                    <span className="user-picker-item-text grow">
                      <span className="user-picker-name">{u.name}</span>
                      {u.email && <span className="user-picker-email">{u.email}</span>}
                    </span>
                    <Badge variant="primary">{roleLabel(u.role)}</Badge>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error" role="alert">{error}</span>}
    </div>
  )
}

export default UserPicker
