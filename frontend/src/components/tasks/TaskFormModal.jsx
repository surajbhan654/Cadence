import React, { useEffect, useRef, useState } from 'react'
import Modal from '../common/Modal'
import Button from '../common/Button'
import Badge from '../common/Badge'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import TaskSpecEditor from './spec/TaskSpecEditor'
import TaskSpecSummary from './spec/TaskSpecSummary'
import SimilarTasksNotice from './SimilarTasksNotice'
import { useTaskSpec, specFromTask, toPayload, validateSpec, EMPTY_SPEC } from './spec/useTaskSpec'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { useToast } from '../../hooks/useToast'
import { taskApi } from '../../api/tasks'
import { parseApiError, apiErrorToast } from '../../utils/errorMessages'
import { priorityVariant, titleCase } from '../../utils/format'
import log from '../../utils/logger'
import { headingCase } from '../../utils/format'

/**
 * Create / edit a task (PRD-EAI-2026-V2 spec) like a job application:
 * the steps are listed on the left (with a summary of what's been filled
 * in), the current step's form on the right. Any step can be opened at any
 * time; only *creating* needs every step complete. Each step shows its
 * status: green = complete, red = left incomplete (or incomplete when a
 * create was attempted). task_key is generated from the domain on create
 * (TSK-RES-001, ...).
 *   <TaskFormModal categories={...} task={optional} onClose onSaved={(task, {created}) => ...} />
 */

// Each step = one editor section + the fields "Next" checks.
const STEPS = [
  { id: 'details', label: 'Details', section: 'details',
    fields: ['title', 'description', 'category_id', 'estimated_time_minutes'] },
  { id: 'setup', label: 'Capture setup', section: 'setup',
    fields: ['agent_type_id', 'collection_type_ids', 'additional_skill_ids'] },
  { id: 'where', label: 'Location', section: 'where',
    fields: ['domain_id', 'room_id', 'object_ids', 'operational_focus_id'] },
  { id: 'params', label: 'Operator & conditions', section: 'params', fields: [] },
  { id: 'review', label: 'Review & create', fields: [] },
]
const stepOfField = (field) => {
  const i = STEPS.findIndex((s) => s.fields.includes(field) || (s.id === 'params' && field?.startsWith('parameters.')))
  return i < 0 ? 0 : i
}

/** One-line recap of a step's answers, shown as the step's hover hint. */
const stepSummary = (id, spec, tx) => {
  const name = (itemId) => (itemId ? tx.item(itemId)?.name : null)
  switch (id) {
    case 'details': return spec.title || null
    case 'setup': return spec.agent_type_id
      ? [name(spec.agent_type_id), spec.collection_type_ids.map(name).join(' + ')].filter(Boolean).join(' · ')
      : null
    case 'where': return spec.domain_id ? [name(spec.domain_id), name(spec.room_id)].filter(Boolean).join(' › ') : null
    case 'params': {
      const vals = Object.values(spec.parameters || {}).map(name).filter(Boolean)
      return vals.length ? vals.join(' · ') : 'Any'
    }
    default: return null
  }
}

const TaskFormModal = (props) => {
  const { tx, loading, error, retry } = useTaxonomy()
  if (!tx) {
    return (
      <Modal open onClose={props.onClose} title={props.task ? `Edit ${props.task.task_key}` : 'New task'} size="sm">
        {loading ? <div className="row" style={{ justifyContent: 'center', padding: 24 }}><Spinner /></div>
          : <ErrorState error={error} onRetry={retry} />}
      </Modal>
    )
  }
  return <TaskForm {...props} tx={tx} />
}

const Check = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
)

/** status per step: 'ok' (green) | 'error' (red) | 'todo' (not visited yet) */
const StepRail = ({ current, status, onGo, spec, tx }) => (
  <>
    <nav className="ts-rail" aria-label="Steps">
      <ol>
        {STEPS.map((s, i) => {
          const st = status[i]
          // Recap only as a hover hint - the rail itself never grows or shifts.
          const recap = st === 'ok' ? stepSummary(s.id, spec, tx) : null
          return (
            <li key={s.id} className={`ts-rail-step ${st}${i === current ? ' current' : ''}`}>
              <button type="button" onClick={() => onGo(i)} aria-current={i === current ? 'step' : undefined}
                aria-label={`${s.label}${st === 'ok' ? ' - complete' : st === 'error' ? ' - incomplete' : ''}`}>
                <span className="ts-rail-dot">{st === 'ok' ? <Check /> : st === 'error' ? '!' : i + 1}</span>
                <span className="ts-rail-label">{headingCase(s.label)}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
    <div className="ts-rail-compact" aria-hidden="true">
      <span>Step {current + 1} of {STEPS.length} · <strong>{STEPS[current].label}</strong></span>
      <span className="ts-rail-track"><span style={{ width: `${((current + 1) / STEPS.length) * 100}%` }} /></span>
    </div>
  </>
)

// `onSubmitSpec` (e.g. fixing an uploaded sheet row): the same step-wise
// form, pre-filled from `initialSpec`, but Save hands the payload to the
// caller instead of creating a task. It may throw { errors: [{field, message}] }
// to show problems on their fields; `issues` are listed at the top.
const TaskForm = ({ tx, task, categories, onClose, onSaved, initialSpec, onSubmitSpec, heading, submitLabel, issues }) => {
  const custom = !!onSubmitSpec
  const isEdit = !!task
  const toast = useToast()
  const form = useTaskSpec(tx, isEdit ? specFromTask(task, tx) : (initialSpec ? { ...EMPTY_SPEC, ...initialSpec } : EMPTY_SPEC))
  const { spec } = form
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(null)
  const [step, setStep] = useState(0)
  // Steps the user has visited and left (editing: all of them count).
  const [touched, setTouched] = useState(() => new Set(isEdit || custom ? STEPS.map((_, i) => i) : []))
  // Set once a create/save was attempted - then every incomplete step shows red.
  // a pre-filled row shows its incomplete steps in red straight away
  const [attempted, setAttempted] = useState(custom)
  const paneRef = useRef(null)
  const isLast = step === STEPS.length - 1

  // Live completeness per step, from the same rules the server applies.
  const problems = validateSpec(spec, tx)
  const incomplete = STEPS.map((s) => s.fields.some((f) => problems[f]))
  const anyIncomplete = incomplete.some(Boolean)
  const status = STEPS.map((s, i) => {
    if (s.id === 'review') return anyIncomplete && attempted ? 'error' : (touched.has(i) ? 'ok' : 'todo')
    if (incomplete[i]) return touched.has(i) || attempted ? 'error' : 'todo'
    return touched.has(i) || attempted ? 'ok' : 'todo'
  })

  // Free movement: leaving a step marks it visited and reveals what's
  // missing on it - nothing blocks moving on.
  const goTo = (i) => {
    if (i === step) return
    form.validateFields(STEPS[step].fields)
    setTouched((t) => new Set(t).add(step))
    setStep(i)
    paneRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // After a failed check, bring the first problem into view.
  const [scrollToError, setScrollToError] = useState(0)
  useEffect(() => {
    if (!scrollToError) return
    const el = paneRef.current?.querySelector('.field-error, [aria-invalid="true"]')
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [scrollToError])

  const next = () => goTo(step + 1)

  const submit = async (e) => {
    e?.preventDefault()
    setAttempted(true)
    if (!form.validate()) {
      // Mark incomplete steps red and open the first one.
      setTouched((t) => new Set(t).add(step))
      setStep(Math.min(...Object.keys(problems).map(stepOfField)))
      setScrollToError((n) => n + 1)
      return
    }
    setBusy(true)
    const payload = toPayload(spec)
    if (custom) {
      try {
        await onSubmitSpec(payload)
      } catch (err) {
        const errs = err?.errors || [{ field: 'title', message: parseApiError(err).message }]
        form.setServerErrors(errs)
        setStep(Math.min(...errs.map((x) => stepOfField(x.field))))
        setScrollToError((n) => n + 1)
      } finally { setBusy(false) }
      return
    }
    log.form(isEdit ? 'Edit task submit' : 'Create task submit', payload)
    try {
      if (isEdit) {
        onSaved(await taskApi.update(task.task_id, payload), { created: false })
      } else {
        setCreated(await taskApi.create(payload))
      }
    } catch (err) {
      const parsed = parseApiError(err)
      if (parsed.code === 'task_spec_invalid' && parsed.errors) {
        form.setServerErrors(parsed.errors)
        setStep(Math.min(...parsed.errors.map((x) => stepOfField(x.field))))
        setScrollToError((n) => n + 1)
      }
      apiErrorToast(toast, err, isEdit ? 'Could not update task' : 'Could not create task')
    } finally { setBusy(false) }
  }

  // "Create another" keeps the whole setup (agent, location, profile...)
  // and only clears the text - the common case when building a batch of
  // related tasks by hand.
  const createAnother = () => {
    onSaved(created, { created: true, keepOpen: true })
    form.update({ title: '', description: '', task_script: '' })
    setStep(0)
    setTouched(new Set())
    setAttempted(false)
    setCreated(null)
  }

  if (created) {
    return (
      <Modal open onClose={() => onSaved(created, { created: true })} title="Task created" size="sm"
        footer={<>
          <Button variant="secondary" onClick={createAnother}>Create another like it</Button>
          <Button onClick={() => onSaved(created, { created: true })}>Done</Button>
        </>}
      >
        <div className="ts-created">
          <div className="ts-created-check" aria-hidden="true">✓</div>
          <div className="mono ts-created-key">{created.task_key}</div>
          <p className="subtle text-sm">{created.title}</p>
        </div>
      </Modal>
    )
  }

  const prefix = spec.domain_id ? tx.item(spec.domain_id)?.meta?.key_prefix : null
  const categoryName = categories.find((c) => String(c.task_category_id) === String(spec.category_id))?.name
  const saveLabel = submitLabel || (isEdit ? 'Save changes' : 'Create task')
  // After a failed attempt, Create stays off until every step is complete.
  const blocked = attempted && anyIncomplete
  const blockedHint = blocked ? 'Complete the steps marked red first' : undefined

  return (
    <Modal
      open
      onClose={onClose}
      title={heading || (isEdit ? `Edit ${task.task_key}` : 'New task')}
      size="xl"
      fullscreenOnMobile
      closeOnBackdrop={false}
      footer={<>
        {step > 0
          ? <Button variant="ghost" onClick={() => goTo(step - 1)} disabled={busy}>← Back</Button>
          : <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>}
        {/* Editing: save from any step - no need to click through all five. */}
        {(isEdit || custom) && !isLast && (
          <Button variant="secondary" onClick={submit} loading={busy} disabled={blocked} title={blockedHint}>
            {custom ? saveLabel : 'Save changes'}
          </Button>
        )}
        {isLast
          ? <Button onClick={submit} loading={busy} disabled={blocked} title={blockedHint}>{saveLabel}</Button>
          : <Button onClick={next} disabled={busy}>Next →</Button>}
      </>}
    >
      <div className="ts-apply">
        <StepRail current={step} status={status} onGo={goTo} spec={spec} tx={tx} />

        <div className="ts-apply-pane" ref={paneRef}>
          <form onSubmit={(e) => { e.preventDefault(); isLast ? submit() : next() }} noValidate>
            {issues?.length > 0 && (
              <div className="alert danger text-sm" style={{ marginBottom: 'var(--space-4)' }}>
                <div className="grow">
                  <strong style={{ display: 'block', marginBottom: 4 }}>Problems found in this row:</strong>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {issues.map((x, i) => <li key={i}>{x.message}</li>)}
                  </ul>
                </div>
              </div>
            )}
            {blocked && isLast && (
              <div className="alert danger text-sm" style={{ marginBottom: 'var(--space-4)' }}>
                Some steps are not complete yet. Open the ones marked red on the left.
              </div>
            )}
            {!isLast ? (
              <TaskSpecEditor form={form} tx={tx} categories={categories}
                sections={[STEPS[step].section]} numbered={false} />
            ) : (
              <div className="ts-preview">
                {/* heads-up only: same / close title already used in this room */}
                <SimilarTasksNotice title={spec.title} roomId={spec.room_id}
                  excludeTaskId={isEdit ? (task.replicated_from || task.task_id) : undefined} />
                <div className="ts-preview-head">
                  <span className="mono ts-key-preview">{isEdit ? task.task_key : prefix ? `TSK-${prefix}-···` : 'TSK-···'}</span>
                  <div className="row-tight" style={{ flexWrap: 'wrap' }}>
                    <Badge variant={priorityVariant(spec.priority)}>{spec.priority}</Badge>
                    <Badge variant="neutral">{spec.estimated_time_minutes || '—'} min</Badge>
                    {categoryName && <Badge variant="neutral">{titleCase(categoryName)}</Badge>}
                  </div>
                </div>
                <h3 className="ts-preview-title">{spec.title || <span className="subtle">Untitled task</span>}</h3>
                <p className="ts-preview-desc">{spec.description || <span className="subtle">No description yet.</span>}</p>
                <div className="ts-aside-card">
                  <TaskSpecSummary tx={tx} spec={spec}
                    skillIds={[...form.options.derivedSkills.map((s) => s.item_id), ...spec.additional_skill_ids]} />
                </div>
              </div>
            )}
          </form>
        </div>
      </div>
    </Modal>
  )
}

export default TaskFormModal
