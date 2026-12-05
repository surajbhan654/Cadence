import React, { useMemo, useState } from 'react'
import Badge from '../common/Badge'
import Button from '../common/Button'
import Input from '../common/Input'
import Modal from '../common/Modal'
import Table from '../common/Table'
import TaskFormModal from './TaskFormModal'
import TaskQuickView from './TaskQuickView'
import { taskApi } from '../../api/tasks'
import { assignmentApi } from '../../api/assignments'
import { useAuth } from '../../hooks/useAuth'
import { useClientSort } from '../../hooks/useClientSort'
import { apiErrorToast } from '../../utils/errorMessages'
import { formatDateTime, statusVariant, titleCase } from '../../utils/format'
import { PERMS } from '../../utils/permissions'
import { IconPencil, IconTrash } from '../common/Icons'
import '../../styles/taxonomy.css' // .tx-icon-btn

/**
 * "My created" on My assignments: the tasks you made yourself. Rules (the
 * server enforces them too):
 *  - Assign to me: only while it isn't assigned yet
 *  - Edit: until QA has approved it
 *  - Delete: only while it's a draft (never assigned)
 */

export const CREATED_STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'draft', label: 'Not assigned' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'completed', label: 'Completed' },
  { value: 'rejected', label: 'Rejected' },
]
const STATUS_LABEL = { draft: 'Not assigned', pending_review: 'Pending Review' }

const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const AssignToMeModal = ({ task, me, onClose, onDone, toast }) => {
  const [date, setDate] = useState(localToday)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!date) return setError('Pick a date.')
    if (date < localToday()) return setError("Can't assign to a past date. Pick today or later.")
    setBusy(true)
    try {
      await assignmentApi.create({ task_id: task.task_id, recorder_id: me.user_id, assigned_date: date })
      onDone()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not assign')
    } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Assign ${task.task_key} to me`} size="sm"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Assign to me</Button>
      </>}>
      <div className="col">
        <p className="text-sm" style={{ margin: 0 }}>It will appear under <strong>My Assigned</strong>, ready to start.</p>
        <Input label="Assigned date" type="date" value={date} min={localToday()} error={error}
          onChange={(e) => { setDate(e.target.value); setError(null) }} />
      </div>
    </Modal>
  )
}

// sortable columns (sorted in the browser - the whole list is loaded)
const SORTS = {
  task_key: { type: 'text', get: (t) => t.task_key },
  title: { type: 'text', get: (t) => t.title },
  created_at: { type: 'date', get: (t) => t.created_at },
}

const MyCreatedTasks = ({ rows, loading, error, onRetry, refetch, search, statusFilter, statusHeaderFilter, clearStatusAction, categories, toast, onAssigned }) => {
  const { user, hasPermission } = useAuth()
  const canEdit = hasPermission(PERMS.TASKS_UPDATE)
  const canSelfAssign = hasPermission(PERMS.ASSIGN_SELF) || hasPermission(PERMS.ASSIGN_CREATE)
  const canDelete = hasPermission(PERMS.TASKS_DELETE_OWN)
  const [viewingId, setViewingId] = useState(null)
  const [editing, setEditing] = useState(null)
  const [assigning, setAssigning] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (rows || []).filter((t) => {
      if (statusFilter.length && !statusFilter.includes(t.effective_status)) return false
      if (q && !`${t.task_key} ${t.title}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, search, statusFilter])
  const { sorted, sortProp } = useClientSort(visible, SORTS)

  const remove = async () => {
    setBusy(true)
    try {
      await taskApi.remove(deleting.task_id)
      toast.success(`${deleting.task_key} deleted.`)
      setDeleting(null)
      refetch()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not delete')
    } finally { setBusy(false) }
  }

  const columns = [
    { key: 'task_key', header: 'Task', width: 130, sort: sortProp('task_key'), render: (t) => <span className="mono">{t.task_key}</span> },
    {
      // fixed width: a long description is cut short instead of pushing Status away
      key: 'title', header: 'Title', width: 290, sort: sortProp('title'),
      render: (t) => (
        <div className="col" style={{ gap: 2, maxWidth: 270, minWidth: 0 }}>
          <span className="truncate" style={{ fontWeight: 600 }}>{t.title}</span>
          {t.description && <span className="subtle text-xs truncate">{t.description}</span>}
        </div>
      ),
    },
    {
      key: 'status', header: 'Status', width: 150, headerExtra: statusHeaderFilter,
      render: (t) => <Badge variant={statusVariant(t.effective_status)}>{STATUS_LABEL[t.effective_status] || titleCase(t.effective_status)}</Badge>,
    },
    { key: 'created_at', header: 'Created', width: 150, sort: sortProp('created_at'), render: (t) => formatDateTime(t.created_at) },
    {
      // assigning stays visible; edit / delete are in the Action column
      key: 'assign', header: '', align: 'right', grow: true, className: 'col-slim',
      render: (t) => (canSelfAssign && !t.is_assigned && t.effective_status === 'draft') ? (
        <div onClick={(e) => e.stopPropagation()}>
          <Button size="sm" onClick={() => setAssigning(t)}>Assign to me</Button>
        </div>
      ) : null,
    },
    {
      key: 'actions', header: 'Action', align: 'right', width: 100, defaultHidden: true,
      render: (t) => {
        const unassigned = !t.is_assigned && t.effective_status === 'draft'
        const editable = canEdit && t.effective_status !== 'completed'
        const deletable = canDelete && unassigned
        return (
          <div className="row-tight" style={{ justifyContent: 'flex-end', gap: 2 }} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="tx-icon-btn" disabled={!editable}
              aria-label={`Edit ${t.task_key}`} title={editable ? 'Edit' : 'Approved by QA - can no longer be edited'}
              onClick={() => setEditing(t)}>
              <IconPencil width={16} height={16} />
            </button>
            <button type="button" className="tx-icon-btn danger" disabled={!deletable}
              aria-label={`Delete ${t.task_key}`} title={deletable ? 'Delete' : 'Assigned tasks can no longer be deleted'}
              onClick={() => setDeleting(t)}>
              <IconTrash width={16} height={16} />
            </button>
          </div>
        )
      },
    },
  ]

  return (
    <>
      <Table
        tableId="my-created"
        columns={columns}
        rows={sorted}
        rowKey="task_id"
        loading={loading}
        error={error}
        onRetry={onRetry}
        emptyTitle="No tasks created yet"
        emptyDescription="Use + New task to create one. It will show here, ready to assign to yourself."
        emptyAction={clearStatusAction}
        emptyIcon="📝"
        onRowClick={(t) => setViewingId(t.task_id)}
      />

      <TaskQuickView taskId={viewingId} onClose={() => setViewingId(null)} />

      {editing && (
        <TaskFormModal
          categories={categories}
          task={editing}
          onClose={() => setEditing(null)}
          onSaved={(t) => { toast.success(`Task ${t.task_key} updated.`); setEditing(null); refetch() }}
        />
      )}

      {assigning && (
        <AssignToMeModal
          task={assigning} me={user} toast={toast}
          onClose={() => setAssigning(null)}
          onDone={() => {
            toast.success(`${assigning.task_key} assigned to you.`)
            setAssigning(null)
            refetch()
            onAssigned?.()
          }}
        />
      )}

      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Delete ${deleting.task_key}?`} size="sm"
          footer={<>
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>Cancel</Button>
            <Button variant="danger" onClick={remove} loading={busy}>Delete</Button>
          </>}>
          <p className="text-sm" style={{ margin: 0 }}>
            <strong>{deleting.title}</strong> will be removed. This can&apos;t be undone.
          </p>
        </Modal>
      )}
    </>
  )
}

export default MyCreatedTasks
