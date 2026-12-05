import React, { useEffect, useMemo, useState } from 'react'
import Button from '../components/common/Button'
import Modal from '../components/common/Modal'
import Badge from '../components/common/Badge'
import { Card, CardHeader, CardBody } from '../components/common/Card'
import { SkeletonText } from '../components/common/Skeleton'
import EmptyState from '../components/common/EmptyState'
import ErrorState from '../components/common/ErrorState'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import { useApi } from '../hooks/useApi'
import { useAuth } from '../hooks/useAuth'
import { useToast } from '../hooks/useToast'
import { roleApi } from '../api/roles'
import { PERMS } from '../utils/permissions'
import { titleCase, roleLabel } from '../utils/format'
import { apiErrorToast } from '../utils/errorMessages'
import log from '../utils/logger'

const groupByDomain = (perms) => {
  const out = {}
  perms.forEach((p) => {
    const [domain] = (p.code || '').split('.')
    out[domain] = out[domain] || []
    out[domain].push(p)
  })
  return out
}

const RolesPage = () => {
  const rolesQ = useApi(() => roleApi.list(), [])
  const permsQ = useApi(() => roleApi.permissions(), [])
  const [selectedRoleId, setSelected] = useState(null)
  const [assigning, setAssigning] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (rolesQ.data?.length && selectedRoleId == null) {
      setSelected(rolesQ.data[0].role_id)
    }
  }, [rolesQ.data, selectedRoleId])

  const rolePermsQ = useApi(
    () => roleApi.forRole(selectedRoleId),
    [selectedRoleId],
    { enabled: selectedRoleId != null },
  )

  const selectedRole = useMemo(
    () => rolesQ.data?.find((r) => r.role_id === selectedRoleId) || null,
    [rolesQ.data, selectedRoleId],
  )
  const allPerms = permsQ.data ?? []
  const assignedCodes = new Set((rolePermsQ.data ?? []).map((p) => p.code))
  const groups = useMemo(() => groupByDomain(allPerms), [allPerms])

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description="Manage which roles can do what across the workspace."
      />
      <p className="text-sm muted" style={{ marginTop: -8, marginBottom: 16 }}>
        A permission is one specific thing a role is allowed to do or see (for
        example, opening a page or editing a task). Hover over any permission
        below to read what it does.
      </p>

      <div className="grid cols-3" style={{ gridTemplateColumns: 'minmax(220px, 1fr) 2fr' }}>
        <Card>
          <CardHeader title="Roles" />
          <CardBody flush>
            {rolesQ.loading ? (
              <div style={{ padding: 16 }}><SkeletonText lines={5} /></div>
            ) : rolesQ.error ? (
              <ErrorState error={rolesQ.error} onRetry={rolesQ.refetch} />
            ) : (rolesQ.data ?? []).length === 0 ? (
              <EmptyState title="No roles defined" icon="🛡️" />
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {rolesQ.data.map((r) => (
                  <li key={r.role_id}>
                    <button
                      type="button"
                      onClick={() => setSelected(r.role_id)}
                      className={`sidebar-link ${selectedRoleId === r.role_id ? 'active' : ''}`}
                      style={{
                        width: '100%', textAlign: 'left',
                        background: selectedRoleId === r.role_id ? 'var(--color-surface-hover)' : 'transparent',
                        color: 'var(--color-text)',
                        border: 'none', borderRadius: 0,
                        padding: '12px 16px', borderBottom: '1px solid var(--color-divider)',
                      }}
                    >
                      <div className="col" style={{ gap: 2 }}>
                        <strong>{roleLabel(r.name)}</strong>
                        <span className="subtle text-xs truncate">{r.description}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title={selectedRole ? `${roleLabel(selectedRole.name)} • Permissions` : 'Select a role'}
            actions={
              selectedRole && (
                <PermissionGate permission={PERMS.PERMS_ASSIGN}>
                  <Button size="sm" onClick={() => setAssigning(true)}>Edit permissions</Button>
                </PermissionGate>
              )
            }
          />
          <CardBody>
            {!selectedRole ? (
              <EmptyState title="Pick a role to see its permissions" icon="🛡️" />
            ) : rolePermsQ.loading && !rolePermsQ.data ? (
              // Only the very first load (or switching into a role that's
              // never been fetched) shows the skeleton. Re-selecting a
              // role you've already viewed keeps the last-seen badges on
              // screen (dimmed) instead of blanking the panel each click.
              <SkeletonText lines={6} />
            ) : rolePermsQ.error ? (
              <ErrorState error={rolePermsQ.error} onRetry={rolePermsQ.refetch} />
            ) : (
              <div className="col" style={{ gap: 20, opacity: rolePermsQ.loading ? 0.55 : 1, transition: 'opacity 100ms' }}>
                {Object.keys(groups).sort().map((domain) => (
                  <div key={domain}>
                    <div className="text-xs muted" style={{
                      textTransform: 'uppercase', letterSpacing: '0.08em',
                      marginBottom: 6, fontWeight: 600,
                    }}>{titleCase(domain)}</div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {groups[domain].map((p) => (
                        <Badge key={p.code}
                          variant={assignedCodes.has(p.code) ? 'primary' : 'neutral'}>
                          {assignedCodes.has(p.code) ? '✓ ' : ''}{p.description || p.code}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      </div>

      {assigning && selectedRole && (
        <AssignModal
          role={selectedRole}
          allPerms={allPerms}
          assignedCodes={assignedCodes}
          onClose={() => setAssigning(false)}
          onSaved={() => { setAssigning(false); rolePermsQ.refetch() }}
          toast={toast}
        />
      )}
    </>
  )
}

const AssignModal = ({ role, allPerms, assignedCodes, onClose, onSaved, toast }) => {
  const { refreshSession } = useAuth()
  const [selected, setSelected] = useState(() => new Set(assignedCodes))
  const [busy, setBusy] = useState(false)
  const groups = useMemo(() => groupByDomain(allPerms), [allPerms])

  const toggle = (code) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code); else next.add(code)
      return next
    })
  }

  const submit = async () => {
    log.form('Assign permissions submit', { role: role.name, count: selected.size })
    setBusy(true)
    try {
      await roleApi.assign(role.role_id, Array.from(selected))
      toast.success(`Permissions for ${roleLabel(role.name)} updated.`)
      // Re-probe the session so the sidebar/routes reflect the new
      // permission set immediately - relevant when the edited role is the
      // current user's own (e.g. editing super_admin while logged in as
      // super_admin). Also pings other open tabs to do the same.
      await refreshSession()
      onSaved()
    } catch (e) {
      apiErrorToast(toast, e, 'Could not save permissions')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={`Edit permissions • ${roleLabel(role.name)}`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Save permissions</Button>
      </>}
    >
      <div className="col" style={{ gap: 20 }}>
        {Object.keys(groups).sort().map((domain) => (
          <div key={domain}>
            <div className="text-sm" style={{ fontWeight: 600, marginBottom: 8 }}>{titleCase(domain)}</div>
            <div className="grid cols-2" style={{ gap: 8 }}>
              {groups[domain].map((p) => (
                <label key={p.code} className="row-tight"
                  style={{
                    padding: '8px 10px', border: '1px solid var(--color-border)',
                    borderRadius: 8, background: 'var(--color-surface-alt)',
                  }}>
                  <input
                    type="checkbox"
                    checked={selected.has(p.code)}
                    onChange={() => toggle(p.code)}
                  />
                  <div className="col" style={{ gap: 2 }}>
                    <span className="mono text-xs">{p.code}</span>
                    {p.description && <span className="subtle text-xs">{p.description}</span>}
                  </div>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}

export default RolesPage
