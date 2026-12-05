import React, { useState } from 'react'
import Modal from '../common/Modal'
import Button from '../common/Button'
import Spinner from '../common/Spinner'
import TaskSpecEditor from './spec/TaskSpecEditor'
import TaskSpecSummary from './spec/TaskSpecSummary'
import { useTaskSpec, specFromTask, toPayload, validateSpec } from './spec/useTaskSpec'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { taskApi } from '../../api/tasks'
import { parseApiError, apiErrorToast } from '../../utils/errorMessages'
import { titleCase } from '../../utils/format'

/**
 * Replicate - exactly one copy of a ROOT task at a time. A copy is the same
 * task under different conditions, so what makes it "the task" is locked
 * (title, category, priority, agent, collection types, domain, focus,
 * skills - the server enforces it too); vary the room / objects, operator
 * profile, conditions and time. The description is optional (empty = the
 * original's).
 */
const LOCKED = ['domain', 'focus']

const ReplicateModal = ({ task, categories, onClose, onDone, toast }) => {
  const { tx } = useTaxonomy()
  if (!tx) {
    return <Modal open onClose={onClose} title={`Replicate ${task.task_key}`} size="sm"><Spinner /></Modal>
  }
  return <ReplicateForm tx={tx} task={task} categories={categories} onClose={onClose} onDone={onDone} toast={toast} />
}

const ReplicateForm = ({ tx, task, categories, onClose, onDone, toast }) => {
  const form = useTaskSpec(tx, { ...specFromTask(task, tx), description: '' })
  const [busy, setBusy] = useState(false)
  const sep = task.task_key.startsWith('TSK-') ? '-' : ''
  const nextKey = `${task.task_key}${sep}C${String((task.child_count || 0) + 1).padStart(2, '0')}`

  const submit = async () => {
    const errs = validateSpec({ ...form.spec, description: form.spec.description.trim() || task.description }, tx)
    if (Object.keys(errs).length) { form.setServerErrors(Object.entries(errs).map(([field, message]) => ({ field, message }))); return }
    setBusy(true)
    try {
      // Locked fields always come from the original - only send what may vary.
      const p = toPayload(form.spec)
      onDone(await taskApi.replicate(task.task_id, {
        room_id: p.room_id, object_ids: p.object_ids, parameters: p.parameters,
        estimated_time_minutes: p.estimated_time_minutes,
        ...(form.spec.description.trim() ? { description: form.spec.description.trim() } : {}),
      }))
    } catch (err) {
      const parsed = parseApiError(err)
      if (parsed.errors) form.setServerErrors(parsed.errors)
      apiErrorToast(toast, err, 'Could not replicate task')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Replicate ${task.task_key}`} size="xl" fullscreenOnMobile closeOnBackdrop={false}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Create {nextKey}</Button>
      </>}
    >
      <div className="col" style={{ gap: 16 }}>
        <p className="text-sm muted" style={{ margin: 0 }}>
          Creates one linked copy, <span className="mono">{nextKey}</span> - the same task under different conditions.
          Change the room, objects, operator or conditions to add a variation to the dataset.
        </p>
        <div className="rep-locked">
          <dl className="rep-locked-grid">
            <div className="wide"><dt>Title</dt><dd>{task.title}</dd></div>
            <div><dt>Category</dt><dd>{titleCase(categories.find((c) => c.task_category_id === task.category_id)?.name || task.category_name || '—')}</dd></div>
            <div><dt>Priority</dt><dd>{task.priority}</dd></div>
            <div><dt>Domain</dt><dd>{tx.item(task.domain_id)?.name || '—'}</dd></div>
            <div><dt>Operational focus</dt><dd>{tx.item(task.operational_focus_id)?.name || '—'}</dd></div>
          </dl>
          <TaskSpecSummary tx={tx} spec={task} only={['agent', 'collection', 'skills']} />
        </div>
        <TaskSpecEditor form={form} tx={tx} categories={categories} locked={LOCKED}
          sections={['where', 'params', 'copy']} />
      </div>
    </Modal>
  )
}

export default ReplicateModal
