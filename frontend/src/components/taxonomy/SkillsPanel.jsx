import React from 'react'
import ItemManager from './ItemManager'

/** Skills list. Where each skill is required is set per cell on the
 *  Collection & agents tab, so it isn't repeated here. */
const SkillsPanel = ({ tx, canManage }) => (
  <div style={{ maxWidth: 720 }}>
    <ItemManager tx={tx} kind="skill" canManage={canManage} title="Operator skills & badges"
      subtitle="Held by recorders; which ones a task needs is set on the Collection & agents tab." />
  </div>
)

export default SkillsPanel
