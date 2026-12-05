import React, { useEffect, useRef, useState } from 'react'
import { Card, CardHeader, CardBody, CardFooter } from '../common/Card'
import Button from '../common/Button'
import Input from '../common/Input'
import { IconPencil } from '../common/Icons'
import { taxonomyApi } from '../../api/taxonomy'
import { useTaxonomySave } from './shared'

const ABS_MIN = 1
const ABS_MAX = 480

/** Estimated-time bounds for every task. Read-only until "Edit" is clicked;
 *  editable by anyone who can manage the taxonomy - admins and super admins
 *  (the API enforces the same rule). */
const TimeLimitsCard = ({ tx, canManage }) => {
  const { min, max } = tx.taskTime
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ min: String(min), max: String(max) })
  const [error, setError] = useState(null)
  const [save, saving] = useTaxonomySave()
  const minRef = useRef(null)
  const dirty = Number(form.min) !== min || Number(form.max) !== max

  useEffect(() => { if (editing) minRef.current?.focus() }, [editing])

  const startEdit = () => {
    setForm({ min: String(min), max: String(max) })
    setError(null)
    setEditing(true)
  }
  const cancel = () => { setEditing(false); setError(null) }

  const submit = async (e) => {
    e?.preventDefault()
    const lo = Number(form.min)
    const hi = Number(form.max)
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) return setError('Whole minutes only.')
    if (lo < ABS_MIN || hi > ABS_MAX) return setError(`Must stay within ${ABS_MIN}–${ABS_MAX} minutes.`)
    if (lo >= hi) return setError('Minimum must be less than maximum.')
    setError(null)
    const ok = await save(() => taxonomyApi.setTaskTime({ min: lo, max: hi }), 'Task time limits updated.')
    if (ok) setEditing(false)
  }

  return (
    <Card>
      <CardHeader
        title="Estimated task time"
        subtitle="Every task's estimated duration must fall inside this range — manual, sheet and AI alike."
        actions={!canManage
          ? <span className="tx-lock">🔒 View only</span>
          : !editing && (
            <Button size="sm" variant="secondary" leftIcon={<IconPencil width={14} height={14} />} onClick={startEdit}>
              Edit
            </Button>
          )}
      />
      <CardBody>
        {editing ? (
          <form id="time-limits-form" onSubmit={submit} onKeyDown={(e) => e.key === 'Escape' && cancel()}
            className="row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <Input ref={minRef} label="Minimum (minutes)" type="number" min={ABS_MIN} max={ABS_MAX} value={form.min}
              onChange={(e) => { setForm((f) => ({ ...f, min: e.target.value })); setError(null) }} style={{ width: 140 }} />
            <Input label="Maximum (minutes)" type="number" min={ABS_MIN} max={ABS_MAX} value={form.max}
              onChange={(e) => { setForm((f) => ({ ...f, max: e.target.value })); setError(null) }} style={{ width: 140 }} />
          </form>
        ) : (
          <div className="tx-time-value">{min}–{max} <small>minutes</small></div>
        )}
        {error && <div className="alert danger" style={{ marginTop: 'var(--space-4)' }}>{error}</div>}
      </CardBody>
      {editing && (
        <CardFooter>
          <Button variant="ghost" onClick={cancel} disabled={saving}>Cancel</Button>
          <Button type="submit" form="time-limits-form" loading={saving} disabled={!dirty}>Save</Button>
        </CardFooter>
      )}
    </Card>
  )
}

export default TimeLimitsCard
