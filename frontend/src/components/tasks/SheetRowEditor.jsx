import React from 'react'
import TaskFormModal from './TaskFormModal'
import { EMPTY_SPEC } from './spec/useTaskSpec'
import { taskApi } from '../../api/tasks'
import { titleSimilarity, normalizeTitle, BLOCK_THRESHOLD } from '../../utils/similarity'

/**
 * Fix or tweak one uploaded sheet row in the SAME step-wise form as a manual
 * task (pre-filled from the row). Save re-checks it on the server
 * (POST /tasks/validate) plus the repeat rules and only hands back a row that
 * passes - nothing is created here.
 */

const toForm = (r) => {
  const s = r.spec || {}
  return {
    ...EMPTY_SPEC,
    category_id: s.category_id ? String(s.category_id) : '',
    agent_type_id: s.agent_type_id ?? null,
    collection_type_ids: s.collection_type_ids || [],
    domain_id: s.domain_id ?? null,
    room_id: s.room_id ?? null,
    object_ids: s.object_ids || [],
    operational_focus_id: s.operational_focus_id ?? null,
    parameters: { ...(s.parameters || {}) },
    priority: s.priority || 'P2',
    title: s.title ?? r.values.title ?? '',
    description: s.description ?? r.values.description ?? '',
    estimated_time_minutes: s.estimated_time_minutes ?? '',
  }
}

const SheetRowEditor = ({ row, others, categories, onCancel, onSaved }) => {
  const submit = async (payload) => {
    // 1) the same rules as a manual task
    const res = (await taskApi.validate([payload])).rows[0]
    if (!res.valid) throw { errors: res.errors }
    // 2) never a repeat: not of another row, not of an existing task
    const twin = others.find((o) => o.room_id === payload.room_id && normalizeTitle(o.title)
      && (normalizeTitle(o.title) === normalizeTitle(payload.title) || titleSimilarity(o.title, payload.title) >= BLOCK_THRESHOLD))
    if (twin) {
      const same = normalizeTitle(twin.title) === normalizeTitle(payload.title)
      throw { errors: [{ field: 'title', message: same
        ? `Same title as row ${twin.row_number} in this room - change one of them.`
        : `Too close (${Math.round(titleSimilarity(twin.title, payload.title) * 100)}% alike) to row ${twin.row_number} in this room - change one of them.` }] }
    }
    const matches = (await taskApi.similar([{ title: payload.title.slice(0, 500), room_id: payload.room_id }]))[0]?.matches || []
    const blocked = matches.find((m) => m.blocked)
    if (blocked) {
      throw { errors: [{ field: 'title', message: blocked.exact
        ? `${blocked.task_key} already has this title in this room - change the title.`
        : `Too close to ${blocked.task_key} "${blocked.title}" (${Math.round(blocked.score * 100)}% alike, same room) - change the title.` }] }
    }
    onSaved({ ...row, spec: payload, errors: [], similar: matches, same_as_row: null, valid: true, edited: true })
  }

  return (
    <TaskFormModal
      categories={categories}
      initialSpec={toForm(row)}
      heading={`Edit row ${row.row_number}`}
      submitLabel="Save row"
      issues={row.valid ? [] : row.errors}
      onSubmitSpec={submit}
      onClose={onCancel}
      onSaved={() => {}}
    />
  )
}

export default SheetRowEditor
