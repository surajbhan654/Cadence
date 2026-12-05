import { useCallback, useMemo, useState } from 'react'

/**
 * State + rules for editing a task spec (PRD-EAI-2026-V2). Mirrors
 * backend/app/services/task_rules.py so the form only ever offers valid
 * combinations, and cascades changes the way a person would expect:
 *   agent        -> drops collection types it doesn't support + parameters
 *                   that stop applying
 *   domain       -> clears a room / focus not in the new domain
 *   room         -> drops objects not found in it
 * Server-side validation still runs on submit (setServerErrors maps its
 * field-level errors back onto the form).
 */

export const EMPTY_SPEC = {
  category_id: '',
  agent_type_id: null,
  collection_type_ids: [],
  domain_id: null,
  room_id: null,
  object_ids: [],
  operational_focus_id: null,
  parameters: {},
  additional_skill_ids: [],
  priority: 'P2',
  title: '',
  description: '',
  task_script: '',
  estimated_time_minutes: 5,
  specs: {},
}

/** Existing task -> form state. Derived skills are split back out so only
 *  the author's extras show as "additional". */
export const specFromTask = (task, tx) => {
  const derived = new Set(tx.requiredSkills(task.collection_type_ids || [], task.agent_type_id).map((s) => s.item_id))
  return {
    category_id: String(task.category_id ?? ''),
    agent_type_id: task.agent_type_id ?? null,
    collection_type_ids: task.collection_type_ids || [],
    domain_id: task.domain_id ?? null,
    room_id: task.room_id ?? null,
    object_ids: task.object_ids || [],
    operational_focus_id: task.operational_focus_id ?? null,
    parameters: { ...(task.parameters || {}) },
    additional_skill_ids: (task.required_skill_ids || []).filter((id) => !derived.has(id)),
    priority: task.priority || 'P2',
    title: task.title || '',
    description: task.description || '',
    task_script: task.task_script || '',
    estimated_time_minutes: task.estimated_time_minutes ?? 5,
    specs: task.specs || {},
  }
}

const nameOf = (tx, id) => tx.item(id)?.name ?? `#${id}`

/** Enforce every cross-field rule; returns [nextState, notes[]] where notes
 *  explain anything that was removed as a consequence. */
export const cascade = (s, tx) => {
  const notes = []
  const next = { ...s }

  if (next.agent_type_id) {
    const kept = next.collection_type_ids.filter((c) => tx.isPairAllowed(c, next.agent_type_id))
    const dropped = next.collection_type_ids.filter((c) => !kept.includes(c))
    if (dropped.length) {
      notes.push(`${dropped.map((d) => nameOf(tx, d)).join(', ')} isn't supported for ${nameOf(tx, next.agent_type_id)} — removed.`)
      next.collection_type_ids = kept
    }
  }

  if (next.room_id && (!next.domain_id || !tx.childIds('domain_room', next.domain_id).has(next.room_id))) {
    next.room_id = null
  }
  if (next.operational_focus_id && (!next.domain_id || !tx.childIds('domain_focus', next.domain_id).has(next.operational_focus_id))) {
    next.operational_focus_id = null
  }
  const roomObjects = next.room_id ? tx.childIds('room_object', next.room_id) : new Set()
  const keptObjects = next.object_ids.filter((o) => roomObjects.has(o))
  if (keptObjects.length !== next.object_ids.length) next.object_ids = keptObjects

  const applicable = new Set(next.agent_type_id ? tx.applicableParameterKinds(next.agent_type_id, next.collection_type_ids) : [])
  const params = {}
  const droppedKinds = []
  for (const [kind, id] of Object.entries(next.parameters)) {
    if (applicable.has(kind)) params[kind] = id
    else droppedKinds.push(tx.kind(kind)?.label ?? kind)
  }
  if (droppedKinds.length) {
    notes.push(`${droppedKinds.join(', ')} no longer appl${droppedKinds.length > 1 ? 'y' : 'ies'} — cleared.`)
    next.parameters = params
  }
  return [next, notes]
}

/** Client-side mirror of validate_spec - same field names as the server. */
export const validateSpec = (s, tx) => {
  const e = {}
  if (!s.category_id) e.category_id = 'Pick a category.'
  if (!s.agent_type_id) e.agent_type_id = 'Pick who (or what) performs the task.'
  if (!s.collection_type_ids.length) e.collection_type_ids = 'Pick at least one collection type.'
  if (!s.domain_id) e.domain_id = 'Pick a domain.'
  if (!s.room_id) e.room_id = 'Pick a room.'
  if (!s.operational_focus_id) e.operational_focus_id = 'Pick an operational focus.'
  if (!s.title.trim()) e.title = 'Title is required.'
  if (!s.description.trim()) e.description = 'Description is required.'
  const m = Number(s.estimated_time_minutes)
  const { min, max } = tx.taskTime
  if (!Number.isInteger(m) || m < min || m > max) e.estimated_time_minutes = `Between ${min} and ${max} minutes.`
  return e
}

export const toPayload = (s) => ({
  category_id: Number(s.category_id),
  agent_type_id: s.agent_type_id,
  collection_type_ids: s.collection_type_ids,
  domain_id: s.domain_id,
  room_id: s.room_id,
  object_ids: s.object_ids,
  operational_focus_id: s.operational_focus_id,
  parameters: s.parameters,
  additional_skill_ids: s.additional_skill_ids,
  priority: s.priority,
  title: s.title.trim(),
  description: s.description.trim(),
  task_script: s.task_script?.trim() ? s.task_script.trim() : null,
  estimated_time_minutes: Number(s.estimated_time_minutes),
  specs: s.specs || {},
})

export const useTaskSpec = (tx, initial) => {
  const [spec, setSpec] = useState(() => ({ ...EMPTY_SPEC, ...(initial || {}) }))
  const [errors, setErrors] = useState({})
  const [notes, setNotes] = useState([])

  /** Patch fields, cascade the rules, and clear errors on what changed. */
  const update = useCallback((patch) => {
    const [next, cascadeNotes] = cascade({ ...spec, ...patch }, tx)
    setSpec(next)
    setNotes(cascadeNotes)
    setErrors((prev) => {
      const n = { ...prev }
      for (const k of Object.keys(patch)) {
        delete n[k]
        if (k === 'parameters') Object.keys(n).filter((f) => f.startsWith('parameters.')).forEach((f) => delete n[f])
      }
      return n
    })
  }, [spec, tx])

  const setParameter = useCallback((kind, id) => {
    setSpec((prev) => {
      const parameters = { ...prev.parameters }
      if (id == null) delete parameters[kind]
      else parameters[kind] = id
      return { ...prev, parameters }
    })
    setErrors((prev) => { const n = { ...prev }; delete n[`parameters.${kind}`]; return n })
  }, [])

  const validate = useCallback(() => {
    const e = validateSpec(spec, tx)
    setErrors(e)
    return Object.keys(e).length === 0
  }, [spec, tx])

  /** Validate only `fields` (one step of a stepped form); other fields'
   *  errors are left as they are. */
  const validateFields = useCallback((fields) => {
    const all = validateSpec(spec, tx)
    setErrors((prev) => {
      const next = { ...prev }
      for (const f of fields) {
        if (all[f]) next[f] = all[f]
        else delete next[f]
      }
      return next
    })
    return fields.every((f) => !all[f])
  }, [spec, tx])

  /** Map a {errors:[{field, message}]} API response onto the form. */
  const setServerErrors = useCallback((list) => {
    const e = {}
    for (const { field, message } of list || []) if (field && !e[field]) e[field] = message
    setErrors(e)
  }, [])

  const options = useMemo(() => {
    const agentId = spec.agent_type_id
    const focusOptions = spec.domain_id ? tx.children('domain_focus', spec.domain_id) : []
    const suggestedFocus = new Set()
    for (const o of spec.object_ids) for (const f of tx.childIds('object_focus', o)) suggestedFocus.add(f)
    return {
      agents: tx.items('agent_type'),
      collections: tx.items('collection_type').map((c) => ({
        ...c,
        disabledReason: agentId && !tx.isPairAllowed(c.item_id, agentId)
          ? `Not supported for ${nameOf(tx, agentId)}` : null,
      })),
      domains: tx.items('domain'),
      rooms: spec.domain_id ? tx.children('domain_room', spec.domain_id) : [],
      objects: spec.room_id ? tx.children('room_object', spec.room_id) : [],
      focus: focusOptions,
      suggestedFocus,
      parameterKinds: agentId ? tx.applicableParameterKinds(agentId, spec.collection_type_ids) : [],
      derivedSkills: agentId ? tx.requiredSkills(spec.collection_type_ids, agentId) : [],
      skills: tx.items('skill'),
    }
  }, [spec, tx])

  return { spec, update, setParameter, errors, setServerErrors, validate, validateFields, notes, options, setSpec }
}
