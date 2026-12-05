import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assignmentApi } from '../../api/assignments'
import { useApi } from '../../hooks/useApi'
import { titleCase } from '../../utils/format'

const PAGE = 10
const roleName = (role) => (role === 'qa' ? 'QA' : titleCase(role))

/**
 * "View workload" (its own popup, over the Assign popup): each person's open
 * work as a stacked horizontal bar (in progress | assigned, not started),
 * least busy first - the same counts the Balanced split uses. Recorders are
 * listed, plus admins / QA with includeAdmins / includeQa; 4 rows show, the rest
 * load a page at a time as the list scrolls. Search runs on the server, so
 * it also finds people not loaded yet.
 *
 *   picked:   Set of user ids already chosen (By person) - marked in the list
 *   onToggle: (user_id) => void - when given, a row click adds/removes that person
 *   full:     no more people can be added (as many people as tasks)
 *   note:     an extra line under the intro (e.g. who the automatic methods use)
 *   source:   what to list instead of task workload - e.g. QA reviews waiting
 *             (pages/QaRoutingPage): { load(params) -> {items, total, max},
 *             cacheKey, intro, segments: [{ key, label, tip }] }
 */
const taskSource = (includeAdmins, includeQa) => ({
  load: (params) => assignmentApi.workload({ ...params, include_admins: includeAdmins, include_qa: includeQa })
    .then((r) => ({ items: r.items, total: r.total, max: r.max_open })),
  // cached for a minute under "tasks." - every assignment write
  // (api/assignments.js `fresh`) clears it, so it's never stale after assigning
  cacheKey: `tasks.workload.${includeAdmins ? 'a' : ''}${includeQa ? 'q' : ''}`,
  intro: 'Open tasks per person',
  segments: [
    { key: 'in_progress', label: 'In progress', tip: 'in progress' },
    { key: 'assigned', label: 'Assigned', tip: 'assigned, not started' },
  ],
})

const WorkloadPanel = ({ picked, onToggle, full, note, includeAdmins = false, includeQa = false, source: given }) => {
  const source = given || taskSource(includeAdmins, includeQa)
  const sum = (r) => source.segments.reduce((n, s) => n + (r[s.key] || 0), 0)
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('') // debounced query sent to the server
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250)
    return () => clearTimeout(t)
  }, [query])

  // First page, cached for a minute (the source's key says when it's cleared).
  const first = useApi(() => source.load({ skip: 0, limit: PAGE, search: q || undefined }), [q, source.cacheKey],
    { cacheKey: `${source.cacheKey}.${q}`, staleMs: 60_000 })
  const [more, setMore] = useState([]) // later pages, appended while scrolling
  const [loadingMore, setLoadingMore] = useState(false)
  useEffect(() => { setMore([]) }, [first.data])

  const rows = [...(first.data?.items ?? []), ...more]
  const total = first.data?.total ?? 0
  const hasMore = rows.length < total
  // one scale for every bar (and every page), so lengths compare across people
  const most = Math.max(1, first.data?.max ?? 0)
  const pickable = !!onToggle

  // Load the next page when the end of the list scrolls into view.
  const listRef = useRef(null)
  const endRef = useRef(null)
  const loadNext = useRef(null)
  loadNext.current = async () => {
    if (!hasMore || loadingMore || first.loading) return
    setLoadingMore(true)
    try {
      const page = await source.load({ skip: rows.length, limit: PAGE, search: q || undefined })
      setMore((prev) => [...prev, ...page.items])
    } catch { /* the end marker stays; scrolling again retries */ }
    finally { setLoadingMore(false) }
  }
  useEffect(() => {
    const end = endRef.current
    if (!end) return undefined
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadNext.current()
    }, { root: listRef.current, rootMargin: '40px' })
    io.observe(end)
    return () => io.disconnect()
  }, [hasMore, loadingMore])

  // Tooltip floats over the page (portal), so the scrolling list can't clip
  // it; above the row, or below when there's no room above.
  const [tip, setTip] = useState(null) // { row, x, y, below, locked }
  const showTip = (e, row, locked) => {
    const r = e.currentTarget.getBoundingClientRect()
    const below = r.top < 110
    setTip({ row, locked, x: Math.min(r.right - 24, window.innerWidth - 12), y: below ? r.bottom + 6 : r.top - 6, below })
  }

  return (
    <section className="wl" aria-label="Workload">
      <p className="wl-sub">
        {source.intro}, least busy first{pickable ? ' - click a row to pick them.' : '.'}
        {note && <><br />{note}</>}
      </p>

      <div className="wl-tools">
        <input type="search" className="input wl-search" placeholder="Search people…" value={query}
          onChange={(e) => setQuery(e.target.value)} aria-label="Search people" />
        <div className="wl-legend" aria-hidden="true">
          {source.segments.map((g) => <span key={g.key}><i className={`wl-key ${g.tone || g.key}`} />{g.label}</span>)}
        </div>
      </div>

      <div className="wl-list" role="list" ref={listRef} onScroll={() => setTip(null)}
        aria-busy={first.loading || loadingMore}>
        {first.loading && !first.data && [0, 1, 2].map((i) => <div key={i} className="wl-row wl-skeleton" aria-hidden="true" />)}
        {first.error && <div className="wl-empty">Couldn't load the workload. Close and try again.</div>}
        {first.data && rows.length === 0 && (
          <div className="wl-empty">{q ? `No one matches “${q}”.` : 'No active people yet.'}</div>
        )}
        {rows.map((r) => {
          const open = sum(r)
          const on = picked?.has(r.user_id)
          const locked = pickable && full && !on
          const label = `${r.name}, ${roleName(r.role)}: ${source.segments.map((g) => `${r[g.key] || 0} ${g.tip}`).join(', ')}`
          const Row = pickable ? 'button' : 'div'
          return (
            <Row key={r.user_id} role="listitem" type={pickable ? 'button' : undefined}
              className={`wl-row${pickable ? ' pickable' : ''}${on ? ' on' : ''}${locked ? ' locked' : ''}`}
              disabled={pickable ? locked : undefined} aria-pressed={pickable ? !!on : undefined}
              aria-label={pickable ? `${on ? 'Remove' : 'Pick'} ${label}` : label}
              tabIndex={pickable ? undefined : 0}
              onClick={pickable && !locked ? () => onToggle(r.user_id) : undefined}
              onMouseEnter={(e) => showTip(e, r, locked)} onMouseLeave={() => setTip(null)}
              onFocus={(e) => showTip(e, r, locked)} onBlur={() => setTip(null)}>
              <span className="wl-name">
                <span className="wl-check" aria-hidden="true">
                  {on && (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                  )}
                </span>
                <span className="truncate">{r.name}</span>
                <span className="wl-role">{roleName(r.role)}</span>
              </span>
              <span className="wl-track" aria-hidden="true">
                {source.segments.map((g) => (r[g.key] || 0) > 0 && (
                  <span key={g.key} className={`wl-seg ${g.tone || g.key}`} style={{ width: `${(r[g.key] / most) * 100}%` }} />
                ))}
              </span>
              <span className="wl-total">{open}</span>
            </Row>
          )
        })}
        {loadingMore && [0, 1, 2].map((i) => <div key={`more-${i}`} className="wl-row wl-skeleton" aria-hidden="true" />)}
        {hasMore && !loadingMore && <div ref={endRef} className="wl-end" aria-hidden="true" />}
      </div>
      {/* always present (empty when there's nothing to count) so the popup keeps its height */}
      <div className="wl-count" aria-live="polite">
        {first.data && total > 0 && (rows.length < total ? `Showing ${rows.length} of ${total} - scroll for more` : `${total} ${total === 1 ? 'person' : 'people'}`)}
      </div>

      {tip && createPortal(
        <div className={`wl-tip${tip.below ? ' below' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
          <strong>{tip.row.name} <span className="wl-role">{roleName(tip.row.role)}</span></strong>
          {source.segments.map((g) => (
            <span key={g.key}><i className={`wl-key ${g.tone || g.key}`} />{tip.row[g.key] || 0} {g.tip}</span>
          ))}
          {tip.locked && <span className="wl-tip-note">Already as many people as tasks</span>}
        </div>,
        document.body,
      )}
    </section>
  )
}

export default WorkloadPanel
