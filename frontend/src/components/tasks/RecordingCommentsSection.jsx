import React, { useState } from 'react'
import Badge from '../common/Badge'
import { formatDateTime } from '../../utils/format'

/** The recorder's Submit comment - its own piece so callers that group
 * recorder/QA content into separate sections (see TasksPage's
 * AssignmentDetailsModal) can place it next to the rest of the recorder's
 * info instead of always pairing it with QA feedback. */
export const RecorderCommentBlock = ({ recording }) => (
  <div>
    <div className="field-label" style={{ marginBottom: 6 }}>Recorder's Comment</div>
    {recording?.comment ? (
      <div className="card" style={{ padding: 10, background: 'var(--color-surface-alt)' }}>
        <div className="row-tight" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <span className="text-xs subtle">{recording.recorder_name || 'Recorder'}</span>
          <span className="text-xs subtle">{formatDateTime(recording.ended_at)}</span>
        </div>
        <div className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{recording.comment}</div>
      </div>
    ) : (
      <div className="text-sm subtle">
        {!recording ? 'Not submitted yet.'
          : !recording.ended_at && recording.attempts?.length ? 'Being reworked - not resubmitted yet.'
            : 'No comment left when submitted.'}
      </div>
    )}
  </div>
)

const CATEGORY = { accuracy: 'Accuracy', completeness: 'Completeness', speed: 'Speed', guidelines: 'Guidelines' }

/** One earlier attempt: what was sent, and what QA said about it. */
const AttemptCard = ({ a }) => (
  <li className="attempt">
    <span className="attempt-dot" aria-hidden="true" />
    <div className="attempt-head">
      <strong>Attempt {a.attempt_no}</strong>
      {a.outcome === 'rework_needed'
        ? <Badge variant="warning">Rework requested</Badge>
        : <Badge variant="neutral">Reviewed</Badge>}
      <span className="attempt-when">
        {a.ended_at || a.feedback?.created_at ? formatDateTime(a.ended_at || a.feedback.created_at) : '—'}
      </span>
    </div>
    <div className="attempt-meta">
      {a.actual_time_minutes != null && <span>{a.actual_time_minutes} min recorded</span>}
      {a.feedback?.feedback_category && <span>{CATEGORY[a.feedback.feedback_category] || a.feedback.feedback_category}</span>}
    </div>
    {a.comment && (
      <div className="attempt-note">
        <span className="attempt-note-label">Recorder</span>
        <p>{a.comment}</p>
      </div>
    )}
    {a.feedback && (
      <div className="attempt-note qa">
        <span className="attempt-note-label">
          QA feedback{a.feedback.qa_user_name ? ` · ${a.feedback.qa_user_name}` : ''}
        </span>
        <p>{a.feedback.feedback_text}</p>
      </div>
    )}
  </li>
)

/**
 * Earlier attempts QA sent back for rework - folded away by default; open
 * it to see each one's duration, the recorder's note and QA's feedback.
 */
export const AttemptHistory = ({ attempts }) => {
  const [open, setOpen] = useState(false)
  if (!attempts?.length) return null
  return (
    <div className={`attempts${open ? ' open' : ''}`}>
      <button type="button" className="attempts-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <svg className="attempts-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        {/* history icon - marks this as the older rounds, not the current one */}
        <svg className="attempts-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></svg>
        <span className="attempts-title">Previous Attempts</span>      </button>
      {open && (
        <ol className="attempt-list">
          {[...attempts].reverse().map((a) => <AttemptCard key={a.attempt_no} a={a} />)}
        </ol>
      )}
    </div>
  )
}

/** QA's review feedback - the counterpart to RecorderCommentBlock above. */
export const QaFeedbackBlock = ({ recording }) => (
  <div>
    <div className="field-label" style={{ marginBottom: 6 }}>QA Feedback</div>
    {recording?.latest_feedback ? (
      <div className="card" style={{ padding: 10, background: 'var(--color-surface-alt)' }}>
        <div className="row-tight" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <span className="text-xs subtle">
            {recording.latest_feedback.qa_user_name || recording.assigned_qa_name || 'QA'}
          </span>
          <span className="text-xs subtle">{formatDateTime(recording.latest_feedback.created_at)}</span>
        </div>
        <div className="row-tight" style={{ marginBottom: 4 }}>
          {/* the QA decision: approved / rejected (older reviews may say rework) */}
          <Badge variant={recording.latest_feedback.is_rework_required ? 'warning' : recording.status === 'rejected' ? 'danger' : 'success'}>
            {recording.latest_feedback.is_rework_required
              ? 'Rework requested'
              : recording.status === 'rejected' ? 'Rejected' : 'Approved'}
          </Badge>
        </div>
        <div className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{recording.latest_feedback.feedback_text}</div>
      </div>
    ) : recording?.ended_at ? (
      // the current attempt is with QA - any earlier feedback sits under Previous attempts
      <div className="qa-pending">
        <Badge variant="warning" dot>Pending review</Badge>
        <span className="text-sm subtle">Waiting on QA review{recording.attempts?.length ? ` of attempt ${recording.attempts.length + 1}` : ''}.</span>
      </div>
    ) : (
      <div className="text-sm subtle">
        {recording?.attempts?.length ? 'Not resubmitted yet.' : 'Not submitted yet.'}
      </div>
    )}
  </div>
)

/**
 * The recorder's Submit comment + QA's review feedback for a task's current
 * assignment - `recording` is TaskResponse.latest_recording (null until the
 * recorder has at least hit Start). Shared between TaskQuickView and the
 * Tasks page's own detail modal so both show the same thing.
 */
const RecordingCommentsSection = ({ recording }) => (
  <div className="col" style={{ gap: 12 }}>
    <RecorderCommentBlock recording={recording} />
    <QaFeedbackBlock recording={recording} />
    <AttemptHistory attempts={recording?.attempts} />
  </div>
)

export default RecordingCommentsSection
