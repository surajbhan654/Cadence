import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Card, CardHeader, CardBody } from '../common/Card'
import Avatar from '../common/Avatar'
import Button from '../common/Button'
import Dropdown from '../common/Dropdown'
import EmptyState from '../common/EmptyState'
import Pagination from '../common/Pagination'
import ErrorState from '../common/ErrorState'
import { Skeleton } from '../common/Skeleton'
import { taxonomyApi } from '../../api/taxonomy'
import { parseApiError } from '../../utils/errorMessages'
import { formatDate, formatDateTime } from '../../utils/format'

/**
 * Every Task Taxonomy change, newest first, grouped by day: who, what, when
 * and exactly what changed (shown inline). Read-only: the server writes
 * these rows itself in the same save as the change, and the table refuses
 * edits and deletes.
 */

const PAGE = 10   // one short page at a time

const ACTIONS = [
  ['added', 'Added'], ['edited', 'Edited'], ['removed', 'Removed'],
  ['restored', 'Restored'], ['deleted', 'Deleted'], ['updated', 'Rules changed'],
]
const TONE = { added: 'add', restored: 'add', edited: 'edit', updated: 'rule', removed: 'off', deleted: 'del' }

// rule / settings targets (item kinds come from the taxonomy itself)
const RULE_TYPES = [
  ['collection_agent', 'Allowed agents per collection type'],
  ['domain_room', 'Rooms in a domain'],
  ['room_object', 'Objects in a room'],
  ['domain_focus', 'Focus per domain'],
  ['object_focus', 'Focus per object'],
  ['applicability', 'Parameter applicability'],
  ['skill_requirement', 'Required skills'],
  ['task_time', 'Task time limits'],
  ['category', 'Categories'],
]
const LINK_TYPES = new Set(['collection_agent', 'domain_room', 'room_object', 'domain_focus', 'object_focus'])

// "Changed <what> <b>target</b>" for rule changes
const RULE_HEAD = {
  collection_agent: ['Changed allowed agents for', ''],
  domain_room: ['Changed rooms in', ''],
  room_object: ['Changed objects in', ''],
  domain_focus: ['Changed focus areas for', ''],
  object_focus: ['Changed focus areas for', ''],
  applicability: ['Changed where', 'applies'],
  skill_requirement: ['Changed required skills for', ''],
}

const FIELD = { name: 'Name', code: 'Code', description: 'Description', sort_order: 'Order', meta: 'Details' }

// ---------- small inline icons (one per kind of change) ----------
const svg = (d) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
)
const ICON = {
  added: svg(<path d="M12 5v14M5 12h14" />),
  edited: svg(<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />),
  removed: svg(<><circle cx="12" cy="12" r="8" /><path d="M8.5 12h7" /></>),
  restored: svg(<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />),
  deleted: svg(<path d="M5 7h14M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />),
  updated: svg(<path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4" />),
}

// ---------- dates ----------
// local-day boundaries -> ISO, so "from 12 Oct" means the viewer's 12 Oct
const dayStart = (d) => (d ? new Date(`${d}T00:00:00`).toISOString() : undefined)
const dayAfter = (d) => {
  if (!d) return undefined
  const x = new Date(`${d}T00:00:00`)
  x.setDate(x.getDate() + 1)
  return x.toISOString()
}
const dayKey = (iso) => new Date(iso).toDateString()
const dayLabel = (iso) => {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return formatDate(iso, { weekday: 'short' })
}
const clock = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

const text = (v) => (v === null || v === undefined || v === '' ? '—'
  : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(', ') || '—'
    : String(v))

// ---------- what the row says ----------
const Headline = ({ e, kindLabel }) => {
  const label = <strong>{e.target_label}</strong>
  if (e.action === 'updated') {
    if (e.target_type === 'task_time') return <>Changed <strong>task time limits</strong></>
    const [pre, post] = RULE_HEAD[e.target_type] || ['Changed', '']
    return <>{pre} {label}{post && ` ${post}`}</>
  }
  const verb = (ACTIONS.find(([v]) => v === e.action) || [, e.action])[1]
  const kind = e.target_type === 'category' ? 'category' : kindLabel(e.target_type)
  return <>{verb} {kind} {label}</>
}

const Chip = ({ kind, children, title }) => (
  <span className={`hx-chip ${kind}`} title={title || (kind === 'add' ? 'Added' : kind === 'del' ? 'Removed' : undefined)}>
    {kind === 'add' && <b aria-hidden="true">+</b>}
    {kind === 'del' && <b aria-hidden="true">−</b>}
    {children}
  </span>
)

const FromTo = ({ label, from, to }) => (
  <span className="hx-fromto">
    {label && <span className="hx-field">{label}</span>}
    <s title={text(from)}>{text(from)}</s>
    <span className="hx-arrow" aria-label="changed to">→</span>
    <span className="hx-new" title={text(to)}>{text(to)}</span>
  </span>
)

/** Exactly what changed, inline - nothing to expand. */
const Changes = ({ e }) => {
  const { before, after } = e
  // a set of names (parameter applicability, required skills)
  if (Array.isArray(before) || Array.isArray(after)) {
    const b = new Set(before || []), a = new Set(after || [])
    const added = [...a].filter((n) => !b.has(n)), removed = [...b].filter((n) => !a.has(n))
    return (
      <div className="hx-changes">
        {added.map((n) => <Chip key={`a${n}`} kind="add">{n}</Chip>)}
        {removed.map((n) => <Chip key={`r${n}`} kind="del">{n}</Chip>)}
      </div>
    )
  }
  // links: { childName: meta }
  if (e.action === 'updated' && LINK_TYPES.has(e.target_type)) {
    const b = before || {}, a = after || {}
    const names = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()
    return (
      <div className="hx-changes">
        {names.filter((n) => !(n in b)).map((n) => <Chip key={`a${n}`} kind="add">{n}</Chip>)}
        {names.filter((n) => !(n in a)).map((n) => <Chip key={`r${n}`} kind="del">{n}</Chip>)}
        {names.filter((n) => n in a && n in b && JSON.stringify(a[n]) !== JSON.stringify(b[n])).map((n) => (
          <Chip key={`c${n}`} kind="chg" title={`${text(b[n])} → ${text(a[n])}`}>{n} details</Chip>
        ))}
      </div>
    )
  }
  if (e.target_type === 'task_time') {
    return (
      <div className="hx-changes">
        <FromTo from={`${before.min}–${before.max} min`} to={`${after.min}–${after.max} min`} />
      </div>
    )
  }
  if (e.action === 'edited') {
    return (
      <div className="hx-changes">
        {Object.keys(after || {}).filter((k) => k !== 'is_active').map((k) => (
          <FromTo key={k} label={FIELD[k] || k} from={before?.[k]} to={after[k]} />
        ))}
      </div>
    )
  }
  if (e.action === 'added' && after?.description) {
    return <div className="hx-note" title={after.description}>{after.description}</div>
  }
  if ((e.action === 'removed' || e.action === 'restored') && after?.name && before?.name) {
    return <div className="hx-changes"><FromTo label="Name" from={before.name} to={after.name} /></div>
  }
  return null
}

const HistoryPanel = ({ tx }) => {
  const [filters, setFilters] = useState({ action: '', target_type: '', changed_by: '', from: '', to: '' })
  const [rows, setRows] = useState(null)
  const [total, setTotal] = useState(0)
  const [people, setPeople] = useState([])
  const [error, setError] = useState(null)
  const [skip, setSkip] = useState(0)
  const seq = useRef(0)

  const params = useCallback(() => ({
    skip, limit: PAGE,
    action: filters.action || undefined,
    target_type: filters.target_type || undefined,
    changed_by: filters.changed_by || undefined,
    since: dayStart(filters.from),
    until: dayAfter(filters.to),
  }), [filters, skip])

  const load = useCallback(() => {
    const mine = ++seq.current
    setRows(null); setError(null)
    taxonomyApi.history(params())
      .then((res) => { if (mine === seq.current) { setRows(res.items); setTotal(res.total) } })
      .catch((err) => { if (mine === seq.current) setError(parseApiError(err)) })
  }, [params])

  useEffect(() => { load() }, [load])
  useEffect(() => { taxonomyApi.historyPeople().then(setPeople).catch(() => {}) }, [])

  // a new filter starts again from the newest changes
  const set = (k) => (e) => { setSkip(0); setFilters((f) => ({ ...f, [k]: e.target.value })) }
  const setTo = (k) => (v) => { setSkip(0); setFilters((f) => ({ ...f, [k]: v })) }
  const filtered = Object.values(filters).some(Boolean)
  const kindTypes = (tx?.kindList || []).map((k) => [k.kind, k.label])
  // "Room / sub-environment" -> "room"
  const kindLabel = (kind) => ((tx?.kindList || []).find((k) => k.kind === kind)?.label || kind.replace(/_/g, ' '))
    .split(' / ')[0].toLowerCase()

  // group the page by day (rows are newest first)
  const days = []
  for (const e of rows || []) {
    const key = dayKey(e.changed_at)
    if (!days.length || days[days.length - 1].key !== key) days.push({ key, label: dayLabel(e.changed_at), items: [] })
    days[days.length - 1].items.push(e)
  }

  return (
    <Card className="tx-hist-card">
      <CardHeader title="Change history"
        subtitle="Every change to the taxonomy — who made it, when, and exactly what changed. Read-only." />
      <CardBody>
        <div className="tx-hist-filters">
          <Dropdown ariaLabel="Change type" value={filters.action} onChange={setTo('action')}
            options={[{ value: '', label: 'All changes' }, ...ACTIONS.map(([value, label]) => ({ value, label }))]} />
          <Dropdown ariaLabel="What changed" value={filters.target_type} onChange={setTo('target_type')}
            options={[
              { value: '', label: 'Everything' },
              { header: 'Values' }, ...kindTypes.map(([value, label]) => ({ value, label })),
              { header: 'Rules & settings' }, ...RULE_TYPES.map(([value, label]) => ({ value, label })),
            ]} />
          <Dropdown ariaLabel="Changed by" value={filters.changed_by} onChange={setTo('changed_by')}
            options={[{ value: '', label: 'Anyone' }, ...people.map((p) => ({ value: String(p.user_id), label: p.name }))]} />
          <input type="date" className="input" aria-label="From date" value={filters.from}
            max={filters.to || undefined} onChange={set('from')} />
          <input type="date" className="input" aria-label="To date" value={filters.to}
            min={filters.from || undefined} onChange={set('to')} />
          {filtered && (
            <Button size="sm" variant="ghost"
              onClick={() => { setSkip(0); setFilters({ action: '', target_type: '', changed_by: '', from: '', to: '' }) }}>
              Clear
            </Button>
          )}
        </div>

        {error && <ErrorState error={error} onRetry={load} />}

        {!rows && !error && (
          <div className="tx-stack" style={{ gap: 'var(--space-2)' }}>
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={64} radius={12} />)}
          </div>
        )}

        {rows && !rows.length && (
          <EmptyState icon="🕘" title={filtered ? 'No changes match these filters' : 'No changes yet'}
            description={filtered ? 'Try a wider date range or clear the filters.'
              : 'Adding, editing or removing anything in the taxonomy will show up here.'} />
        )}

        {days.map((day) => (
          <section key={day.key} className="hx-day" aria-label={day.label}>
            <h4 className="hx-day-label">{day.label}</h4>
            <ol className="hx-list">
              {day.items.map((e) => (
                <li key={e.audit_id} className="hx-item">
                  <span className={`hx-icon ${TONE[e.action] || 'rule'}`}
                    title={(ACTIONS.find(([v]) => v === e.action) || [, e.action])[1]}>
                    {ICON[e.action] || ICON.updated}
                  </span>
                  <div className="hx-card">
                    <div className="hx-top">
                      <p className="hx-head"><Headline e={e} kindLabel={kindLabel} /></p>
                      <time className="hx-time" dateTime={e.changed_at} title={formatDateTime(e.changed_at)}>
                        {clock(e.changed_at)}
                      </time>
                    </div>
                    <Changes e={e} />
                    <div className="hx-by">
                      <Avatar name={e.changed_by_name || 'System'} className="hx-avatar" />
                      <span>{e.changed_by_name || 'System'}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))}

        {rows && total > PAGE && (
          <div className="tx-hist-more">
            <Pagination skip={skip} limit={PAGE} count={rows.length} total={total}
              onPrev={() => setSkip((s) => Math.max(0, s - PAGE))}
              onNext={() => setSkip((s) => s + PAGE)}
              onPage={(i) => setSkip(i * PAGE)} />
          </div>
        )}
      </CardBody>
    </Card>
  )
}

export default HistoryPanel
