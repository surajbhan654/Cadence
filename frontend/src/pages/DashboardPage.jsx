import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader, CardBody } from '../components/common/Card'
import Badge from '../components/common/Badge'
import EmptyState from '../components/common/EmptyState'
import { SkeletonText } from '../components/common/Skeleton'
import Spinner from '../components/common/Spinner'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import TaskQuickView from '../components/tasks/TaskQuickView'
import QaDashboard from '../components/dashboard/QaDashboard'
import { useAuth } from '../hooks/useAuth'
import { useApi, LIVE_POLL_MS } from '../hooks/useApi'
import { useTaxonomy } from '../hooks/useTaxonomy'
import { assignmentApi } from '../api/assignments'
import { recordingApi } from '../api/recordings'
import { dashboardApi } from '../api/dashboard'
import { statusVariant, formatRecentTime } from '../utils/format'
import { PERMS } from '../utils/permissions'
import '../styles/dashboard.css'

// Each recent list shows the latest 3; "View more" opens the full list.
const RECENT_LIMIT = 3
const OPEN = ['assigned', 'in_progress']
// A task lives in exactly one list, by whose turn it is:
//   Recent Assignments - the recorder's turn: assigned, in progress, or
//                        sent back for rework (shown with a Rework badge)
//   Recent Submissions - QA's turn or done: awaiting QA, approved, rejected
const SUBMITTED = ['pending_review', 'approved', 'rejected']
// An open assignment whose latest QA review asked for rework.
const isRework = (a) => a.status === 'in_progress' && !!a.latest_feedback?.is_rework_required

// Plain-language labels for assignment / recording statuses. The dashboard
// uses the client's wording: Completed (the recorder finished and sent it to
// QA), Approved and Rejected (QA's decision) - an assignment QA approved is
// stored as "completed", hence the swap.
const STATUS_LABEL = {
  assigned: 'Assigned',
  in_progress: 'In progress',
  submitted: 'Completed',
  qa_review_pending: 'Completed',
  pending_review: 'Completed',
  rework_needed: 'Rework',
  approved: 'Approved',
  completed: 'Approved',
  rejected: 'Rejected',
}
// The badge colour follows the label, not the stored status name.
const LABEL_VARIANT = { Completed: 'info', Approved: 'success', Rejected: 'danger' }
const SOURCE_LABEL = { manual: 'Manual', sheet: 'Sheet import', ai: 'AI generated' }

// Hint is always plain small text under the number - every card lines up
// the same way regardless of hint length.
// `value` null = not loaded yet: a spinner, never a misleading 0.
const StatCard = ({ label, value, hint }) => (
  <Card>
    <div className="stat-card" aria-busy={value == null || undefined}>
      <div className="label">{label}</div>
      <div className="value">{value == null ? <Spinner label={`Loading ${label}`} /> : value}</div>
      <div className="delta">{value == null ? ' ' : hint}</div>
    </div>
  </Card>
)

/** One series -> one hue; the name and number are always written out, so
 *  nothing relies on the bar colour alone. */
const Breakdown = ({ title, rows }) => {
  // each bar is its share of the group total, so only a value that is the
  // whole group (e.g. every task made by hand) fills the bar
  const total = Math.max(1, rows.reduce((n, r) => n + r.count, 0))
  return (
    <div>
      <div className="dash-bd-title">{title}</div>
      {rows.length === 0 ? <span className="subtle text-sm">No tasks yet</span> : (
        <ul className="dash-bars">
          {rows.map((r) => (
            <li key={r.key} className={`dash-bar${r.count ? '' : ' zero'}`}>
              <span className="dash-bar-label">{r.label}</span>
              <span className="dash-bar-value">{r.count}</span>
              <span className="dash-bar-track" aria-hidden="true">
                <span className="dash-bar-fill" style={{ width: `${(r.count / total) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** "Human · Residential › Kitchen" for an assignment / recording row. */
const setupLine = (tx, row) => {
  if (!tx || !row.task_agent_type_id) return null
  const parts = [tx.item(row.task_agent_type_id)?.name]
  const where = [tx.item(row.task_domain_id)?.name, tx.item(row.task_room_id)?.name].filter(Boolean).join(' › ')
  if (where) parts.push(where)
  return parts.filter(Boolean).join(' · ')
}

const ActivityItem = ({ row, tx, showWho, when, extra, onOpen }) => {
  const setup = setupLine(tx, row)
  return (
    <li className="dash-item">
      <div className="dash-item-main">
        <div className="dash-item-top">
          <button type="button" className="link-btn mono" style={{ fontWeight: 600 }} onClick={() => onOpen(row.task_id)}>
            {row.task_key || `#${row.task_id}`}
          </button>
          {showWho && row.recorder_name && <span className="dash-item-who">{row.recorder_name}</span>}
        </div>
        <span className="dash-item-title">{row.task_title}</span>
        <span className="dash-item-meta">
          {[setup, extra, formatRecentTime(when)].filter(Boolean).join(' · ')}
        </span>
      </div>
      <Badge variant={LABEL_VARIANT[STATUS_LABEL[row.displayStatus || row.status]] || statusVariant(row.displayStatus || row.status)}>
        {STATUS_LABEL[row.displayStatus || row.status] || row.status}
      </Badge>
    </li>
  )
}

/** Card footer button that opens the full list on its own page. */
const MoreLink = ({ to }) => (
  <div className="dash-more">
    <Link to={to} className="btn btn-secondary btn-sm dash-more-btn">
      View more
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    </Link>
  </div>
)

const DashboardPage = () => {
  const { user, hasPermission } = useAuth()
  const { tx } = useTaxonomy()
  const [viewingTaskId, setViewingTaskId] = useState(null)

  // Admin/super_admin get org-wide KPIs and activity across every user
  // (assignments.list is admin/super_admin only by default); recorder/QA
  // keep a personal view scoped to their own work.
  const isOrgWide = hasPermission(PERMS.ASSIGN_LIST)
  // QA reviewers (not admins, not in recorder view) get a review-focused
  // dashboard instead of the recorder one.
  const isQaView = !isOrgWide && hasPermission(PERMS.REC_REVIEW)

  // pollMs everywhere: every number here changes from OTHER users' actions.
  // cacheKey: returning to the dashboard shows the last numbers instantly
  // and refreshes in the background (see hooks/useApi) - no zero flash,
  // no duplicate requests.
  const cacheOpts = (key) => ({ pollMs: LIVE_POLL_MS, cacheKey: `dashboard.${key}` })
  const summary = useApi(() => dashboardApi.summary(), [], { enabled: isOrgWide, ...cacheOpts('summary') })
  // Over-fetch and keep only open statuses (the list endpoint takes one
  // status at a time) - submitted work belongs in "Recent Submissions".
  const orgAssignments = useApi(() => assignmentApi.list({ limit: 50 }), [], { enabled: isOrgWide, ...cacheOpts('orgAssignments') })
  // A few extra so the list still fills after dropping rework items (those
  // belong under Recent Assignments).
  const orgRecordings = useApi(
    () => recordingApi.list({ limit: RECENT_LIMIT + 7, exclude_status: 'in_progress' }),
    [], { enabled: isOrgWide, ...cacheOpts('orgRecordings') },
  )
  const mine = useApi(() => assignmentApi.mine({ limit: 50 }), [], { enabled: !isOrgWide && !isQaView, ...cacheOpts('mine') })
  const myRec = useApi(() => recordingApi.mine({ limit: 50 }), [], { enabled: !isOrgWide && !isQaView, ...cacheOpts('myRec') })

  const myAssignments = mine.data ?? []
  const myRecordings = myRec.data ?? []
  const s = summary.data

  // null until the first real result -> the cards show a spinner.
  // sent: finished and sent to QA ("Completed") · approved / rejected: QA's decision
  const counts = isOrgWide
    ? { open: s?.open_assignments ?? null, sent: s?.awaiting_qa ?? null, approved: s?.completed ?? null, rejected: s?.rejected ?? null }
    : !mine.data || !myRec.data ? { open: null, sent: null, approved: null, rejected: null } : {
        open: myAssignments.filter((a) => OPEN.includes(a.status)).length,
        sent: myAssignments.filter((a) => ['submitted', 'qa_review_pending'].includes(a.status)).length,
        approved: myAssignments.filter((a) => a.status === 'completed').length,
        rejected: myAssignments.filter((a) => a.status === 'rejected').length,
      }

  const recentAssignments = (isOrgWide ? (orgAssignments.data ?? []) : myAssignments)
    .filter((a) => OPEN.includes(a.status))
    .slice(0, RECENT_LIMIT)
    .map((a) => (isRework(a) ? { ...a, displayStatus: 'rework_needed' } : a))
  // An in-progress recording stays under "Recent Assignments" until it's
  // actually submitted, so a task never shows in both lists.
  const recentSubmissions = (isOrgWide ? (orgRecordings.data ?? []) : myRecordings)
    .filter((r) => SUBMITTED.includes(r.status))
    .slice(0, RECENT_LIMIT)

  // Where "View more" goes: admins see everything on the Tasks page (live
  // status per task); recorders/QA go to their own queue / submissions.
  const moreAssignmentsTo = isOrgWide ? '/tasks' : '/my-assignments'
  const moreSubmissionsTo = isOrgWide ? '/tasks' : '/my-assignments?tab=submitted'
  const canOpenMore = hasPermission(isOrgWide ? PERMS.TASKS_LIST : PERMS.MY_ASSIGNMENTS_VIEW)

  const assignmentsLoading = isOrgWide ? orgAssignments.loading : mine.loading
  const submissionsLoading = isOrgWide ? orgRecordings.loading : myRec.loading

  const named = (rows) => (rows || []).map((r) => ({ ...r, label: tx?.item(r.item_id)?.name || r.key }))

  if (isQaView) {
    return (
      <>
        <PageHeader
          title={`Welcome, ${user?.name?.split(' ')[0] || 'there'} 👋`}
          description="Here's your review queue and how your reviews are going."
        />
        <QaDashboard onOpenTask={setViewingTaskId} />
        <TaskQuickView taskId={viewingTaskId} onClose={() => setViewingTaskId(null)} />
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.name?.split(' ')[0] || 'there'} 👋`}
        description={isOrgWide ? "Here's a quick view of everyone's work today." : "Here's a quick view of your work today."}
      />

      <div className="dash-stack">
        <div className={`dash-stats grid ${isOrgWide ? 'cols-5' : 'cols-4'}`}>
          {isOrgWide && (
            <StatCard label="Total Tasks" value={s?.total_tasks ?? null}
              hint={s?.total_copies ? `+ ${s.total_copies} replicated copies` : 'In the catalogue'} />
          )}
          <StatCard label="Open Assignments" value={counts.open}
            hint={counts.open ? (isOrgWide ? 'Assigned or in progress' : 'In your queue') : 'All clear'} />
          <StatCard label="Completed" value={counts.sent} hint={counts.sent ? 'Sent to QA for review' : 'Nothing waiting for QA'} />
          <StatCard label="Approved" value={counts.approved} hint="Approved by QA" />
          <StatCard label="Rejected" value={counts.rejected} hint={counts.rejected ? 'Rejected by QA' : 'None rejected'} />
        </div>

        {isOrgWide && (
          <Card>
            <CardHeader
              title="Task catalogue"
              subtitle="Live tasks by domain, agent and how they were created"
              actions={<Link to="/tasks" className="btn btn-link">Browse tasks →</Link>}
            />
            <CardBody>
              {summary.loading && !s ? <SkeletonText lines={4} /> : (
                <>
                  <div className="dash-breakdowns">
                    <Breakdown title="By domain" rows={named(s?.by_domain)} />
                    <Breakdown title="By agent" rows={named(s?.by_agent)} />
                    <Breakdown title="By source" rows={(s?.by_source || []).map((r) => ({ ...r, label: SOURCE_LABEL[r.key] || r.key }))} />
                  </div>
                </>
              )}
            </CardBody>
          </Card>
        )}

        <div className="grid cols-2">
          <Card className="dash-activity">
            <CardHeader
              title="Recent Assignments"
              subtitle={isOrgWide ? 'Assigned, in progress or sent back for rework' : 'Your open work, including rework'}
            />
            <CardBody flush>
              {assignmentsLoading && recentAssignments.length === 0 ? (
                <div style={{ padding: 20 }}><SkeletonText lines={4} /></div>
              ) : recentAssignments.length === 0 ? (
                <EmptyState icon="🎉"
                  title={isOrgWide ? 'Nothing open right now' : "You're all caught up"}
                  description={isOrgWide ? 'Assignments show up here once tasks are handed out.' : 'No pending assignments in your queue.'} />
              ) : (
                <ul className="dash-list">
                  {recentAssignments.map((a) => (
                    <ActivityItem key={a.recorder_assignment_id} row={a} tx={tx} showWho={isOrgWide}
                      when={a.created_at} onOpen={setViewingTaskId} />
                  ))}
                </ul>
              )}
              {canOpenMore && recentAssignments.length > 0 && <MoreLink to={moreAssignmentsTo} />}
            </CardBody>
          </Card>

          <Card className="dash-activity">
            <CardHeader
              title="Recent Submissions"
              subtitle={isOrgWide ? 'Completed, approved or rejected, across all users' : 'Completed, approved or rejected'}
            />
            <CardBody flush>
              {submissionsLoading && recentSubmissions.length === 0 ? (
                <div style={{ padding: 20 }}><SkeletonText lines={4} /></div>
              ) : recentSubmissions.length === 0 ? (
                <EmptyState icon="🎙️" title="No submissions yet"
                  description={isOrgWide ? 'Recordings sent for review show up here.' : 'Recordings you send for review show up here.'} />
              ) : (
                <ul className="dash-list">
                  {recentSubmissions.map((r) => (
                    <ActivityItem key={r.recording_log_id} row={r} tx={tx} showWho={isOrgWide}
                      when={r.ended_at || r.recorded_at || r.created_at}
                      extra={r.actual_time_minutes != null ? `${r.actual_time_minutes} min` : null}
                      onOpen={setViewingTaskId} />
                  ))}
                </ul>
              )}
              {canOpenMore && recentSubmissions.length > 0 && <MoreLink to={moreSubmissionsTo} />}
            </CardBody>
          </Card>
        </div>

      </div>

      <TaskQuickView taskId={viewingTaskId} onClose={() => setViewingTaskId(null)} />
    </>
  )
}

export default DashboardPage
