import React, { useCallback, useEffect, useState } from 'react'
import { useToast } from '../../hooks/useToast'
import { refreshTaxonomy } from '../../hooks/useTaxonomy'
import { apiErrorToast } from '../../utils/errorMessages'
import { headingCase } from '../../utils/format'

/**
 * Toggleable chips over a list of taxonomy items.
 *   <ChipPicker items={rooms} selected={Set<id>} onChange={(nextSet) => ...} />
 * Read-only when `onChange` is omitted or `disabled`.
 */
export const ChipPicker = ({ items, selected, onChange, disabled = false, emptyText = 'Nothing to pick from yet.' }) => {
  if (!items.length) return <span className="subtle text-sm">{emptyText}</span>
  const readOnly = disabled || !onChange
  const toggle = (id) => {
    const next = new Set(selected)
    next.has(id) ? next.delete(id) : next.add(id)
    onChange(next)
  }
  return (
    <div className="tx-chips">
      {items.map((it) => {
        const on = selected.has(it.item_id)
        return (
          <button
            key={it.item_id}
            type="button"
            className={`tx-chip${on ? ' on' : ''}${readOnly ? ' static' : ''}`}
            aria-pressed={on}
            disabled={readOnly}
            onClick={() => toggle(it.item_id)}
          >
            {it.name}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Wraps a taxonomy write: tracks busy state, refreshes the shared
 * taxonomy cache on success, toasts on failure.
 *   const [save, saving] = useTaxonomySave()
 *   save(() => taxonomyApi.setLinks(...), 'Rooms updated')
 */
export const useTaxonomySave = () => {
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const save = useCallback(async (fn, successMessage) => {
    setSaving(true)
    try {
      const result = await fn()
      await refreshTaxonomy()
      if (successMessage) toast.success(successMessage)
      return result ?? true
    } catch (err) {
      apiErrorToast(toast, err, 'Could not save')
      return false
    } finally {
      setSaving(false)
    }
  }, [toast])
  return [save, saving]
}

/** Remembered open/closed state of collapsible sections (this browser only),
 *  shared by every section on the page so one can't overwrite another's.
 *    const [isOpen, toggle] = useOpenSections()  // every section starts collapsed
 */
const OPEN_KEY = 'orbit.taxonomy.open.v2'
let openState = (() => {
  try { return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') } catch { return {} }
})()
const openListeners = new Set()

export const useOpenSections = (defaults = {}) => {
  const [, rerender] = useState(0)
  useEffect(() => {
    const fn = () => rerender((n) => n + 1)
    openListeners.add(fn)
    return () => openListeners.delete(fn)
  }, [])
  const isOpen = (id) => (id in openState ? !!openState[id] : !!defaults[id])
  const toggle = (id) => {
    openState = { ...openState, [id]: !isOpen(id) }
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(openState)) } catch { /* private mode */ }
    openListeners.forEach((fn) => fn())
  }
  return [isOpen, toggle]
}

/** A section that collapses to a single summary row. `plain` keeps the
 *  body on the card surface (for content that isn't wrapped in its own card). */
const Chevron = () => (
  <svg className="tx-collapse-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
)

/** `actions` (e.g. a small Preview button) sit right after the title and
 *  work without toggling the section. The whole header still toggles on
 *  click; the title is the keyboard-focusable toggle. */
export const Collapsible = ({ id, title, summary, actions, open, onToggle, plain = false, children }) => (
  <section className={`tx-collapse${open ? ' open' : ''}${plain ? ' plain' : ''}`}>
    {actions ? (
      <div className="tx-collapse-head has-actions" onClick={() => onToggle(id)}>
        <span className="tx-collapse-text">
          <span className="tx-collapse-titlerow">
            <button type="button" className="tx-collapse-title tx-collapse-toggle"
              onClick={(e) => { e.stopPropagation(); onToggle(id) }}
              aria-expanded={open} aria-controls={`tx-collapse-${id}`}>
              {headingCase(title)}
            </button>
            <span className="tx-collapse-actions" onClick={(e) => e.stopPropagation()}>{actions}</span>
          </span>
          {summary && <span className="tx-collapse-summary">{summary}</span>}
        </span>
        <Chevron />
      </div>
    ) : (
      <button type="button" className="tx-collapse-head" onClick={() => onToggle(id)}
        aria-expanded={open} aria-controls={`tx-collapse-${id}`}>
        <span className="tx-collapse-text">
          <span className="tx-collapse-title">{headingCase(title)}</span>
          {summary && <span className="tx-collapse-summary">{summary}</span>}
        </span>
        <Chevron />
      </button>
    )}
    {open && <div id={`tx-collapse-${id}`} className="tx-collapse-body">{children}</div>}
  </section>
)
