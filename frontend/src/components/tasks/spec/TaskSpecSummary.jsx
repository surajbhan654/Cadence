import React from 'react'
import AgentIcon from './AgentIcon'
import '../../../styles/tasks.css'

/**
 * Read-only view of a task spec - works on a saved task (TaskResponse) or
 * live form state (same field names). Used by the form's summary panel,
 * the task detail popup and the quick view.
 */
const Row = ({ label, children }) => (
  <div className="ts-sum-row">
    <div className="ts-sum-label">{label}</div>
    <div className="ts-sum-value">{children}</div>
  </div>
)

const Pills = ({ tx, ids, empty = '—', variant }) => {
  const items = (ids || []).map((id) => tx.item(id)).filter(Boolean)
  if (!items.length) return <span className="subtle">{empty}</span>
  return (
    <span className="ts-pills">
      {items.map((i) => <span key={i.item_id} className={`ts-pill${variant ? ` ${variant}` : ''}`}>{i.name}</span>)}
    </span>
  )
}

const ALL_ROWS = ['agent', 'collection', 'location', 'objects', 'focus', 'operator', 'conditions', 'skills']

const TaskSpecSummary = ({ tx, spec, skillIds, showSkills = true, only = ALL_ROWS }) => {
  const name = (id) => (id ? tx.item(id)?.name : null)
  const agent = spec.agent_type_id ? tx.item(spec.agent_type_id) : null
  const params = spec.parameters || {}
  const kindsIn = (group) => tx.kindList.filter((k) => k.is_parameter && k.group === group && params[k.kind])
  const describe = (group) => kindsIn(group).map((k) => name(params[k.kind])).join(' · ')
  const skills = skillIds ?? spec.required_skill_ids ?? []
  const on = (k) => only.includes(k)

  return (
    <div className="ts-summary">
      {on('agent') && <Row label="Agent">
        {agent ? (
          <span className="ts-sum-agent"><AgentIcon code={agent.code} width={18} height={18} />{agent.name}</span>
        ) : <span className="subtle">—</span>}
      </Row>}
      {on('collection') && <Row label="Collection"><Pills tx={tx} ids={spec.collection_type_ids} /></Row>}
      {on('location') && <Row label="Location">
        {spec.domain_id ? (
          <span>{name(spec.domain_id)}{spec.room_id && <> <span className="subtle">›</span> {name(spec.room_id)}</>}</span>
        ) : <span className="subtle">—</span>}
      </Row>}
      {on('objects') && <Row label="Objects"><Pills tx={tx} ids={spec.object_ids} empty="None" /></Row>}
      {on('focus') && <Row label="Focus">{name(spec.operational_focus_id) || <span className="subtle">—</span>}</Row>}
      {on('operator') && <Row label="Operator">{describe('diversity') || <span className="subtle">Any</span>}</Row>}
      {on('conditions') && <Row label="Conditions">{describe('environment') || <span className="subtle">Any</span>}</Row>}
      {showSkills && on('skills') && <Row label="Skills"><Pills tx={tx} ids={skills} empty="None required" variant="skill" /></Row>}
    </div>
  )
}

export default TaskSpecSummary
