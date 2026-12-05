import React, { useState } from 'react'
import Badge from '../common/Badge'
import TaskSpecSummary from './spec/TaskSpecSummary'
import RecordingCommentsSection from './RecordingCommentsSection'
import { formatDate, formatDateTime, priorityVariant, titleCase, headingCase } from '../../utils/format'
import '../../styles/tasks.css'

// The single "Status" shown everywhere - see EffectiveStatus in the backend.
export const TASK_STATUS = {
  draft: { variant: 'neutral', label: 'Unassigned' },
  assigned: { variant: 'info', label: 'Assigned' },
  in_progress: { variant: 'warning', label: 'In Progress' },
  pending_review: { variant: 'warning', label: 'Pending Review' },
  completed: { variant: 'success', label: 'Completed' },
  rejected: { variant: 'danger', label: 'Rejected' },
}
export const TaskStatusBadge = ({ status }) => {
  const s = TASK_STATUS[status] || TASK_STATUS.draft
  return <Badge variant={s.variant}>{s.label}</Badge>
}
const SOURCE_LABEL = { manual: 'Manual', sheet: 'Sheet', ai: 'AI' }
// One-word state of the latest recording, shown on the collapsed review row.
const REVIEW_STATE = {
  pending_review: 'Waiting on QA review',
  approved: 'Approved',
  rework_needed: 'Rework requested',
  rejected: 'Rejected',
}

/** A row that expands / collapses the block under it (closed by default). */
const Disclosure = ({ label, hint, children }) => {
  const [open, setOpen] = useState(false)
  return (
    <div className={`td-disclosure${open ? ' open' : ''}`}>
      <button type="button" className="td-disclosure-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <svg className="td-disclosure-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        <span className="td-disclosure-label">{headingCase(label)}</span>
        {hint && <span className="td-disclosure-hint">{hint}</span>}
      </button>
      {open && <div className="td-disclosure-body">{children}</div>}
    </div>
  )
}

/**
 * What a task is, laid out the same way wherever it's opened - the admin's
 * task popup (TasksPage) and the read-only one recorders / QA see
 * (TaskQuickView): title and description, the two facts that matter
 * (category, estimated time), the collection setup; the recording's
 * comments / QA feedback and the bookkeeping details are one click away.
 *
 *   setupAction - e.g. the admin's "Manifest" download button
 *   children    - shown at the very end (e.g. the replicated copies list)
 */
const TaskOverview = ({ task, tx, categoryName, setupAction, children }) => (
  <div className="col td-body">
    <section className="td-hero">
      <div className="td-badges">
        <TaskStatusBadge status={task.effective_status} />
        <Badge variant={priorityVariant(task.priority)}>{task.priority}</Badge>
        {task.replicated_from && (
          <span className="td-copyof">Copy of <span className="mono">{task.task_key.replace(/-C\d+$/, '')}</span></span>
        )}
      </div>
      <h2 className="td-title">{task.title}</h2>
      {task.description && <p className="td-desc">{task.description}</p>}
    </section>

    <dl className="td-facts">
      <div><dt>Category</dt><dd>{categoryName || (task.category_name ? titleCase(task.category_name) : `#${task.category_id}`)}</dd></div>
      <div><dt>Estimated time</dt><dd>{task.estimated_time_minutes} min</dd></div>
    </dl>

    {task.task_script && (
      <div>
        <div className="field-label">Script</div>
        <div className="text-sm" style={{ whiteSpace: 'pre-wrap' }}>{task.task_script}</div>
      </div>
    )}

    {tx && (
      <div className="ts-aside-card td-setup">
        <div className="between" style={{ marginBottom: 10 }}>
          <span className="td-section-title">Collection setup</span>
          {setupAction}
        </div>
        <TaskSpecSummary tx={tx} spec={task} />
      </div>
    )}

    <div className="td-disclosures">
      {/* Only once something was submitted - before that there is nothing to review. */}
      {task.latest_recording && task.latest_recording.status !== 'in_progress' && (
        <Disclosure label="Recorder comment & QA feedback" hint={REVIEW_STATE[task.latest_recording.status]}>
          <RecordingCommentsSection recording={task.latest_recording} />
        </Disclosure>
      )}
      <Disclosure label="Show more details">
        <dl className="td-details">
          <div><dt>Created via</dt><dd>{SOURCE_LABEL[task.generation_source] || 'Manual'}</dd></div>
          <div>
            <dt>Assigned to</dt>
            <dd>{task.is_assigned
              ? <>{task.assigned_recorder_name || 'Assigned'}{task.assigned_date && <span className="td-details-sub"> · since {formatDate(task.assigned_date)}</span>}</>
              : <span className="td-details-sub">Not assigned</span>}</dd>
          </div>
          <div><dt>Created by</dt><dd>{task.created_by_name || 'System'}<span className="td-details-sub"> · {formatDateTime(task.created_at)}</span></dd></div>
          <div><dt>Updated by</dt><dd>{task.updated_by_name || 'System'}<span className="td-details-sub"> · {formatDateTime(task.updated_at)}</span></dd></div>
        </dl>
      </Disclosure>
    </div>

    {children}
  </div>
)

export default TaskOverview
