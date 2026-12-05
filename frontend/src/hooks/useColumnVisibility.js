import { useCallback, useMemo, useState } from 'react'

/**
 * Per-table column visibility, remembered in this browser.
 *
 * A column is user-toggleable unless it's a utility column: `hideable:
 * false`, or no plain-text header (row-select checkbox, action buttons).
 * Visible by default unless `defaultHidden: true`.
 *
 * Stored as an explicit {key: boolean} map of what the user changed, so a
 * column added to the table later shows up with its own default instead
 * of being hidden just because an older saved list didn't mention it.
 */
export const isHideable = (c) => c.hideable !== false && typeof c.header === 'string' && c.header.trim() !== ''

// Bump the version to discard everyone's saved choices once (e.g. after
// the default column sets change) - v2: defaults reset to the essential
// columns only.
const STORAGE_PREFIX = 'orbit.columns.v2.'

const read = (tableId) => {
  if (!tableId) return {}
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_PREFIX + tableId) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const write = (tableId, value) => {
  if (!tableId) return
  try {
    window.localStorage.setItem(STORAGE_PREFIX + tableId, JSON.stringify(value))
  } catch { /* private mode / storage full - just don't persist */ }
}

export const useColumnVisibility = (tableId, columns) => {
  const [stored, setStored] = useState(() => ({ tableId, overrides: read(tableId) }))
  // One <Table> can switch tables (e.g. My assignments' tabs) - reload the
  // saved choice for the new id during render rather than showing the old.
  if (stored.tableId !== tableId) setStored({ tableId, overrides: read(tableId) })
  const overrides = stored.tableId === tableId ? stored.overrides : read(tableId)
  const setOverrides = (next) => setStored({ tableId, overrides: next })

  const hideable = useMemo(() => columns.filter(isHideable), [columns])
  const isVisible = useCallback(
    (c) => !isHideable(c) || (overrides[c.key] ?? !c.defaultHidden),
    [overrides],
  )
  const visibleColumns = useMemo(() => columns.filter(isVisible), [columns, isVisible])
  const shownCount = hideable.filter(isVisible).length

  const save = (next) => { setOverrides(next); write(tableId, next) }

  const toggle = (key) => {
    const col = hideable.find((c) => c.key === key)
    if (!col) return
    const currentlyOn = isVisible(col)
    if (currentlyOn && shownCount <= 1) return // never hide the last one
    save({ ...overrides, [key]: !currentlyOn })
  }
  const showAll = () => save(Object.fromEntries(hideable.map((c) => [c.key, true])))
  const reset = () => save({})
  const isDefault = hideable.every((c) => isVisible(c) === !c.defaultHidden)

  return { visibleColumns, hideable, isVisible, toggle, showAll, reset, shownCount, isDefault }
}
