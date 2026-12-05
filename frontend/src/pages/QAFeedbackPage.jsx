import React, { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Select from '../components/common/Select'
import Table from '../components/common/Table'
import Pagination from '../components/common/Pagination'
import Modal from '../components/common/Modal'
import Textarea from '../components/common/Textarea'
import PageHeader from '../components/layout/PageHeader'
import TaskQuickView from '../components/tasks/TaskQuickView'
import UserQuickView from '../components/users/UserQuickView'
import { useApi, LIVE_POLL_MS } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { useAuth } from '../hooks/useAuth'
import { recordingApi } from '../api/recordings'
import { qaFeedbackApi } from '../api/qaFeedback'
import { formatDateTime, statusVariant, titleCase } from '../utils/format'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'
import { AttemptHistory } from '../components/tasks/RecordingCommentsSection'
import VideoLink from '../components/common/VideoLink'
import VideoLinkField from '../components/common/VideoLinkField'

const CATEGORIES = [
  { value: 'accuracy',     label: 'Accuracy' },
  { value: 'completeness', label: 'Completeness' },
  { value: 'speed',        label: 'Speed' },
  { value: 'guidelines',   label: 'Guidelines' },
]

// QA's decision is binary - approve or reject - with a mandatory comment.
// (Pass rate and "Request rework" were retired at the client's request.)
const DECISIONS = [
  { value: 'approved', label: 'Approve', hint: 'The recording meets the task.' },
  { value: 'rejected', label: 'Reject', hint: 'The recording does not meet the task.' },
]

const PAGE = 20

const QAFeedbackPage = () => {
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState(searchParams.get('tab') === 'history' ? 'history' : 'pending') // 'pending' | 'history'
  const [skip, setSkip] = useState(0)
  const [reviewing, setReviewing] = useState(null)
  const [viewingFeedback, setViewingFeedback] = useState(null)
  const [viewingTaskId, setViewingTaskId] = useState(null)
  const [viewingUserId, setViewingUserId] = useState(null)
  const [highlightedId, setHighlightedId] = useState(null)
  const toast = useToast()

  // The row opens the task's details; reviewing / reading feedback is only
  // ever from its own button.
  const onRowOpen = (r) => { setHighlightedId(r.recording_log_id); setViewingTaskId(r.task_id) }
  const openReview = (r) => {
    setHighlightedId(r.recording_log_id)
    if (tab === 'pending') setReviewing(r); else setViewingFeedback(r)
  }

  // In the QA view (e.g. an admin reviewing) only what was sent to them.
  const { viewAs, canSeeIdentities } = useAuth()
  const mine = viewAs === 'qa' ? { reviewer: 'me' } : {}
  const params = useMemo(() => (
    tab === 'pending'
      ? { limit: PAGE, skip, status: 'pending_review', ...mine }
      : { limit: PAGE, skip, exclude_status: 'pending_review', ...mine }
  ), [tab, skip, viewAs]) // eslint-disable-line react-hooks/exhaustive-deps

  // pollMs: a recorder submitting a recording for review happens in a
  // different session - poll so a new "Pending" row shows up on its own.
  const { data, loading, error, refetch } = useApi(() => recordingApi.list(params), [tab, skip], { pollMs: LIVE_POLL_MS })
  const rows = data ?? []

  const switchTab = (t) => { setTab(t); setSkip(0) }

  const columns = [
    {
      key: 'task', header: 'Task', width: 220,
      render: (r) => (
        <div className="col" style={{ gap: 5, justifyContent: 'center' }}>
          <span className="mono">{r.task_key || `#${r.task_id}`}</span>
          <span className="subtle text-xs truncate" style={{ maxWidth: 300 }}>{r.task_title}</span>
        </div>
      ),
    },
    {
      key: 'recorder', header: 'Recorder', width: 140,
      render: (r) => (
        <button
          type="button" className="link-btn"
          onClick={(e) => { e.stopPropagation(); setViewingUserId(r.recorder_id) }}
        >
          {r.recorder_name}
        </button>
      ),
    },
    { key: 'actual', header: 'Actual', defaultHidden: true, width: 90, render: (r) => `${r.actual_time_minutes} min` },
    { key: 'video', header: 'Video', width: 190, render: (r) => <VideoLink url={r.video_url} /> },
    { key: 'status', header: 'Status', width: 150, render: (r) => <Badge variant={statusVariant(r.status)}>{titleCase(r.status)}</Badge> },
    { key: 'submitted', header: 'Submitted', width: 185, render: (r) => <span style={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.recorded_at || r.created_at)}</span> },
    ...(tab === 'pending' ? [{
      key: 'operation', header: 'Operation', align: 'right', width: 110, hideable: false,
      render: (r) => (
        <Button size="sm" variant="primary" onClick={(e) => { e.stopPropagation(); openReview(r) }}>
          Review
        </Button>
      ),
    }] : [{
      key: 'operation', header: 'Operation', align: 'right', width: 110, hideable: false,
      render: (r) => (
        <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); openReview(r) }}>
          Feedback
        </Button>
      ),
    }]),
  ]

  return (
    <>
      <PageHeader
        title="QA feedback"
        description="Review recordings sent to you and browse your review history."
      />

      <div className="tabbar" role="tablist" aria-label="QA feedback sections">
        <button
          type="button" role="tab" aria-selected={tab === 'pending'}
          className={`tabbar-btn${tab === 'pending' ? ' active' : ''}`}
          onClick={() => switchTab('pending')}
        >
          Pending review
        </button>
        <button
          type="button" role="tab" aria-selected={tab === 'history'}
          className={`tabbar-btn${tab === 'history' ? ' active' : ''}`}
          onClick={() => switchTab('history')}
        >
          History
        </button>
      </div>

      <Table
        tableId="qa-feedback"
        // blind review: QA doesn't see who recorded (admins do)
        columns={canSeeIdentities ? columns : columns.filter((c) => c.key !== 'recorder')}
        rows={rows}
        rowKey="recording_log_id"
        loading={loading}
        error={error}
        onRetry={refetch}
        emptyTitle={tab === 'pending' ? 'Nothing pending review' : 'No review history yet'}
        emptyIcon="✅"
        onRowClick={onRowOpen}
        rowClassName={(r) => r.recording_log_id === highlightedId ? 'row-active' : ''}
        footer={
          <Pagination
            skip={skip} limit={PAGE} count={rows.length}
            onPrev={() => setSkip((s) => Math.max(0, s - PAGE))}
            onNext={() => setSkip((s) => s + PAGE)}
          />
        }
      />

      <TaskQuickView taskId={viewingTaskId} onClose={() => setViewingTaskId(null)} />
      <UserQuickView userId={viewingUserId} onClose={() => setViewingUserId(null)} />

      {reviewing && (
        <ReviewModal
          recording={reviewing}
          onClose={() => setReviewing(null)}
          onDone={() => { setReviewing(null); refetch() }}
          onLinkSaved={refetch}
          toast={toast}
        />
      )}

      <Modal
        open={!!viewingFeedback}
        onClose={() => setViewingFeedback(null)}
        title={viewingFeedback ? `Recording #${viewingFeedback.recording_log_id} — ${viewingFeedback.task_key || ''}` : ''}
        footer={<Button onClick={() => setViewingFeedback(null)}>Close</Button>}
      >
        {viewingFeedback?.latest_feedback ? (
          <div className="col" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>QA user</strong><span>{viewingFeedback.latest_feedback.qa_user_name || '—'}</span>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>Decision</strong>
              <Badge variant={statusVariant(viewingFeedback.status)}>{titleCase(viewingFeedback.status)}</Badge>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>Category</strong><span>{titleCase(viewingFeedback.latest_feedback.feedback_category)}</span>
            </div>
            <div>
              <div className="field-label">Comments</div>
              <div className="text-sm">{viewingFeedback.latest_feedback.feedback_text}</div>
            </div>
            <VideoLinkField
              recordingId={viewingFeedback.recording_log_id}
              url={viewingFeedback.video_url}
              status={viewingFeedback.status}
              onSaved={refetch}
            />
            <div className="grid cols-2" style={{ gap: 12, paddingTop: 8, borderTop: '1px solid var(--color-border)' }}>
              <div><div className="field-label">Created</div><div className="text-sm">{formatDateTime(viewingFeedback.latest_feedback.created_at)}</div></div>
              <div><div className="field-label">Last updated</div><div className="text-sm">{formatDateTime(viewingFeedback.latest_feedback.updated_at)}</div></div>
            </div>
          </div>
        ) : (
          <p className="text-sm subtle">No feedback recorded for this one yet.</p>
        )}
      </Modal>
    </>
  )
}

// ---------------------------------------------------------------------------
// Review = QA feedback + the decision that moves the recording's status,
// both in one action - there's no separate free-form "create feedback"
// entry point; QA only ever reviews something actually sent to them.
// ---------------------------------------------------------------------------
const ReviewModal = ({ recording, onClose, onDone, onLinkSaved, toast }) => {
  const [decision, setDecision] = useState(null) // 'approved' | 'rejected' - QA must pick
  const [category, setCategory] = useState('accuracy')
  const [feedbackText, setFeedbackText] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    log.form('QA review submit', { id: recording.recording_log_id, decision })
    const errs = {}
    if (!decision) errs.decision = 'Choose Approve or Reject.'
    if (!feedbackText || feedbackText.trim().length < 3) errs.feedbackText = 'Comments are required (at least 3 characters).'
    setErrors(errs)
    if (Object.keys(errs).length) return

    setBusy(true)
    try {
      await qaFeedbackApi.create({
        recording_log_id: recording.recording_log_id,
        feedback_text: feedbackText.trim(),
        is_rework_required: false,
        feedback_category: category,
      })
      await recordingApi.update(recording.recording_log_id, { status: decision })
      toast.success(`Recording #${recording.recording_log_id} marked ${titleCase(decision)}.`)
      onDone()
    } catch (e2) {
      const parsed = parseApiError(e2)
      if (parsed.field) setErrors((prev) => ({ ...prev, [parsed.field]: parsed.message }))
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not save review')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose}
      title={`Review recording #${recording.recording_log_id} — ${recording.task_key || ''}`}
      size="lg"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy} variant={decision === 'rejected' ? 'danger' : 'primary'}>
          {decision === 'approved' ? 'Approve recording' : decision === 'rejected' ? 'Reject recording' : 'Submit review'}
        </Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <p className="text-sm muted" style={{ marginTop: 0 }}>
          {recording.task_title}{recording.recorder_name && <> · submitted by {recording.recorder_name}</>} · {recording.actual_time_minutes} min recorded
          {recording.comment && <><br />"{recording.comment}"</>}
        </p>
        <VideoLinkField
          recordingId={recording.recording_log_id}
          url={recording.video_url}
          status={recording.status}
          onSaved={onLinkSaved}
        />
        {/* a resubmission after rework: what was sent before and what QA said */}
        <AttemptHistory attempts={recording.attempts} />
        <div className="field">
          <div className="field-label" id="qa-decision-label">Decision <span className="required" aria-hidden="true">*</span></div>
          <div className="qa-decision" role="radiogroup" aria-labelledby="qa-decision-label">
            {DECISIONS.map((d) => (
              <button key={d.value} type="button" role="radio" aria-checked={decision === d.value}
                className={`qa-decision-opt ${d.value}${decision === d.value ? ' on' : ''}`}
                onClick={() => { setDecision(d.value); setErrors((p) => ({ ...p, decision: undefined })) }}>
                <span className="qa-decision-icon" aria-hidden="true">
                  {d.value === 'approved'
                    ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                    : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>}
                </span>
                <span className="qa-decision-text">
                  <strong>{d.label}</strong>
                  <span>{d.hint}</span>
                </span>
              </button>
            ))}
          </div>
          {errors.decision && <div className="field-error">{errors.decision}</div>}
        </div>
        <Select label="Category" required placeholder=""
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          options={CATEGORIES}
        />
        <Textarea label="Comments" required rows={5}
          value={feedbackText}
          onChange={(e) => setFeedbackText(e.target.value)}
          error={errors.feedbackText}
          placeholder={decision === 'rejected'
            ? 'Explain what is wrong so the recorder understands why it was rejected.'
            : 'Share what worked or what could be better.'}
        />
      </form>
    </Modal>
  )
}

export default QAFeedbackPage
