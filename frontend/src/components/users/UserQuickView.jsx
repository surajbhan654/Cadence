import React from 'react'
import Modal from '../common/Modal'
import Badge from '../common/Badge'
import Spinner from '../common/Spinner'
import Button from '../common/Button'
import Avatar from '../common/Avatar'
import ErrorState from '../common/ErrorState'
import { useApi } from '../../hooks/useApi'
import { useTaxonomy } from '../../hooks/useTaxonomy'
import { userApi } from '../../api/users'
import { roleLabel, headingCase } from '../../utils/format'

const ROLE_TONE = { super_admin: 'danger', admin: 'primary', qa: 'info', recorder: 'success' }

/**
 * Profile card for click-through from a person's name or username (task
 * rows, assignments, QA feedback). Backed by /users/{id}/summary: everyone
 * gets name / email / role / shift; admins (users.list) also get labeller
 * id, employee id, status and skills.
 */
const UserQuickView = ({ userId, onClose }) => {
  const { data: user, loading, error } = useApi(
    () => (userId ? userApi.summary(userId) : Promise.resolve(null)),
    [userId], { enabled: !!userId },
  )
  const { tx } = useTaxonomy()
  const skills = (user?.skill_ids || []).map((id) => tx?.item(id)?.name).filter(Boolean)
  const full = user?.labeller_id != null

  return (
    <Modal open={!!userId} onClose={onClose} title="Profile" size="sm"
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {loading ? (
        <div className="row" style={{ justifyContent: 'center', padding: 24 }}><Spinner /></div>
      ) : error ? (
        <ErrorState error={error} />
      ) : !user ? (
        <ErrorState title="Not found" description="This user couldn't be found." />
      ) : (
        <div className="uqv">
          <div className="uqv-head">
            <Avatar name={user.name} size="lg" userId={user.user_id} version={user.avatar_version} />
            <div className="uqv-who">
              <strong>{user.name}</strong>
              <span>{user.email}</span>
              <div className="row-tight" style={{ marginTop: 6 }}>
                <Badge variant={ROLE_TONE[user.role] || 'neutral'}>{roleLabel(user.role)}</Badge>
                {full && (user.is_active
                  ? <Badge variant="success" dot>Active</Badge>
                  : <Badge variant="danger" dot>Inactive</Badge>)}
              </div>
            </div>
          </div>
          <dl className="uqv-grid">
            <div><dt>Shift</dt><dd>{user.shift ? headingCase(user.shift) : <span className="subtle">Not set</span>}</dd></div>
            {full && <div><dt>Labeller ID</dt><dd className="mono">{user.labeller_id}</dd></div>}
            {full && <div><dt>Employee ID</dt><dd className={user.emp_id ? 'mono' : undefined}>{user.emp_id || <span className="subtle">Not set</span>}</dd></div>}
          </dl>
          {full && (
            <div className="uqv-skills">
              <span className="uqv-label">Skills & badges</span>
              {skills.length
                ? <div className="user-skill-chips">{skills.map((n) => <span key={n} className="user-skill-chip">{n}</span>)}</div>
                : <span className="subtle text-sm">No skills yet</span>}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

export default UserQuickView
