import React, { useState } from 'react'
import { Card, CardBody } from '../common/Card'
import Button from '../common/Button'
import { IconPencil } from '../common/Icons'
import { taxonomyApi } from '../../api/taxonomy'
import ItemManager from './ItemManager'
import { Collapsible, useOpenSections, useTaxonomySave } from './shared'

const GROUPS = [
  { group: 'diversity', title: 'Diversity factors', subtitle: 'Operator demographics — balanced across generated tasks to avoid bias.' },
  { group: 'environment', title: 'Environmental modifiers', subtitle: 'Conditions that change perception and trajectory planning.' },
]

const Tick = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
)

/**
 * One matrix for every "where does this parameter apply" rule: parameters
 * as rows, agents + collection types as columns. A parameter is asked on a
 * task when its agent OR any of its collection types is ticked.
 *
 * Read-only until "Edit"; ticks then change a draft, and nothing is saved
 * until "Done" (Cancel throws the draft away).
 */
const ApplicabilityMatrix = ({ tx, canManage }) => {
  const [save, saving] = useTaxonomySave()
  const [draft, setDraft] = useState(null) // { [kind]: Set(ids) } while editing
  const params = tx.kindList.filter((k) => k.is_parameter)
  const agents = tx.items('agent_type')
  const collections = tx.items('collection_type')
  const editing = draft != null

  const saved = (kind) => tx.applicabilityTargets(kind)
  const current = (kind) => (editing ? draft[kind] : saved(kind))
  const same = (x, y) => x.size === y.size && [...x].every((v) => y.has(v))
  const changed = editing ? params.filter((k) => !same(draft[k.kind], saved(k.kind))) : []

  const startEdit = () => setDraft(Object.fromEntries(params.map((k) => [k.kind, new Set(saved(k.kind))])))
  const cancel = () => setDraft(null)
  const toggle = (kind, id) => setDraft((d) => {
    const next = new Set(d[kind])
    next.has(id) ? next.delete(id) : next.add(id)
    return { ...d, [kind]: next }
  })
  const done = async () => {
    if (!changed.length) { setDraft(null); return }
    const ok = await save(
      () => Promise.all(changed.map((k) => taxonomyApi.setApplicability(k.kind, [...draft[k.kind]]))),
      'Parameter rules saved.',
    )
    if (ok) setDraft(null)
  }

  const cell = (k, item, sep = false) => {
    const on = current(k.kind).has(item.item_id)
    return (
      <td key={item.item_id} className={sep ? 'sep' : undefined}>
        <button type="button" role="checkbox" aria-checked={on}
          aria-label={`${k.label} applies to ${item.name}`}
          className={`tx-apply${on ? ' on' : ''}`}
          disabled={!editing || saving} onClick={() => toggle(k.kind, item.item_id)}>
          {on && <Tick />}
        </button>
      </td>
    )
  }

  return (
    <Card>
      <CardBody>
        {canManage && (
          <div className="tx-apply-bar">
            {editing ? (
              <>
                <span className="subtle text-sm">
                  {changed.length ? 'Unsaved changes - click Done to save.' : 'Tick or untick, then click Done.'}
                </span>
                <Button size="sm" variant="ghost" onClick={cancel} disabled={saving}>Cancel</Button>
                <Button size="sm" onClick={done} loading={saving}>Done</Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" leftIcon={<IconPencil width={14} height={14} />} onClick={startEdit}>
                Edit
              </Button>
            )}
          </div>
        )}
        <div className={`tx-apply-wrap${editing ? ' editing' : ''}`}>
          <table className="tx-apply-table">
            <thead>
              <tr className="tx-apply-groups">
                <th />
                <th colSpan={agents.length}>Agents</th>
                <th colSpan={collections.length} className="sep">Collection types</th>
              </tr>
              <tr>
                <th className="rowhead">Parameter</th>
                {agents.map((a) => <th key={a.item_id}>{a.name}</th>)}
                {collections.map((c, i) => <th key={c.item_id} className={i === 0 ? 'sep' : ''}>{c.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {GROUPS.map(({ group, title }) => (
                <React.Fragment key={group}>
                  <tr className="tx-apply-section"><th colSpan={1 + agents.length + collections.length}>{title}</th></tr>
                  {params.filter((k) => k.group === group).map((k) => (
                    <tr key={k.kind}>
                      <th className="rowhead" scope="row">{k.label}</th>
                      {agents.map((a) => cell(k, a))}
                      {collections.map((c, i) => cell(k, c, i === 0))}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  )
}

const ParametersPanel = ({ tx, canManage }) => {
  const [isOpen, toggle] = useOpenSections()
  const kindsOf = (group) => tx.kindList.filter((k) => k.group === group)
  const summaryOf = (group) => {
    const kinds = kindsOf(group)
    const values = kinds.reduce((n, k) => n + tx.items(k.kind).length, 0)
    return `${kinds.map((k) => k.label).join(' · ')} — ${values} values`
  }
  const rules = tx.kindList.filter((k) => k.is_parameter)
    .reduce((n, k) => n + tx.applicabilityTargets(k.kind).size, 0)

  return (
    <div className="tx-stack" style={{ gap: 'var(--space-3)' }}>
      {GROUPS.map(({ group, title, subtitle }) => (
        <Collapsible key={group} id={group} title={title} summary={summaryOf(group)}
          open={isOpen(group)} onToggle={toggle}>
          <p className="subtle text-sm" style={{ margin: '0 0 var(--space-3)' }}>{subtitle}</p>
          <div className="tx-grid-3">
            {kindsOf(group).map((k) => (
              <ItemManager key={k.kind} tx={tx} kind={k.kind} canManage={canManage} compact />
            ))}
          </div>
        </Collapsible>
      ))}
      <Collapsible id="applies" title="Where each parameter applies"
        summary={`Asked when the task's agent or a collection type is ticked — ${rules} rules`}
        open={isOpen('applies')} onToggle={toggle}>
        <ApplicabilityMatrix tx={tx} canManage={canManage} />
      </Collapsible>
    </div>
  )
}

export default ParametersPanel
