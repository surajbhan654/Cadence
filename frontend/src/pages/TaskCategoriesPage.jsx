import React, { useState } from 'react'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Table from '../components/common/Table'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import Textarea from '../components/common/Textarea'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import { useApi } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { taskCategoryApi } from '../api/taskCategories'
import { PERMS } from '../utils/permissions'
import { titleCase } from '../utils/format'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'

/** Task categories - shown as the "Categories" tab of Task Taxonomy (embedded). */
const TaskCategoriesPage = ({ embedded = false }) => {
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const toast = useToast()

  const { data, loading, error, refetch } = useApi(() => taskCategoryApi.list({ limit: 200 }), [])
  const rows = data ?? []

  const columns = [
    { key: 'id', header: 'ID', defaultHidden: true, width: 70, render: (c) => <span className="mono">#{c.task_category_id}</span> },
    { key: 'name', header: 'Name', render: (c) => <strong>{titleCase(c.name)}</strong> },
    { key: 'description', header: 'Description', defaultHidden: true, render: (c) => c.description },
    { key: 'active', header: 'Status', width: 120, render: (c) =>
      c.is_active ? <Badge variant="success" dot>Active</Badge> : <Badge variant="danger" dot>Inactive</Badge> },
    {
      key: 'actions', header: '', align: 'right', width: 100,
      render: (c) => (
        <PermissionGate permission={PERMS.CATS_UPDATE}>
          <Button size="sm" variant="secondary" onClick={() => setEditing(c)}>Edit</Button>
        </PermissionGate>
      ),
    },
  ]

  return (
    <>
      {embedded ? (
        <div className="tx-cat-bar">
          <span className="subtle text-sm">Buckets used to group tasks for assignment and reporting.</span>
          <PermissionGate permission={PERMS.CATS_CREATE}>
            <Button size="sm" onClick={() => setCreating(true)}>+ New category</Button>
          </PermissionGate>
        </div>
      ) : (
        <PageHeader
          title="Task categories"
          description="Buckets used to group tasks for assignment and reporting."
          actions={
            <PermissionGate permission={PERMS.CATS_CREATE}>
              <Button onClick={() => setCreating(true)}>+ New category</Button>
            </PermissionGate>
          }
        />
      )}

      <Table
        tableId="task-categories"
        columns={columns}
        rows={rows}
        rowKey="task_category_id"
        loading={loading}
        error={error}
        onRetry={refetch}
        emptyTitle="No categories yet"
        emptyDescription="Create your first category to start grouping tasks."
        emptyIcon="🏷️"
      />

      {creating && (
        <CategoryFormModal
          mode="create"
          onClose={() => setCreating(false)}
          onSaved={() => { setCreating(false); refetch() }}
          toast={toast}
        />
      )}
      {editing && (
        <CategoryFormModal
          mode="edit"
          category={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refetch() }}
          toast={toast}
        />
      )}
    </>
  )
}

const CategoryFormModal = ({ mode, category, onClose, onSaved, toast }) => {
  const [form, setForm] = useState({
    name: category?.name ?? '',
    description: category?.description ?? '',
    is_active: category?.is_active ?? true,
  })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const validate = () => {
    const e = {}
    if (!form.name || form.name.length < 2 || form.name.length > 100) e.name = '2–100 chars.'
    if (!form.description.trim()) e.description = 'Required.'
    setErrors(e); return Object.keys(e).length === 0
  }

  const submit = async (e) => {
    e.preventDefault()
    log.form(`Category ${mode} submit`)
    if (!validate()) return
    setBusy(true)
    try {
      if (mode === 'create') {
        await taskCategoryApi.create({ name: form.name, description: form.description })
        toast.success(`Category "${form.name}" created.`)
      } else {
        await taskCategoryApi.update(category.task_category_id, {
          name: form.name, description: form.description, is_active: form.is_active,
        })
        toast.success(`Category "${form.name}" updated.`)
      }
      onSaved()
    } catch (e2) {
      const parsed = parseApiError(e2)
      if (parsed.field) setErrors({ [parsed.field]: parsed.message })
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not save category')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose}
      title={mode === 'create' ? 'New category' : `Edit "${titleCase(category?.name)}"`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>{mode === 'create' ? 'Create category' : 'Save changes'}</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <Input label="Name" required maxLength={100} value={form.name}
          onChange={(e) => set('name', e.target.value)} error={errors.name} />
        <Textarea label="Description" required rows={4} value={form.description}
          onChange={(e) => set('description', e.target.value)} error={errors.description} />
        {mode === 'edit' && (
          <label className="row-tight">
            <input type="checkbox" checked={form.is_active}
              onChange={(e) => set('is_active', e.target.checked)} />
            <span>Active</span>
          </label>
        )}
      </form>
    </Modal>
  )
}

export default TaskCategoriesPage
