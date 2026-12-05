import React from 'react'
import AgentIcon from './spec/AgentIcon'
import { titleCase, headingCase } from '../../utils/format'

/**
 * The "Generate with AI" settings - the same options as the manual task
 * form, minus title and description (the AI writes those). Every option is
 * a pool: pick one or several, or leave it on "All" to mix every value that
 * fits the rules (rooms of the chosen domains, objects of those rooms, ...).
 */

export const PRIORITIES = ['P0', 'P1', 'P2', 'P3']
export const COUNT_MIN = 1
export const COUNT_MAX = 20

export const emptyOptions = (limits) => ({
  count: 1,
  category_ids: [],
  priorities: [],
  time_min: limits.min,
  time_max: limits.max,
  agent_type_ids: [],
  collection_type_ids: [],
  domain_ids: [],
  room_ids: [],
  object_ids: [],
  operational_focus_ids: [],
  parameters: {},
})

const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
const unique = (items) => [...new Map(items.map((i) => [i.item_id, i])).values()]

/** What each list may offer, given the choices above it. */
export const optionLists = (tx, o) => {
  const agents = tx.items('agent_type')
  const pickedAgents = o.agent_type_ids.length ? agents.filter((a) => o.agent_type_ids.includes(a.item_id)) : agents
  const collections = tx.items('collection_type')
    .filter((c) => pickedAgents.some((a) => tx.isPairAllowed(c.item_id, a.item_id)))
  const domains = tx.items('domain')
  const pickedDomains = o.domain_ids.length ? domains.filter((d) => o.domain_ids.includes(d.item_id)) : domains
  const roomGroups = pickedDomains.map((d) => ({ label: d.name, items: tx.children('domain_room', d.item_id) }))
  const rooms = unique(roomGroups.flatMap((g) => g.items))
  const pickedRooms = o.room_ids.length ? rooms.filter((r) => o.room_ids.includes(r.item_id)) : rooms
  const objects = unique(pickedRooms.flatMap((r) => tx.children('room_object', r.item_id)))
  const focusGroups = pickedDomains.map((d) => ({ label: d.name, items: tx.children('domain_focus', d.item_id) }))
  const focus = unique(focusGroups.flatMap((g) => g.items))
  return { agents, collections, domains, roomGroups, rooms, objects, focusGroups, focus }
}

// Weighted random pick: weightOf(item) > 0; uniform when no weights are given.
const pickIndex = (items, weightOf) => {
  const w = items.map((it) => (weightOf ? weightOf(it) : 1))
  let r = Math.random() * w.reduce((a, b) => a + b, 0)
  for (let i = 0; i < items.length; i++) { r -= w[i]; if (r <= 0) return i }
  return items.length - 1
}
const pickOne = (items, weightOf) => items[pickIndex(items, weightOf)]
const pickSome = (items, min, max, weightOf) => {
  const pool = [...items]; const out = []
  const n = Math.min(pool.length, min + Math.floor(Math.random() * (max - min + 1)))
  while (out.length < n) out.push(pool.splice(pickIndex(pool, weightOf), 1)[0])
  return out
}
const words = (text) => new Set(String(text).toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3))

/**
 * "AI suggestion": fills every option still on All with a random value that
 * fits the choices already made (top to bottom: agent -> collection, domain
 * -> room -> objects -> focus, then the parameters that apply). What the
 * admin picked is never changed. Categories are only suggested when one
 * clearly matches the chosen place by name; otherwise the AI picks per task.
 *
 * `coverage` (GET /tasks/coverage: live tasks per taxonomy value) makes the
 * picks balanced: a value with fewer tasks is more likely to be chosen
 * (weight 1 / (1 + tasks)). Without it the picks are plain random.
 */
export const suggestOptions = (tx, categories, current, coverage = null) => {
  const o = { ...current, parameters: { ...current.parameters } }
  const ids = (items) => items.map((i) => i.item_id)
  const w = coverage ? (it) => 1 / (1 + (coverage.items?.[it.item_id] || 0)) : undefined
  if (!o.priorities.length) o.priorities = [pickOne(PRIORITIES)]
  if (!o.agent_type_ids.length) o.agent_type_ids = [pickOne(tx.items('agent_type'), w).item_id]
  let lists = optionLists(tx, o)
  if (!o.collection_type_ids.length && lists.collections.length) o.collection_type_ids = ids(pickSome(lists.collections, 1, 2, w))
  if (!o.domain_ids.length) o.domain_ids = [pickOne(tx.items('domain'), w).item_id]
  lists = optionLists(tx, o)
  if (!o.room_ids.length && lists.rooms.length) o.room_ids = [pickOne(lists.rooms, w).item_id]
  lists = optionLists(tx, o)
  if (!o.object_ids.length && lists.objects.length) o.object_ids = ids(pickSome(lists.objects, 1, 2, w))
  if (!o.operational_focus_ids.length && lists.focus.length) o.operational_focus_ids = [pickOne(lists.focus, w).item_id]
  // parameters that apply to at least one chosen agent + its collections
  const kinds = new Set(o.agent_type_ids.flatMap((a) => tx.applicableParameterKinds(a,
    o.collection_type_ids.filter((c) => tx.isPairAllowed(c, a)))))
  for (const kind of kinds) {
    if (!(o.parameters[kind] || []).length) {
      const values = tx.items(kind)
      if (values.length) o.parameters[kind] = [pickOne(values, w).item_id]
    }
  }
  if (!o.category_ids.length) {
    const place = new Set([...o.domain_ids, ...o.room_ids].flatMap((id) => [...words(tx.item(id)?.name || '')]))
    const matches = categories.filter((c) => c.is_active && [...words(titleCase(c.name))].some((w) => place.has(w)))
    if (matches.length) o.category_ids = matches.map((c) => c.task_category_id)
  }
  return o
}

/** The request body: choices no longer on offer (after a parent changed) are dropped. */
export const toRequest = (tx, o) => {
  const lists = optionLists(tx, o)
  const keep = (ids, items) => ids.filter((id) => items.some((i) => i.item_id === id))
  const parameters = Object.fromEntries(Object.entries(o.parameters).filter(([, ids]) => ids.length))
  return {
    count: o.count,
    category_ids: o.category_ids,
    priorities: o.priorities,
    time_min: o.time_min,
    time_max: o.time_max,
    agent_type_ids: o.agent_type_ids,
    collection_type_ids: keep(o.collection_type_ids, lists.collections),
    domain_ids: o.domain_ids,
    room_ids: keep(o.room_ids, lists.rooms),
    object_ids: keep(o.object_ids, lists.objects),
    operational_focus_ids: keep(o.operational_focus_ids, lists.focus),
    parameters,
  }
}

const Section = ({ n, title, hint, children, className = '' }) => (
  <section className={`ts-section ${className}`}>
    <header className="ts-section-head">
      {n != null && <span className="ts-step" aria-hidden="true">{n}</span>}
      <div className="grow">
        <h4>{headingCase(title)}</h4>
        {hint && <p>{hint}</p>}
      </div>
    </header>
    <div className="ts-section-body">{children}</div>
  </section>
)

const Field = ({ label, note, children }) => (
  <div className="ts-field">
    <div className="field-label">{label}{note && <span className="ts-optional">{note}</span>}</div>
    {children}
  </div>
)

/** "All" + one chip per value; nothing picked = All. */
const PoolChips = ({ items, values, onChange, label, groups, emptyText }) => {
  if (!items.length && !groups?.some((g) => g.items.length)) {
    return <span className="subtle text-sm">{emptyText}</span>
  }
  const chip = (it) => {
    const on = values.includes(it.item_id)
    return (
      <button key={it.item_id} type="button" aria-pressed={on} className={`tx-chip${on ? ' on' : ''}`}
        onClick={() => onChange(toggle(values, it.item_id))}>{it.name}</button>
    )
  }
  const all = (
    <button type="button" aria-pressed={!values.length} className={`tx-chip ai-all${values.length ? '' : ' on'}`}
      onClick={() => onChange([])}>All</button>
  )
  if (groups && groups.length > 1) {
    return (
      <div className="ai-groups" role="group" aria-label={label}>
        <div className="tx-chips">{all}</div>
        {groups.filter((g) => g.items.length).map((g) => (
          <div key={g.label} className="ai-group">
            <span className="ai-group-label">{g.label}</span>
            <div className="tx-chips">{g.items.map(chip)}</div>
          </div>
        ))}
      </div>
    )
  }
  return <div className="tx-chips" role="group" aria-label={label}>{all}{items.map(chip)}</div>
}

export const MiniStepper = ({ value, min, max, onChange, label, unit }) => (
  <div className="ts-stepper ai-mini-stepper">
    <button type="button" aria-label={`Less ${label}`} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
    <input type="number" min={min} max={max} value={value} aria-label={label}
      onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} />
    {unit && <span>{unit}</span>}
    <button type="button" aria-label={`More ${label}`} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
  </div>
)

// `section`: show just one step's block (the step-wise popup); omit for all.
const AiOptions = ({ tx, categories, value: o, onChange, section }) => {
  const show = (k) => !section || section === k
  const num = (n) => (section ? null : n)
  const set = (patch) => onChange({ ...o, ...patch })
  const lists = optionLists(tx, o)
  const limits = tx.taskTime
  const catItems = categories.filter((c) => c.is_active)
    .map((c) => ({ item_id: c.task_category_id, name: titleCase(c.name) }))
  const paramGroups = [
    ['diversity', 'Operator profile', 'Used for tasks done by a person (Human Operator or Human-Guided).'],
    ['environment', 'Conditions', 'Used where the condition fits the agent (e.g. no surface friction for drones).'],
  ]

  return (
    <div className="ts-editor ai-options">
      {show('details') && <Section n={num(1)} title="Task details" hint="The time, priority and category to use.">
        <div className="ai-count-row">
          <Field label="Estimated time" note={`${limits.min}–${limits.max} min`}>
            <div className="ai-range">
              <MiniStepper value={o.time_min} min={limits.min} max={o.time_max} label="minimum minutes" unit="min"
                onChange={(time_min) => set({ time_min })} />
              <span className="subtle">to</span>
              <MiniStepper value={o.time_max} min={o.time_min} max={limits.max} label="maximum minutes" unit="min"
                onChange={(time_max) => set({ time_max })} />
            </div>
          </Field>
        </div>
        <Field label="Priority">
          <div className="ts-segment ai-prio" role="group" aria-label="Priority">
            <button type="button" aria-pressed={!o.priorities.length} className={o.priorities.length ? '' : 'on'}
              onClick={() => set({ priorities: [] })}>All</button>
            {PRIORITIES.map((p) => {
              const on = o.priorities.includes(p)
              return (
                <button key={p} type="button" aria-pressed={on} className={on ? `on p-${p}` : ''}
                  onClick={() => set({ priorities: toggle(o.priorities, p) })}>{p}</button>
              )
            })}
          </div>
        </Field>
        <Field label="Category" note="AI picks the best fit from these">
          <div className="ai-scroll">
            <PoolChips label="Category" items={catItems} values={o.category_ids}
              onChange={(category_ids) => set({ category_ids })} />
          </div>
        </Field>
      </Section>}

      {show('setup') && <Section n={num(2)} title="Capture setup" hint="Who performs the task and how it's recorded.">
        <Field label="Agent / hardware">
          <div className="ts-agents ai-agents" role="group" aria-label="Agent">
            <button type="button" aria-pressed={!o.agent_type_ids.length}
              className={`ts-agent${o.agent_type_ids.length ? '' : ' on'}`} onClick={() => set({ agent_type_ids: [] })}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
              <span>All agents</span>
            </button>
            {lists.agents.map((a) => {
              const on = o.agent_type_ids.includes(a.item_id)
              return (
                <button key={a.item_id} type="button" aria-pressed={on} className={`ts-agent${on ? ' on' : ''}`}
                  onClick={() => set({ agent_type_ids: toggle(o.agent_type_ids, a.item_id) })}>
                  <AgentIcon code={a.code} />
                  <span>{a.name}</span>
                </button>
              )
            })}
          </div>
        </Field>
        <Field label="Collection types">
          <PoolChips label="Collection types" items={lists.collections} values={o.collection_type_ids}
            onChange={(collection_type_ids) => set({ collection_type_ids })} />
        </Field>
      </Section>}

      {show('where') && <Section className="ai-compact" n={num(3)} title="Location" hint="Domain, room, the objects involved and what the task trains.">
        <Field label="Domain">
          <div className="ts-domains ai-domains" role="group" aria-label="Domain">
            <button type="button" aria-pressed={!o.domain_ids.length}
              className={`ts-domain ai-domain-all${o.domain_ids.length ? '' : ' on'}`} onClick={() => set({ domain_ids: [] })}>
              <span className="ts-domain-name">All domains</span>
            </button>
            {lists.domains.map((d) => {
              const on = o.domain_ids.includes(d.item_id)
              return (
                <button key={d.item_id} type="button" aria-pressed={on} className={`ts-domain${on ? ' on' : ''}`}
                  onClick={() => set({ domain_ids: toggle(o.domain_ids, d.item_id) })}>
                  <span className="ts-domain-name">{d.name}</span>
                  <span className="ts-domain-prefix">{d.meta?.key_prefix}</span>
                </button>
              )
            })}
          </div>
        </Field>
        <Field label="Room / sub-environment">
          <PoolChips label="Room" items={lists.rooms} groups={lists.roomGroups} values={o.room_ids}
            onChange={(room_ids) => set({ room_ids })} />
        </Field>
        <Field label="Interaction objects" note="picked objects are always used">
          <PoolChips label="Objects" items={lists.objects} values={o.object_ids}
            emptyText="No objects are mapped to these rooms."
            onChange={(object_ids) => set({ object_ids })} />
        </Field>
        <Field label="Operational focus">
          <PoolChips label="Operational focus" items={lists.focus} groups={lists.focusGroups}
            values={o.operational_focus_ids} onChange={(operational_focus_ids) => set({ operational_focus_ids })} />
        </Field>
      </Section>}

      {show('params') && <Section className="ai-compact" n={num(4)} title="Operator & conditions" hint="Each one is applied only where it fits the agent and collection.">
        {paramGroups.map(([group, title, hint]) => {
          const kinds = tx.kindList.filter((k) => k.is_parameter && k.group === group)
          if (!kinds.length) return null
          return (
            <div key={group} className="ts-param-group">
              <div className="ts-param-title">{title}<span>{hint}</span></div>
              {kinds.map((k) => (
                <Field key={k.kind} label={k.label}>
                  <PoolChips label={k.label} items={tx.items(k.kind)} values={o.parameters[k.kind] || []}
                    onChange={(ids) => set({ parameters: { ...o.parameters, [k.kind]: ids } })} />
                </Field>
              ))}
            </div>
          )
        })}
      </Section>}
    </div>
  )
}

/** Recap of the choices, one row per option ("All" when nothing picked). */
export const AiOptionsSummary = ({ tx, categories, value: o }) => {
  const names = (ids) => ids.map((id) => tx.item(id)?.name).filter(Boolean)
  const lists = optionLists(tx, o)
  const keep = (ids, items) => ids.filter((id) => items.some((i) => i.item_id === id))
  const catName = (id) => titleCase(categories.find((c) => c.task_category_id === id)?.name)
  const val = (list) => (list.length ? <span className="ts-pills">{list.map((x) => <span key={x} className="ts-pill">{x}</span>)}</span>
    : <span className="subtle">All</span>)
  const rows = [
    ['Estimated time', `${o.time_min}–${o.time_max} min`],
    ['Priority', val(o.priorities)],
    ['Category', val(o.category_ids.map(catName))],
    ['Agent', val(names(o.agent_type_ids))],
    ['Collection', val(names(keep(o.collection_type_ids, lists.collections)))],
    ['Domain', val(names(o.domain_ids))],
    ['Room', val(names(keep(o.room_ids, lists.rooms)))],
    ['Objects', val(names(keep(o.object_ids, lists.objects)))],
    ['Focus', val(names(keep(o.operational_focus_ids, lists.focus)))],
    ...tx.kindList.filter((k) => k.is_parameter).map((k) => [k.label, val(names(o.parameters[k.kind] || []))]),
  ]
  return (
    <div className="ts-summary ai-summary">
      {rows.map(([label, v]) => (
        <div key={label} className="ts-sum-row">
          <div className="ts-sum-label">{label}</div>
          <div className="ts-sum-value">{v}</div>
        </div>
      ))}
    </div>
  )
}

export default AiOptions
