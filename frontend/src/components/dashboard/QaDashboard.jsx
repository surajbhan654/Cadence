import React from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader, CardBody } from '../common/Card'
import Badge from '../common/Badge'
import EmptyState from '../common/EmptyState'
import { SkeletonText } from '../common/Skeleton'
import Spinner from '../common/Spinner'
import { useApi, LIVE_POLL_MS } from '../../hooks/useApi'
import { dashboardApi } from '../../api/dashboard'
import { recordingApi } from '../../api/recordings'
import { statusVariant, formatRecentTime } from '../../utils/format'
import { useAuth } from '../../hooks/useAuth'

const RECENT_LIMIT = 3
const VERDICT = { approved: 'Approved', rework_needed: 'Rework', rejected: 'Rejected', pending_review: 'Awaiting review' }

/** 95 -> "1h 35m", 3000 -> "2d 2h". */
export const formatMinutes = (m) => {
  if (m == null) return null
  if (m < 1) return '< 1m'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return `${d}d${h ? ` ${h}h` : ''}`
}

// `value` null = still loading -> spinner, never a misleading 0.
const StatCard = ({ label, value, hint, tone }) => (
  <Card>
    <div className={`stat-card${tone ? ` tone-${tone}` : ''}`} aria-busy={value == null || undefined}>
      <div className="label">{label}</div>
      <div className="value">{value == null ? <Spinner label={`Loading ${label}`} /> : value}</div>
      <div className="delta">{value == null ? ' ' : hint}</div>
    </div>
  </Card>
)

const MoreLink = ({ to }) => (
  <div className="dash-more">
    <Link to={to} className="btn btn-secondary btn-sm dash-more-btn">
      View more
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    </Link>
  </div>
)

const ReviewItem = ({ row, when, onOpen, action }) => (
  <li className="dash-item">
    <div className="dash-item-main">
      <div className="dash-item-top">
        <button type="button" className="link-btn mono" style={{ fontWeight: 600 }} onClick={() => onOpen(row.task_id)}>
          {row.task_key || `#${row.task_id}`}
        </button>
        {row.recorder_name && <span className="dash-item-who">{row.recorder_name}</span>}
      </div>
      <span className="dash-item-title">{row.task_title}</span>
      <span className="dash-item-meta">
        {[row.actual_time_minutes != null ? `${row.actual_time_minutes} min recording` : null, when].filter(Boolean).join(' · ')}
      </span>
    </div>
    {action || <Badge variant={statusVariant(row.status)}>{VERDICT[row.status] || row.status}</Badge>}
  </li>
)

/** Review outcomes over the last 30 days as labelled bars. */
const Outcomes = ({ s }) => {
  // QA now only approves or rejects; rework shows only while older
  // decisions still fall inside the 30 days.
  const rows = [
    { key: 'approved', label: 'Approved', count: s.approved_30d },
    { key: 'rework', label: 'Sent back for rework', count: s.rework_30d },
    { key: 'rejected', label: 'Rejected', count: s.rejected_30d },
  ].filter((r) => r.key !== 'rework' || r.count > 0)
  const total = rows.reduce((n, r) => n + r.count, 0)
  if (!total) return <span className="subtle text-sm">No decisions in the last 30 days yet.</span>
  return (
    <ul className="dash-bars qa-outcomes">
      {rows.map((r) => (
        <li key={r.key} className={`dash-bar qa-${r.key}${r.count ? '' : ' zero'}`}>
          <span className="dash-bar-label">{r.label}</span>
          <span className="dash-bar-value">{r.count} <span className="subtle">· {Math.round((r.count * 100) / total)}%</span></span>
          <span className="dash-bar-track" aria-hidden="true">
            <span className="dash-bar-fill" style={{ width: `${(r.count / total) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * QA reviewer's dashboard: their review queue (recordings routed to them)
 * and how their reviews have gone. Numbers come from /dashboard/qa-summary;
 * the two lists from the same recordings endpoint the QA Feedback page uses.
 */
const QaDashboard = ({ onOpenTask }) => {
  const opts = (key) => ({ pollMs: LIVE_POLL_MS, cacheKey: `dashboard.qa.${key}` })
  const summary = useApi(() => dashboardApi.qaSummary(), [], opts('summary'))
  // In the QA view (e.g. an admin reviewing) only what was sent to them.
  const { viewAs } = useAuth()
  const mine = viewAs === 'qa' ? { reviewer: 'me' } : {}
  const waiting = useApi(() => recordingApi.list({ status: 'pending_review', limit: RECENT_LIMIT, ...mine }), [], opts('waiting'))
  const reviewed = useApi(() => recordingApi.list({ exclude_status: 'pending_review', limit: RECENT_LIMIT + 5, ...mine }), [], opts('reviewed'))
  const s = summary.data
  const recent = (reviewed.data ?? []).filter((r) => r.status !== 'in_progress').slice(0, RECENT_LIMIT)

  return (
    <div className="dash-stack">
      <div className="dash-stats grid cols-4">
        <StatCard label="Open Assignments" value={s ? s.awaiting_review : null} tone={s?.awaiting_review ? 'attention' : null}
          hint={s?.awaiting_review ? `Oldest waiting ${formatMinutes(s.oldest_waiting_minutes)}` : 'Queue is clear'} />
        <StatCard label="Reviewed today" value={s ? s.reviewed_today : null} hint={s ? `${s.reviewed_7d} in the last 7 days` : ''} />
        <StatCard label="Approval rate" value={s ? (s.approval_rate_30d == null ? '—' : `${s.approval_rate_30d}%`) : null}
          hint={s?.approval_rate_30d == null ? 'No decisions yet' : 'Approved, last 30 days'} />
        <StatCard label="Review turnaround" value={s ? (formatMinutes(s.avg_turnaround_minutes_30d) ?? '—') : null}
          hint="Submission to review, average" />
      </div>

      <Card>
        <CardHeader title="Review outcomes" subtitle="Your decisions over the last 30 days"
          actions={<Link to="/qa-feedback?tab=history" className="btn btn-link">Review history →</Link>} />
        <CardBody>{!s ? <SkeletonText lines={3} /> : <Outcomes s={s} />}</CardBody>
      </Card>

      <div className="grid cols-2">
        <Card className="dash-activity">
          <CardHeader title="Open Assignments" subtitle="Recordings sent to you for review" />
          <CardBody flush>
            {waiting.loading && !waiting.data ? <div style={{ padding: 20 }}><SkeletonText lines={4} /></div>
              : !(waiting.data ?? []).length ? (
                <EmptyState icon="✅" title="Queue is clear" description="New recordings sent to you for review show up here." />
              ) : (
                <ul className="dash-list">
                  {waiting.data.map((r) => (
                    <ReviewItem key={r.recording_log_id} row={r} onOpen={onOpenTask}
                      when={`waiting ${formatRecentTime(r.ended_at || r.recorded_at || r.created_at)}`}
                      action={<Link to="/qa-feedback" className="btn btn-primary btn-sm">Review</Link>} />
                  ))}
                </ul>
              )}
            {(waiting.data ?? []).length > 0 && <MoreLink to="/qa-feedback" />}
          </CardBody>
        </Card>

        <Card className="dash-activity">
          <CardHeader title="Recently reviewed" subtitle="Your latest decisions" />
          <CardBody flush>
            {reviewed.loading && !reviewed.data ? <div style={{ padding: 20 }}><SkeletonText lines={4} /></div>
              : !recent.length ? (
                <EmptyState icon="📝" title="No reviews yet" description="Recordings you review show up here." />
              ) : (
                <ul className="dash-list">
                  {recent.map((r) => (
                    <ReviewItem key={r.recording_log_id} row={r} onOpen={onOpenTask}
                      when={formatRecentTime(r.updated_at || r.ended_at)} />
                  ))}
                </ul>
              )}
            {recent.length > 0 && <MoreLink to="/qa-feedback?tab=history" />}
          </CardBody>
        </Card>
      </div>
    </div>
  )
}

export default QaDashboard
