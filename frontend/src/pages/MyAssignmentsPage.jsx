import React, { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Select from '../components/common/Select'
import Input from '../components/common/Input'
import SearchInput from '../components/common/SearchInput'
import HeaderFilter from '../components/common/HeaderFilter'
import Modal from '../components/common/Modal'
import Textarea from '../components/common/Textarea'
import PageHeader from '../components/layout/PageHeader'
import Table from '../components/common/Table'
import RecordingCommentsSection from '../components/tasks/RecordingCommentsSection'
import VideoLink, { isVideoUrl } from '../components/common/VideoLink'
import VideoLinkField from '../components/common/VideoLinkField'
import TaskQuickView from '../components/tasks/TaskQuickView'
import UserQuickView from '../components/users/UserQuickView'
import TaskFormModal from '../components/tasks/TaskFormModal'
import MyCreatedTasks, { CREATED_STATUS_OPTIONS } from '../components/tasks/MyCreatedTasks'
import { taskApi } from '../api/tasks'
import { taskCategoryApi } from '../api/taskCategories'
import { PERMS } from '../utils/permissions'
import { useApi, LIVE_POLL_MS } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { useAuth } from '../hooks/useAuth'
import { useClientSort } from '../hooks/useClientSort'
import { assignmentApi } from '../api/assignments'
import { recordingApi } from '../api/recordings'
import { userApi } from '../api/users'
import { formatDateTime, statusVariant, titleCase } from '../utils/format'
import { apiErrorToast } from '../utils/errorMessages'
import log from '../utils/logger'

// Nicer than titleCase(raw status) for the workflow states this page
// drives directly - the rest fall back to titleCase.
const STATUS_LABELS = {
  qa_review_pending: 'Pending Review',
}
const statusLabel = (status) => STATUS_LABELS[status] || titleCase(status)

const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// Assigned for a later day: shown now, but Start unlocks only on that day -
// the server refuses an early start too (api/recording_logs.py).
const isScheduled = (a) => a.status === 'assigned' && !!a.assigned_date && a.assigned_date.slice(0, 10) > localToday()
// "5 Nov" - built from the date parts so it never shifts a day across timezones
const dayLabel = (iso) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

const MY_ASSIGNED_STATUSES = ['assigned', 'in_progress']
// Same limit as MAX_IN_PROGRESS in backend/app/api/recording_logs.py.
const MAX_IN_PROGRESS = 3
const SUBMITTED_STATUSES = ['submitted', 'qa_review_pending', 'completed', 'rejected', 'skipped', 'reassigned']

const STATUS_OPTIONS_BY_TAB = {
  assigned: [
    { value: '', label: 'All statuses' },
    { value: 'assigned', label: 'Assigned' },
    { value: 'in_progress', label: 'In Progress' },
  ],
  submitted: [
    { value: '', label: 'All statuses' },
    { value: 'qa_review_pending', label: 'Pending Review' },
    { value: 'completed', label: 'Completed' },
    { value: 'rejected', label: 'Rejected' },
  ],
  created: CREATED_STATUS_OPTIONS,
}

// sortable columns (sorted in the browser - the whole list is loaded)
const SORTS = {
  task_key: { type: 'text', get: (a) => a.task_key },
  task_title: { type: 'text', get: (a) => a.task_title },
  assigned_date: { type: 'date', get: (a) => a.assigned_date || a.created_at },
  started_at: { type: 'date', get: (a) => a.started_at },
  end_date: { type: 'date', get: (a) => a.latest_feedback?.created_at },
}

const TASK_TITLE_COLUMNS = [
  {
    // Clicking anywhere on the row opens the task's details (same popup as
    // the admin's); the "QA Status" button (submitted tab) opens the
    // review info instead.
    key: 'task_key', header: 'Task',
    render: (a) => <span className="mono">{a.task_key || `#${a.task_id}`}</span>,
  },
  {
    // fixed width: a long description is cut short instead of pushing Status away
    key: 'task_title', header: 'Title', width: 290,
    render: (a) => (
      <div className="col" style={{ gap: 2, maxWidth: 270, minWidth: 0 }}>
        <span className="truncate" style={{ fontWeight: 600 }}>{a.task_title || 'Untitled task'}</span>
        {a.task_description && <span className="subtle text-xs truncate">{a.task_description}</span>}
      </div>
    ),
  },
  {
    key: 'status', header: 'Status', width: 150,
    render: (a) => isScheduled(a)
      ? (
        <div className="col" style={{ gap: 2, alignItems: 'flex-start' }}>
          <Badge variant="info">Scheduled</Badge>
          <span className="subtle text-xs">Starts {dayLabel(a.assigned_date)}</span>
        </div>
      )
      : <Badge variant={statusVariant(a.status)}>{statusLabel(a.status)}</Badge>,
  },
  {
    key: 'assigned_date', header: 'Assigned date', width: 150,
    render: (a) => formatDateTime(a.assigned_date || a.created_at),
  },
  {
    key: 'started_at', header: 'Start date', defaultHidden: true, width: 150,
    render: (a) => a.started_at ? formatDateTime(a.started_at) : <span className="subtle text-sm">—</span>,
  },
]

const MyAssignmentsPage = () => {
  // ?tab=submitted (e.g. the dashboard's "View more") opens that tab.
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState(() => (['submitted', 'created'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'assigned')) // 'assigned' | 'submitted' | 'created'
  const [statusFilter, setStatusFilter] = useState([]) // statuses picked in the Status header ([] = all)
  const [search, setSearch] = useState('')
  const [viewingAssignment, setViewingAssignment] = useState(null) // the assignment row shown in QaDetailsModal
  const [viewingTaskId, setViewingTaskId] = useState(null) // the task shown in TaskQuickView
  const [viewingUserId, setViewingUserId] = useState(null)
  // Blind review: a recorder never sees who reviews their work (admins do)
  const { canSeeIdentities, hasPermission } = useAuth()
  // Tasks you create yourself (manual form) live under "My created".
  const canCreate = hasPermission(PERMS.TASKS_CREATE)
  const [showCreate, setShowCreate] = useState(false)
  const created = useApi(() => taskApi.mine({ limit: 500 }), [], { enabled: canCreate })
  const cats = useApi(() => taskCategoryApi.list({ limit: 200 }), [], { enabled: canCreate, cacheKey: 'categories.all', staleMs: 60_000 })
  // Separate from viewingAssignment - stays set after the popup is closed,
  // so the row you were just looking at stays visibly marked until you
  // click a different one (not just while the popup happens to be open).
  const [highlightedTaskId, setHighlightedTaskId] = useState(null)
  const [startingId, setStartingId] = useState(null)
  const [submitting, setSubmitting] = useState(null) // the assignment row being submitted
  // pollMs: an admin assigning/reassigning work happens in a DIFFERENT
  // user's session - there's no push channel between browsers, so this
  // page polls to pick up new/changed assignments without a manual reload.
  const { data, loading, error, refetch } = useApi(() => assignmentApi.mine({ limit: 200 }), [], { pollMs: LIVE_POLL_MS })
  const toast = useToast()
  const rows = data ?? []

  // A task automatically moves from "My assigned" to "Submitted" the moment
  // its status leaves assigned/in_progress - there's no manual step, it's
  // just whichever bucket the current status falls into.
  const tabRows = useMemo(() => {
    const bucket = tab === 'assigned' ? MY_ASSIGNED_STATUSES : SUBMITTED_STATUSES
    return rows.filter((a) => bucket.includes(a.status))
  }, [rows, tab])

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return tabRows.filter((a) => {
      if (statusFilter.length && !statusFilter.includes(a.status)) return false
      if (q && !`${a.task_key} ${a.task_title}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [tabRows, statusFilter, search])
  const { sorted: sortedRows, sortProp, resetSort } = useClientSort(visibleRows, SORTS)

  const switchTab = (next) => { setTab(next); setStatusFilter([]); resetSort() }

  // At most MAX_IN_PROGRESS tasks in progress at once (rework counts) - the
  // server enforces it too (api/recording_logs.py).
  const inProgress = rows.filter((a) => a.status === 'in_progress').length
  const atLimit = inProgress >= MAX_IN_PROGRESS

  const start = async (a) => {
    log.form('My assignments: start', { id: a.recorder_assignment_id })
    if (isScheduled(a)) {
      toast.error(`This task is scheduled for ${dayLabel(a.assigned_date)}. You can start it on that day.`, 'Not available yet')
      return
    }
    if (atLimit) {
      toast.error(`You already have ${MAX_IN_PROGRESS} tasks in progress. Send one for review before starting another.`, 'Finish a task first')
      return
    }
    setHighlightedTaskId(a.task_id)
    setStartingId(a.recorder_assignment_id)
    try {
      // Creates the recording_logs row and stamps started_at server-side.
      await recordingApi.start({ assignment_id: a.recorder_assignment_id })
      toast.success(`Started ${a.task_key}.`)
      refetch()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not start')
    } finally { setStartingId(null) }
  }

  const onView = (a) => { setViewingAssignment(a); setHighlightedTaskId(a.task_id) }
  const onViewTask = (a) => { setViewingTaskId(a.task_id); setHighlightedTaskId(a.task_id) }

  // the status filter lives on the Status column header
  const statusHeaderFilter = (
    <HeaderFilter label="Status" value={statusFilter} onChange={setStatusFilter} options={STATUS_OPTIONS_BY_TAB[tab]} />
  )
  // an empty table has no header, so the way back is in the empty state
  const clearStatusAction = statusFilter.length > 0 && (
    <Button variant="secondary" size="sm" onClick={() => setStatusFilter([])}>Show all statuses</Button>
  )

  const assignedColumns = [
    ...TASK_TITLE_COLUMNS,
    {
      key: 'actions', header: '', align: 'right', grow: true, className: 'col-slim',
      render: (a) => (
        <div className="row-tight" style={{ justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
          {a.status === 'assigned' && (isScheduled(a)
            ? (
              // the wrapper carries the hint: a disabled button shows no tooltip
              <span title={`Available from ${dayLabel(a.assigned_date)}`}>
                <Button size="sm" disabled>Start</Button>
              </span>
            )
            : (
              // at the limit the button stays clickable but dimmed; start() shows the error toast
              <Button
                size="sm"
                onClick={() => start(a)}
                loading={startingId === a.recorder_assignment_id}
                style={atLimit ? { opacity: 0.75 } : undefined}
              >
                Start
              </Button>
            ))}
          {a.status === 'in_progress' && (
            <Button size="sm" onClick={() => { setHighlightedTaskId(a.task_id); setSubmitting(a) }}>
              Send for review
            </Button>
          )}
        </div>
      ),
    },
  ]

  const submittedColumns = [
    ...TASK_TITLE_COLUMNS,
    {
      // When QA actually reviewed it (the feedback entry's timestamp) -
      // not just when it was sent, but when it was acted on.
      key: 'end_date', header: 'End date', width: 150,
      render: (a) => a.latest_feedback?.created_at
        ? formatDateTime(a.latest_feedback.created_at)
        : <span className="subtle text-sm">Awaiting review</span>,
    },
    {
      key: 'actual_time', header: 'Actual Duration', defaultHidden: true, width: 130,
      render: (a) => a.actual_time_minutes != null ? `${a.actual_time_minutes} min` : <span className="subtle text-sm">—</span>,
    },
    {
      key: 'video', header: 'Video', width: 190,
      render: (a) => <VideoLink url={a.video_url} />,
    },
    {
      key: 'actions', header: '', align: 'right', grow: true, className: 'col-slim',
      render: (a) => (
        <div className="row-tight" style={{ justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="ghost" onClick={() => onView(a)}>QA Status</Button>
        </div>
      ),
    },
  ]

  const columns = (tab === 'assigned' ? assignedColumns : submittedColumns)
    .map((c) => ({
      ...c,
      render: (row) => c.render(row, { onView, onViewTask }),
      ...(c.key === 'status' ? { headerExtra: statusHeaderFilter } : {}),
      ...(SORTS[c.key] ? { sort: sortProp(c.key) } : {}),
    }))

  return (
    <>
      <PageHeader
        title="My assignments"
        description="Tasks currently assigned to your account."
        actions={canCreate ? <Button onClick={() => setShowCreate(true)}>+ New task</Button> : null}
      />

      <div className="tabbar" role="tablist" aria-label="My assignments sections" style={{ marginBottom: 16 }}>
        <button
          type="button" role="tab" aria-selected={tab === 'assigned'}
          className={`tabbar-btn${tab === 'assigned' ? ' active' : ''}`}
          onClick={() => switchTab('assigned')}
        >
          My Assigned
        </button>
        <button
          type="button" role="tab" aria-selected={tab === 'submitted'}
          className={`tabbar-btn${tab === 'submitted' ? ' active' : ''}`}
          onClick={() => switchTab('submitted')}
        >
          Submitted
        </button>
        {canCreate && (
          <button
            type="button" role="tab" aria-selected={tab === 'created'}
            className={`tabbar-btn${tab === 'created' ? ' active' : ''}`}
            onClick={() => switchTab('created')}
          >
            My Created
          </button>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body tight">
          <div className="filters-row">
            <SearchInput
              placeholder="Search by title or key"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: '1 1 200px', maxWidth: 420 }}
            />
          </div>
        </div>
      </div>

      {tab === 'created' ? (
        <MyCreatedTasks
          rows={created.data}
          loading={created.loading}
          error={created.error}
          onRetry={created.refetch}
          refetch={created.refetch}
          search={search}
          statusFilter={statusFilter}
          statusHeaderFilter={statusHeaderFilter}
          clearStatusAction={clearStatusAction}
          categories={cats.data ?? []}
          toast={toast}
          onAssigned={refetch}
        />
      ) : (
      <Table
        tableId={`my-assignments-${tab}`}
        columns={columns}
        rows={sortedRows}
        rowKey="recorder_assignment_id"
        loading={loading}
        error={error}
        onRetry={refetch}
        emptyTitle={tab === 'assigned' ? 'No assignments yet' : 'Nothing submitted yet'}
        emptyDescription={tab === 'assigned'
          ? 'When work is assigned to you, it will appear here.'
          : 'Tasks you send for review will appear here.'}
        emptyAction={clearStatusAction}
        emptyIcon="📌"
        onRowClick={onViewTask}
        rowClassName={(row) => row.task_id === highlightedTaskId ? 'row-active' : ''}
      />
      )}

      {showCreate && (
        <TaskFormModal
          categories={cats.data ?? []}
          onClose={() => setShowCreate(false)}
          onSaved={(t, { keepOpen } = {}) => {
            toast.success(`Task ${t.task_key} created.`)
            if (!keepOpen) setShowCreate(false)
            created.refetch()
            setTab('created'); setStatusFilter([])
          }}
        />
      )}

      {viewingAssignment && (
        <QaDetailsModal
          assignment={viewingAssignment}
          onClose={() => setViewingAssignment(null)}
          onViewQaUser={setViewingUserId}
          showReviewer={canSeeIdentities}
          onLinkSaved={refetch}
        />
      )}

      <TaskQuickView taskId={viewingTaskId} onClose={() => setViewingTaskId(null)} />
      <UserQuickView userId={viewingUserId} onClose={() => setViewingUserId(null)} />

      {submitting && (
        <SubmitModal
          assignment={submitting}
          onClose={() => setSubmitting(null)}
          onDone={() => { setSubmitting(null); refetch() }}
          toast={toast}
        />
      )}
    </>
  )
}

// Task key + QA-side details only (status, dates, reviewer, comment/
// feedback) - deliberately not the full task info (category/env/priority/
// description etc.), which lives in the Tasks catalogue, not here.
const QaDetailsModal = ({ assignment: a, onClose, onViewQaUser, showReviewer, onLinkSaved }) => (
  <Modal open onClose={onClose} title={a.task_key || `#${a.task_id}`} size="sm"
    footer={<Button onClick={onClose}>Close</Button>}
  >
    <div className="col" style={{ gap: 16 }}>
      <div className="grid cols-2" style={{ gap: 12 }}>
        <div>
          <div className="field-label">Status</div>
          <Badge variant={statusVariant(a.status)}>{statusLabel(a.status)}</Badge>
        </div>
        {showReviewer && <div>
          <div className="field-label">QA user</div>
          <div className="text-sm">
            {a.assigned_qa_name ? (
              <button type="button" className="link-btn" onClick={() => onViewQaUser(a.assigned_qa_id)}>
                {a.assigned_qa_name}
              </button>
            ) : <span className="subtle">—</span>}
          </div>
        </div>}
        <div>
          <div className="field-label">Assigned date</div>
          <div className="text-sm">{a.assigned_date ? formatDateTime(a.assigned_date) : <span className="subtle">—</span>}</div>
        </div>
        <div>
          <div className="field-label">Start date</div>
          <div className="text-sm">{a.started_at ? formatDateTime(a.started_at) : <span className="subtle">—</span>}</div>
        </div>
        <div>
          <div className="field-label">End date</div>
          <div className="text-sm">
            {a.latest_feedback?.created_at ? formatDateTime(a.latest_feedback.created_at) : <span className="subtle">—</span>}
          </div>
        </div>
        <div>
          <div className="field-label">Actual recorded time</div>
          <div className="text-sm">{a.actual_time_minutes != null ? `${a.actual_time_minutes} min` : <span className="subtle">—</span>}</div>
        </div>
      </div>
      {/* locked after submission; the recorder may only add a missing link */}
      <VideoLinkField
        recordingId={a.recording_log_id}
        url={a.video_url}
        status={a.recording_status}
        ownerCanAdd
        onSaved={onLinkSaved}
      />

      <div style={{ paddingTop: 8, borderTop: '1px solid var(--color-border)' }}>
        <RecordingCommentsSection recording={{
          comment: a.recorder_comment,
          ended_at: a.submitted_at,
          recorder_name: a.recorder_name,
          assigned_qa_name: a.assigned_qa_name,
          latest_feedback: a.latest_feedback,
          attempts: a.attempts,
        }} />
      </div>
    </div>
  </Modal>
)

const SubmitModal = ({ assignment, onClose, onDone, toast }) => {
  // Low-privilege picker - doesn't need users.list (recorders/QA don't
  // have it), just that the caller is logged in. See api/users.py.
  const { canSeeIdentities, hasPermission } = useAuth()
  // Tasks you create yourself (manual form) live under "My created".
  const canCreate = hasPermission(PERMS.TASKS_CREATE)
  const [showCreate, setShowCreate] = useState(false)
  const created = useApi(() => taskApi.mine({ limit: 500 }), [], { enabled: canCreate })
  const cats = useApi(() => taskCategoryApi.list({ limit: 200 }), [], { enabled: canCreate, cacheKey: 'categories.all', staleMs: 60_000 })
  // Blind review: only people who may see reviewers' names pick one (and it's
  // optional); everyone else's work goes to the least-busy QA reviewer.
  const qaUsers = useApi(() => (canSeeIdentities ? userApi.qaReviewers() : Promise.resolve([])), [canSeeIdentities])
  const [qaId, setQaId] = useState('')
  const [hh, setHh] = useState('')
  const [mm, setMm] = useState('')
  const [ss, setSs] = useState('')
  const [comment, setComment] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const totalMinutes = Math.round(
    ((Number(hh) || 0) * 3600 + (Number(mm) || 0) * 60 + (Number(ss) || 0)) / 60,
  )

  const submit = async (e) => {
    e.preventDefault()
    const errs = {}
    if (totalMinutes <= 0) errs.duration = 'Enter how long the recording actually is.'
    // optional - but if given it must be a real link
    if (videoUrl.trim() && !isVideoUrl(videoUrl)) errs.video_url = 'Enter a full link starting with https://'
    setErrors(errs)
    if (Object.keys(errs).length) return

    setBusy(true)
    try {
      await recordingApi.create({
        assignment_id: assignment.recorder_assignment_id,
        ...(qaId ? { assigned_qa_id: Number(qaId) } : {}),
        actual_time_minutes: totalMinutes,
        video_url: videoUrl.trim() || undefined,
        comment: comment.trim() || undefined,
      })
      toast.success(`${assignment.task_key} sent for review.`)
      onDone()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not submit')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Send ${assignment.task_key} for review`} size="sm"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Send for review</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <p className="text-sm muted" style={{ marginTop: 0 }}>
          This moves the task to Pending Review{canSeeIdentities ? '.' : ' - a QA reviewer picks it up automatically.'}
        </p>
        {canSeeIdentities && (
          <Select
            label="Reviewer" value={qaId}
            onChange={(e) => setQaId(e.target.value)}
            error={errors.qaId}
            placeholder={qaUsers.loading ? 'Loading QA users…' : 'Automatic (least busy reviewer)'}
            options={(qaUsers.data ?? []).map((u) => ({ value: u.user_id, label: u.name }))}
          />
        )}
        <div className="field">
          <label className="field-label">
            Actual recording length<span className="required" aria-hidden="true">*</span>
          </label>
          <div className="row-tight">
            <Input type="number" min="0" placeholder="HH" value={hh} onChange={(e) => setHh(e.target.value)} style={{ width: 70 }} />
            <span>:</span>
            <Input type="number" min="0" max="59" placeholder="MM" value={mm} onChange={(e) => setMm(e.target.value)} style={{ width: 70 }} />
            <span>:</span>
            <Input type="number" min="0" max="59" placeholder="SS" value={ss} onChange={(e) => setSs(e.target.value)} style={{ width: 70 }} />
          </div>
          {errors.duration
            ? <span className="field-error" role="alert">{errors.duration}</span>
            : <span className="field-hint">How long the actual video/recording is.</span>}
        </div>
        <Input
          label="Video link (optional)" type="url" inputMode="url"
          value={videoUrl}
          onChange={(e) => { setVideoUrl(e.target.value); if (errors.video_url) setErrors((p) => ({ ...p, video_url: undefined })) }}
          error={errors.video_url}
          placeholder="https://drive.google.com/…"
          hint='Upload the video (e.g. Google Drive) and set sharing to "Anyone with the link", then paste the link.'
        />
        <Textarea
          label="Comment (optional)" rows={3}
          value={comment} onChange={(e) => setComment(e.target.value)}
          placeholder="What did you do? Anything the reviewer should know?"
        />
      </form>
    </Modal>
  )
}

export default MyAssignmentsPage
