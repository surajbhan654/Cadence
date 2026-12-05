import React, { useState } from 'react'
import Button from '../common/Button'
import Modal from '../common/Modal'
import Textarea from '../common/Textarea'
import MultiSelect from '../common/MultiSelect'
import { taxonomyApi } from '../../api/taxonomy'
import { Collapsible, useOpenSections, useTaxonomySave } from './shared'

/**
 * Collection type x agent matrix. Each supported cell carries a "how it's
 * captured" note and the operator skills it needs; clicking any cell
 * opens the pair editor.
 */
const CollectionMatrix = ({ tx, canManage }) => {
  const collections = tx.items('collection_type')
  const agents = tx.items('agent_type')
  const [pair, setPair] = useState(null) // { ct, ag }
  const [isOpen, toggle] = useOpenSections()

  const cell = (ct, ag, variant) => {
    const on = tx.isPairAllowed(ct.item_id, ag.item_id)
    const skills = on ? tx.skillIdsFor(ct.item_id, ag.item_id).size : 0
    const label = `${ct.name} × ${ag.name}: ${on ? 'supported' : 'not supported'}`
    return (
      <button
        type="button"
        className={`tx-cell${on ? ' on' : ''}`}
        onClick={() => setPair({ ct, ag })}
        aria-label={label}
      >
        <span className="mark">{on ? '✓' : '—'}</span>
        {variant === 'card' && <span>{ag.name}</span>}
        {on && variant !== 'card' && (
          <span className="meta">{skills ? `${skills} skill${skills > 1 ? 's' : ''}` : 'no skill'}</span>
        )}
      </button>
    )
  }

  return (
    <>
      <Collapsible id="matrix" plain open={isOpen('matrix')} onToggle={toggle}
        title="Supported capture setups"
        summary="Which agents each collection type can be captured with. Click a cell to change it, describe the capture method, and set required operator skills.">
        <div className="tx-matrix-wrap">
          <table className="tx-matrix">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>Collection type</th>
                {agents.map((a) => <th key={a.item_id}>{a.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {collections.map((ct) => (
                <tr key={ct.item_id}>
                  <th scope="row">{ct.name}<small>{ct.description}</small></th>
                  {agents.map((ag) => <td key={ag.item_id}>{cell(ct, ag)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="tx-matrix-cards">
          {collections.map((ct) => (
            <div key={ct.item_id} className="tx-matrix-card">
              <h4>{ct.name}</h4>
              <div className="cells">{agents.map((ag) => <React.Fragment key={ag.item_id}>{cell(ct, ag, 'card')}</React.Fragment>)}</div>
            </div>
          ))}
        </div>

        <div className="tx-legend" style={{ marginTop: 'var(--space-4)' }}>
          <span><i className="on" /> Supported</span>
          <span><i className="off" /> Not supported</span>
        </div>
      </Collapsible>

      {pair && <PairModal tx={tx} ct={pair.ct} ag={pair.ag} canManage={canManage} onClose={() => setPair(null)} />}
    </>
  )
}

const PairModal = ({ tx, ct, ag, canManage, onClose }) => {
  const initiallyOn = tx.isPairAllowed(ct.item_id, ag.item_id)
  const [on, setOn] = useState(initiallyOn)
  const [method, setMethod] = useState(tx.linkMeta('collection_agent', ct.item_id, ag.item_id)?.method ?? '')
  const [skills, setSkills] = useState(() => tx.skillIdsFor(ct.item_id, ag.item_id))
  const [save, saving] = useTaxonomySave()

  const submit = async () => {
    // Rebuild this collection type's full agent list, changing only `ag`.
    const children = tx.children('collection_agent', ct.item_id, { includeInactive: true })
      .filter((a) => a.item_id !== ag.item_id)
      .map((a) => ({ child_id: a.item_id, meta: tx.linkMeta('collection_agent', ct.item_id, a.item_id) || {} }))
    if (on) children.push({ child_id: ag.item_id, meta: { method: method.trim() } })

    const ok = await save(async () => {
      // Skills first when switching OFF (the API rejects skills on a
      // disallowed pair), links first when switching ON.
      const skillIds = on ? [...skills] : []
      const setSkillsCall = () => taxonomyApi.setSkillRequirements({
        collection_type_id: ct.item_id, agent_type_id: ag.item_id, skill_ids: skillIds,
      })
      const setLinksCall = () => taxonomyApi.setLinks({ relation: 'collection_agent', parent_id: ct.item_id, children })
      if (on) { await setLinksCall(); await setSkillsCall() } else { await setSkillsCall(); await setLinksCall() }
    }, `${ct.name} × ${ag.name} saved.`)
    if (ok) onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${ct.name} × ${ag.name}`}
      footer={canManage ? <>
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button onClick={submit} loading={saving}>Save</Button>
      </> : <Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="col">
        <label className="row-tight">
          <input type="checkbox" checked={on} disabled={!canManage} onChange={(e) => setOn(e.target.checked)} />
          <strong>Supported</strong>
          <span className="subtle text-sm">— tasks may combine this collection type with this agent</span>
        </label>
        {on ? (
          <>
            <Textarea label="How it's captured" rows={3} maxLength={1000} value={method}
              disabled={!canManage} onChange={(e) => setMethod(e.target.value)}
              hint="Shown to admins and used as context for AI suggestions." />
            <MultiSelect label="Required operator skills" items={tx.items('skill')} selected={skills}
              onChange={canManage ? setSkills : undefined} placeholder="Search skills to add…"
              emptyText="No skills defined yet — add them on the Skills tab." noneText="No skills required."
              hint="Assigning a task to a recorder without these shows a warning they can confirm past." />
          </>
        ) : (
          <div className="alert">Not supported — tasks can't combine these two.</div>
        )}
      </div>
    </Modal>
  )
}

export default CollectionMatrix
