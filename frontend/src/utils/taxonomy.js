/**
 * Pure helpers over the GET /taxonomy bundle. buildTaxonomyIndex() turns
 * the flat payload into lookups every task form / admin screen needs, so
 * nothing re-scans the arrays on each render.
 *
 * Rules mirrored from the backend (app/core/taxonomy.py + sql seed):
 *  - collection_agent link present = that collection type is allowed for
 *    that agent.
 *  - a parameter kind (gender, lighting, ...) applies to a task when its
 *    agent OR any of its collection types is in applicability[kind].
 *  - required skills = union of skill_requirements over the task's
 *    (collection type, agent) pairs.
 */

const byOrder = (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)

export const buildTaxonomyIndex = (bundle) => {
  const byId = new Map()
  const kinds = new Map()
  for (const k of bundle.kinds) kinds.set(k.kind, { ...k, items: [] })
  for (const item of bundle.items) {
    byId.set(item.item_id, item)
    kinds.get(item.kind)?.items.push(item)
  }
  for (const k of kinds.values()) k.items.sort(byOrder)

  const down = new Map() // `${relation}:${parentId}` -> Map(childId -> meta)
  const up = new Map()   // `${relation}:${childId}`  -> Set(parentId)
  for (const l of bundle.links) {
    const dk = `${l.relation}:${l.parent_id}`
    if (!down.has(dk)) down.set(dk, new Map())
    down.get(dk).set(l.child_id, l.meta || {})
    const uk = `${l.relation}:${l.child_id}`
    if (!up.has(uk)) up.set(uk, new Set())
    up.get(uk).add(l.parent_id)
  }

  const applicability = new Map(
    Object.entries(bundle.applicability).map(([kind, ids]) => [kind, new Set(ids)]),
  )

  const skillReqs = new Map() // `${ct}:${agent}` -> Set(skillId)
  for (const s of bundle.skill_requirements) {
    const key = `${s.collection_type_id}:${s.agent_type_id}`
    if (!skillReqs.has(key)) skillReqs.set(key, new Set())
    skillReqs.get(key).add(s.skill_id)
  }

  const active = (items, includeInactive) => (includeInactive ? items : items.filter((i) => i.is_active))
  const idsToItems = (ids, includeInactive) =>
    active([...ids].map((id) => byId.get(id)).filter(Boolean), includeInactive).sort(byOrder)

  return {
    version: bundle.version,
    raw: bundle,
    taskTime: bundle.task_time,
    kindList: bundle.kinds,
    kind: (kind) => kinds.get(kind),
    item: (id) => byId.get(id),
    items: (kind, { includeInactive = false } = {}) => active(kinds.get(kind)?.items ?? [], includeInactive),

    children: (relation, parentId, opts = {}) =>
      idsToItems(down.get(`${relation}:${parentId}`)?.keys() ?? [], opts.includeInactive),
    childIds: (relation, parentId) => new Set(down.get(`${relation}:${parentId}`)?.keys() ?? []),
    parents: (relation, childId, opts = {}) =>
      idsToItems(up.get(`${relation}:${childId}`) ?? [], opts.includeInactive),
    linkMeta: (relation, parentId, childId) => down.get(`${relation}:${parentId}`)?.get(childId),
    /** children of several parents, deduplicated (e.g. objects in any selected room) */
    childrenOfAny: (relation, parentIds, opts = {}) => {
      const ids = new Set()
      for (const p of parentIds) for (const c of down.get(`${relation}:${p}`)?.keys() ?? []) ids.add(c)
      return idsToItems(ids, opts.includeInactive)
    },

    isPairAllowed: (collectionTypeId, agentTypeId) =>
      !!down.get(`collection_agent:${collectionTypeId}`)?.has(agentTypeId),

    applicabilityTargets: (kind) => applicability.get(kind) ?? new Set(),
    /** parameter kinds that apply to this agent + collection types */
    applicableParameterKinds: (agentTypeId, collectionTypeIds = []) =>
      bundle.kinds
        .filter((k) => k.is_parameter)
        .filter((k) => {
          const targets = applicability.get(k.kind)
          if (!targets) return false
          return targets.has(agentTypeId) || collectionTypeIds.some((c) => targets.has(c))
        })
        .map((k) => k.kind),

    skillIdsFor: (collectionTypeId, agentTypeId) =>
      new Set(skillReqs.get(`${collectionTypeId}:${agentTypeId}`) ?? []),
    requiredSkills: (collectionTypeIds, agentTypeId) => {
      const ids = new Set()
      for (const c of collectionTypeIds) for (const s of skillReqs.get(`${c}:${agentTypeId}`) ?? []) ids.add(s)
      return idsToItems(ids)
    },
  }
}
