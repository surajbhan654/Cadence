import React, { useState } from 'react'
import { Card, CardHeader } from '../common/Card'
import Badge from '../common/Badge'
import Button from '../common/Button'
import Modal from '../common/Modal'
import Input from '../common/Input'
import Textarea from '../common/Textarea'
import { taxonomyApi } from '../../api/taxonomy'
import { useTaxonomySave } from './shared'
import { useConfirm } from '../../context/ConfirmContext'
import { IconPencil, IconTrash, IconUndo } from '../common/Icons'

/** Small icon-only action; the label shows as a tooltip and is read out. */
const IconAction = ({ label, danger, children, ...rest }) => (
  <button type="button" className={`tx-icon-btn${danger ? ' danger' : ''}`} title={label} aria-label={label} {...rest}>
    {children}
  </button>
)

// Same rule the server uses when no code is sent (crud/taxonomy.py::_slugify).
const codeFrom = (name) => (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80)

// Structured extras per kind, stored in the item's `meta` JSON.
const META_FIELDS = {
  domain: [
    { key: 'key_prefix', label: 'Task key prefix', hint: '2–5 capital letters, e.g. RES → TSK-RES-001', type: 'text',
      validate: (v) => (/^[A-Z]{2,5}$/.test(v || '') ? null : '2–5 capital letters.'), required: true },
  ],
  age_group: [
    { key: 'min_age', label: 'Min age', type: 'number' },
    { key: 'max_age', label: 'Max age', type: 'number', hint: 'Leave blank for no upper limit.' },
  ],
  lighting: [
    { key: 'lux_min', label: 'Min lux', type: 'number' },
    { key: 'lux_max', label: 'Max lux', type: 'number' },
  ],
}

/**
 * List + add/edit/deactivate for one taxonomy kind.
 *   <ItemManager tx={tx} kind="room" canManage={...} />
 */
const ItemManager = ({ tx, kind, canManage, title, subtitle, compact = false, children }) => {
  const info = tx.kind(kind)
  const all = tx.items(kind, { includeInactive: true })
  const items = all.filter((i) => i.is_active)
  const removed = all.filter((i) => !i.is_active)
  const [editing, setEditing] = useState(null) // item | 'new' | null
  const [showRemoved, setShowRemoved] = useState(false)
  const [save, saving] = useTaxonomySave()
  const confirm = useConfirm()
  const kindName = info.label.split(' / ')[0].toLowerCase()

  // Remove = switch off (never delete): tasks that already use it keep it,
  // it just can't be picked for new ones. Restore brings it straight back.
  const setActive = (it, is_active) => save(
    () => taxonomyApi.updateItem(it.item_id, { is_active }),
    `${it.name} ${is_active ? 'restored' : 'removed'}.`,
  )
  const remove = async (it) => {
    const ok = await confirm({
      title: `Remove ${it.name}?`,
      message: `Are you sure you want to remove this ${kindName}? It can no longer be picked for new tasks. Tasks that already use it keep it, and you can restore it any time.`,
      confirmLabel: 'Remove',
    })
    if (ok) setActive(it, false)
  }
  const deleteForever = async (it) => {
    const ok = await confirm({
      title: `Delete ${it.name} permanently?`,
      message: `Are you sure you want to delete this ${kindName}? It will be gone for good, along with every rule that mentions it. This can't be undone.`,
      confirmLabel: 'Delete permanently',
    })
    if (ok) save(() => taxonomyApi.deleteItem(it.item_id), `${it.name} deleted permanently.`)
  }

  const row = (it) => (
    <div key={it.item_id} className={`tx-item${it.is_active ? '' : ' inactive'}`}>
      <div className="body">
        <div className="name">
          {it.name}
          {it.meta?.key_prefix && <Badge variant="primary">{it.meta.key_prefix}</Badge>}
        </div>
        {/* compact lists (parameter values) show just the name */}
        {!compact && (it.description
          ? <div className="desc">{it.description}</div>
          : <div className="code">{it.code}</div>)}
      </div>
      {canManage && (it.is_active ? (
        <div className="tx-item-actions">
          <IconAction label={`Edit ${it.name}`} onClick={() => setEditing(it)}><IconPencil width={16} height={16} /></IconAction>
          <IconAction label={`Remove ${it.name}`} danger disabled={saving} onClick={() => remove(it)}>
            <IconTrash width={16} height={16} />
          </IconAction>
        </div>
      ) : (
        <div className="tx-item-actions">
          <IconAction label={`Restore ${it.name}`} disabled={saving} onClick={() => setActive(it, true)}>
            <IconUndo width={16} height={16} />
          </IconAction>
          <IconAction label={`Delete ${it.name} permanently`} danger disabled={saving}
            onClick={() => deleteForever(it)}>
            <IconTrash width={16} height={16} />
          </IconAction>
        </div>
      ))}
    </div>
  )

  return (
    <Card>
      <CardHeader
        title={<>{title || info.label} <span className="subtle text-sm">· {items.length}</span></>}
        subtitle={subtitle}
        actions={canManage && (
          <Button size="sm" variant="secondary" onClick={() => setEditing('new')}>+ Add</Button>
        )}
      />
      <div className={`tx-items${compact ? ' compact' : ' tx-scroll'}`}>
        {items.length === 0 && <div className="tx-item subtle text-sm">None yet.</div>}
        {items.map(row)}
        {removed.length > 0 && (
          <>
            <button type="button" className="tx-removed-toggle" onClick={() => setShowRemoved((v) => !v)}
              aria-expanded={showRemoved}>
              {showRemoved ? 'Hide' : 'Show'} removed ({removed.length})
            </button>
            {showRemoved && removed.map(row)}
          </>
        )}
      </div>
      {children}
      {editing && (
        <ItemFormModal
          kind={kind}
          label={info.label}
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  )
}

const ItemFormModal = ({ kind, label, item, onClose }) => {
  const isNew = !item
  const metaFields = META_FIELDS[kind] || []
  const [form, setForm] = useState({
    name: item?.name ?? '',
    code: '',
    description: item?.description ?? '',
    is_active: item?.is_active ?? true,
    meta: { ...(item?.meta || {}) },
  })
  const [errors, setErrors] = useState({})
  const [save, saving] = useTaxonomySave()
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // New items: the code follows the name until someone types their own
  // (clearing it makes it follow the name again). Saved codes never change.
  const [codeEdited, setCodeEdited] = useState(false)
  const setName = (v) => setForm((f) => ({ ...f, name: v, ...(isNew && !codeEdited ? { code: codeFrom(v) } : {}) }))
  const setCode = (v) => {
    const code = v.toLowerCase().replace(/[^a-z0-9_]+/g, '_')
    setCodeEdited(code !== '')
    setForm((f) => ({ ...f, code: code || codeFrom(f.name) }))
  }
  const setMeta = (k, v) => setForm((f) => ({ ...f, meta: { ...f.meta, [k]: v } }))

  const validate = () => {
    const e = {}
    if (!form.name.trim()) e.name = 'Required.'
    if (form.code && !/^[a-z0-9]+(_[a-z0-9]+)*$/.test(form.code)) e.code = 'lowercase_with_underscores only.'
    for (const f of metaFields) {
      const v = form.meta[f.key]
      if (f.required && (v === undefined || v === '')) e[`meta.${f.key}`] = 'Required.'
      else if (f.validate) {
        const msg = f.validate(v)
        if (msg) e[`meta.${f.key}`] = msg
      }
    }
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const submit = async (ev) => {
    ev?.preventDefault()
    if (!validate()) return
    const meta = {}
    for (const [k, v] of Object.entries(form.meta)) {
      const def = metaFields.find((f) => f.key === k)
      meta[k] = def?.type === 'number' ? (v === '' || v === null || v === undefined ? null : Number(v)) : v
    }
    const ok = isNew
      ? await save(() => taxonomyApi.createItem({
          kind, name: form.name.trim(), description: form.description.trim(),
          ...(form.code ? { code: form.code } : {}), meta,
        }), `${label} "${form.name.trim()}" added.`)
      : await save(() => taxonomyApi.updateItem(item.item_id, {
          name: form.name.trim(), description: form.description.trim(), is_active: form.is_active, meta,
        }), `${label} "${form.name.trim()}" updated.`)
    if (ok) onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? `Add ${label.toLowerCase()}` : `Edit ${item.name}`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button onClick={submit} loading={saving}>{isNew ? 'Add' : 'Save changes'}</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <Input label="Name" required maxLength={120} value={form.name}
          onChange={(e) => setName(e.target.value)} error={errors.name} />
        {isNew ? (
          <Input label="Code" maxLength={80} value={form.code} placeholder="Filled in from the name"
            hint={codeEdited ? "Your own code. Clear it to use the name again. Can't be changed later."
              : "Filled in from the name - change it if you need to. Can't be changed later."}
            onChange={(e) => setCode(e.target.value)} error={errors.code} />
        ) : (
          <Input label="Code" value={item.code} disabled hint="Codes are permanent so existing tasks and sheets keep working." />
        )}
        <Textarea label="Description" rows={3} maxLength={2000} value={form.description}
          onChange={(e) => set('description', e.target.value)} />
        {metaFields.length > 0 && (
          <div className={metaFields.length > 1 ? "grid cols-2" : undefined}>
            {metaFields.map((f) => (
              <Input key={f.key} label={f.label} hint={f.hint} type={f.type} required={f.required}
                value={form.meta[f.key] ?? ''}
                onChange={(e) => setMeta(f.key, f.key === 'key_prefix' ? e.target.value.toUpperCase() : e.target.value)}
                error={errors[`meta.${f.key}`]} />
            ))}
          </div>
        )}
        {!isNew && (
          <div className="tx-check">
            <label>
              <input type="checkbox" checked={form.is_active} aria-describedby="tx-active-hint"
                onChange={(e) => set('is_active', e.target.checked)} />
              <span>Active</span>
            </label>
            <div id="tx-active-hint" className="field-hint">
              Inactive values stay on existing tasks but can't be picked for new ones.
            </div>
          </div>
        )}
      </form>
    </Modal>
  )
}

export default ItemManager
