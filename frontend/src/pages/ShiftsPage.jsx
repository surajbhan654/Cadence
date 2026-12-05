import React, { useState } from 'react'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import Textarea from '../components/common/Textarea'
import Table from '../components/common/Table'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import { useApi } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { shiftApi } from '../api/shifts'
import { PERMS } from '../utils/permissions'
import { formatTime, headingCase } from '../utils/format'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'

const ShiftsPage = () => {
  const [creating, setCreating] = useState(false)
  const [editing, setEditing]   = useState(null)
  const toast = useToast()

  const { data, loading, error, refetch } = useApi(() => shiftApi.list(), [])
  const rows = data ?? []
  const [toggling, setToggling] = useState(null)
  // shifts are never deleted - just switched off (people on them keep them)
  const toggleActive = async (s) => {
    setToggling(s.shift_id)
    try {
      await shiftApi.update(s.shift_id, { is_active: !s.is_active })
      toast.success(`${headingCase(s.name)} shift ${s.is_active ? 'deactivated' : 'activated'}.`)
      refetch()
    } catch (e) {
      toast.error(parseApiError(e).message, 'Could not update shift')
    } finally { setToggling(null) }
  }

  const columns = [
    { key: 'name', header: 'Shift', render: (s) => <strong>{headingCase(s.name)}</strong>, width: 140 },
    { key: 'start', header: 'Starts', width: 110, render: (s) => formatTime(s.start_time) },
    { key: 'end',   header: 'Ends',   width: 110, render: (s) => formatTime(s.end_time) },
    { key: 'description', header: 'Description', defaultHidden: true, render: (s) => s.description },
    {
      key: 'active', header: 'Status', width: 110, render: (s) =>
        s.is_active ? <Badge variant="success" dot>Active</Badge> : <Badge variant="neutral" dot>Inactive</Badge>,
    },
    {
      key: 'actions', header: 'Actions', align: 'right', width: 210, defaultHidden: true,
      render: (s) => (
        <PermissionGate permission={PERMS.SHIFTS_UPDATE}>
          <div className="row-tight" style={{ justifyContent: 'flex-end' }}>
            <Button size="sm" variant="ghost" loading={toggling === s.shift_id} onClick={() => toggleActive(s)}>
              {s.is_active ? 'Deactivate' : 'Activate'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>Edit</Button>
          </div>
        </PermissionGate>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="Shifts"
        description="Working windows. Tasks and assignments reference these."
        actions={
          <PermissionGate permission={PERMS.SHIFTS_CREATE}>
            <Button onClick={() => setCreating(true)}>+ New shift</Button>
          </PermissionGate>
        }
      />

      <Table
        tableId="shifts"
        columns={columns}
        rows={rows}
        rowKey="shift_id"
        loading={loading}
        error={error}
        onRetry={refetch}
        emptyTitle="No shifts configured"
        emptyDescription="Add your first working window to start."
        emptyIcon="🕒"
      />

      {creating && (
        <ShiftFormModal
          mode="create"
          onClose={() => setCreating(false)}
          onSaved={() => { setCreating(false); refetch() }}
          toast={toast}
        />
      )}
      {editing && (
        <ShiftFormModal
          mode="edit"
          shift={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refetch() }}
          toast={toast}
        />
      )}
    </>
  )
}

const ShiftFormModal = ({ mode, shift, onClose, onSaved, toast }) => {
  const [form, setForm] = useState(() => ({
    name:        shift?.name        ?? '',
    start_time:  shift?.start_time?.slice(0, 5) ?? '09:00',
    end_time:    shift?.end_time?.slice(0, 5)   ?? '17:00',
    description: shift?.description ?? '',
    is_active:   shift?.is_active   ?? true,
  }))
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const validate = () => {
    const e = {}
    const name = form.name.trim().replace(/\s+/g, ' ')
    if (name.length < 2 || name.length > 50) e.name = 'Give it a name (2–50 characters).'
    if (!form.start_time) e.start_time = 'Required.'
    if (!form.end_time)   e.end_time   = 'Required.'
    if (form.start_time && form.end_time && form.start_time === form.end_time)
      e.end_time = 'Must differ from start time.'
    if (!form.description || form.description.length < 1 || form.description.length > 500)
      e.description = '1–500 characters.'
    setErrors(e); return Object.keys(e).length === 0
  }

  const submit = async (e) => {
    e.preventDefault()
    log.form(`Shift ${mode} submit`, form)
    if (!validate()) return
    setBusy(true)
    try {
      if (mode === 'create') {
        await shiftApi.create({
          name: form.name.trim().replace(/\s+/g, ' '),
          start_time: form.start_time + ':00',
          end_time: form.end_time + ':00',
          description: form.description,
        })
        toast.success(`${form.name.trim()} shift created.`)
      } else {
        await shiftApi.update(shift.shift_id, {
          name: form.name.trim().replace(/\s+/g, ' '),
          start_time: form.start_time + ':00',
          end_time: form.end_time + ':00',
          description: form.description,
          is_active: form.is_active,
        })
        toast.success(`${form.name.trim()} shift updated.`)
      }
      onSaved()
    } catch (e2) {
      const parsed = parseApiError(e2)
      if (parsed.field) setErrors({ [parsed.field]: parsed.message })
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not save shift')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose}
      title={mode === 'create' ? 'New shift' : `Edit ${headingCase(shift?.name)} shift`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>{mode === 'create' ? 'Create shift' : 'Save changes'}</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <Input label="Name" required maxLength={50} value={form.name} placeholder="e.g. General, Weekend"
          onChange={(e) => set('name', e.target.value)} error={errors.name} />
        <div className="grid cols-2">
          <Input label="Start time" type="time" required
            value={form.start_time} onChange={(e) => set('start_time', e.target.value)}
            error={errors.start_time} />
          <Input label="End time" type="time" required
            value={form.end_time} onChange={(e) => set('end_time', e.target.value)}
            error={errors.end_time} />
        </div>
        <Textarea label="Description" required
          value={form.description} onChange={(e) => set('description', e.target.value)}
          error={errors.description} maxLength={500} rows={4}
        />
        {mode === 'edit' && (
          <div className="col" style={{ gap: 4 }}>
            <label className="row-tight" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={form.is_active}
                onChange={(e) => set('is_active', e.target.checked)} />
              <span>Active</span>
            </label>
            <span className="field-hint">Inactive shifts stay on the people who have them but can't be given to anyone new.</span>
          </div>
        )}
      </form>
    </Modal>
  )
}

export default ShiftsPage
