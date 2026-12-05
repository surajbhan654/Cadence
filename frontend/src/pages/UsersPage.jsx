import React, { useMemo, useState } from 'react'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Select from '../components/common/Select'
import EmptyState from '../components/common/EmptyState'
import ErrorState from '../components/common/ErrorState'
import { Skeleton } from '../components/common/Skeleton'
import MultiSelect from '../components/common/MultiSelect'
import Pagination from '../components/common/Pagination'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import Avatar from '../components/common/Avatar'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import { useApi } from '../hooks/useApi'
import { useAuth } from '../hooks/useAuth'
import { useToast } from '../hooks/useToast'
import { useTaxonomy } from '../hooks/useTaxonomy'
import { usePermission } from '../hooks/usePermission'
import { userApi } from '../api/users'
import { roleApi } from '../api/roles'
import { shiftApi } from '../api/shifts'
import { PERMS } from '../utils/permissions'
import { formatDate, roleLabel, headingCase } from '../utils/format'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'

const PAGE = 25

const UsersPage = () => {
  const [active, setActive] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [skip, setSkip] = useState(0)
  const [editing, setEditing] = useState(null)
  const [creating, setCreating] = useState(false)
  const [resetting, setResetting] = useState(null)
  const [generatedPassword, setGeneratedPassword] = useState(null) // { forName, password }
  const [viewing, setViewing] = useState(null) // user | null - row-click detail popup
  const [highlightedUserId, setHighlightedUserId] = useState(null)
  const toast = useToast()

  const params = useMemo(() => ({
    limit: PAGE, skip,
    ...(roleFilter ? { role: roleFilter } : {}),
    ...(active !== '' ? { is_active: active === 'true' } : {}),
  }), [active, roleFilter, skip])

  const { data, loading, error, refetch } = useApi(() => userApi.list(params), [active, roleFilter, skip])
  const rolesQ = useApi(() => roleApi.list(), [])
  const shiftsQ = useApi(() => shiftApi.list(), [])

  const rows = data ?? []
  const roles = rolesQ.data ?? []
  const shifts = shiftsQ.data ?? []

  const { tx } = useTaxonomy()
  const skillName = (id) => tx?.item(id)?.name

  const onView = (u) => { setViewing(u); setHighlightedUserId(u.user_id) }

  return (
    <>
      <PageHeader
        title="Users"
        description="Workspace members, their roles, and approval status."
        actions={
          <PermissionGate permission={PERMS.USERS_CREATE}>
            <Button onClick={() => setCreating(true)}>+ New user</Button>
          </PermissionGate>
        }
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body tight">
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            <Select
              value={roleFilter}
              onChange={(e) => { setRoleFilter(e.target.value); setSkip(0) }}
              placeholder=""
              options={[{ value: '', label: 'All roles' }, ...roles.map((r) => ({ value: r.name, label: roleLabel(r.name) }))]}
              style={{ minWidth: 200 }}
            />
            <Select
              value={active}
              onChange={(e) => { setActive(e.target.value); setSkip(0) }}
              placeholder=""
              options={[
                { value: '',      label: 'All statuses' },
                { value: 'true',  label: 'Active only' },
                { value: 'false', label: 'Inactive only' },
              ]}
              style={{ minWidth: 200 }}
            />
          </div>
        </div>
      </div>

      {error ? (
        <div className="card"><ErrorState error={error} onRetry={refetch} /></div>
      ) : loading && !data ? (
        <div className="user-grid">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} height={196} radius={16} />)}
        </div>
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon="🧑‍💼" title="No users match" description="Try adjusting your filters or invite someone new." />
        </div>
      ) : (
        <div className="user-grid" style={loading ? { opacity: 0.6, transition: 'opacity 100ms' } : undefined}>
          {rows.map((u) => (
            <UserCard key={u.user_id} user={u} skillName={skillName}
              active={u.user_id === highlightedUserId}
              onOpen={() => onView(u)} onEdit={() => setEditing(u)} onReset={() => setResetting(u)} />
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="card user-grid-footer">
          <Pagination
            skip={skip} limit={PAGE} count={rows.length}
            onPrev={() => setSkip((s) => Math.max(0, s - PAGE))}
            onNext={() => setSkip((s) => s + PAGE)}
          />
        </div>
      )}

      {viewing && <UserDetailModal user={viewing} skillName={skillName} onClose={() => setViewing(null)} />}

      {editing && (
        <EditUserModal
          user={editing}
          roles={roles}
          shifts={shifts}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refetch() }}
          toast={toast}
        />
      )}
      {creating && (
        <CreateUserModal
          roles={roles}
          shifts={shifts}
          onClose={() => setCreating(false)}
          onCreated={(createdUser, generated) => {
            setCreating(false)
            refetch()
            if (generated) setGeneratedPassword({ forName: createdUser?.name, forEmail: createdUser?.email, password: generated })
          }}
          toast={toast}
        />
      )}
      {resetting && (
        <ResetPasswordModal
          user={resetting}
          onClose={() => setResetting(null)}
          onDone={(generated) => {
            setResetting(null)
            if (generated) setGeneratedPassword({ forName: resetting.name, forEmail: resetting.email, password: generated })
          }}
          toast={toast}
        />
      )}
      {generatedPassword && (
        <GeneratedPasswordModal info={generatedPassword} onClose={() => setGeneratedPassword(null)} />
      )}
    </>
  )
}

// Everything the row-level columns leave out (shift, status, joined date) -
// opened by clicking anywhere on a user's row.
const ROLE_TONE = { super_admin: 'danger', admin: 'primary', qa: 'info', recorder: 'success' }
const SKILLS_ON_CARD = 3

/** Skill / badge chips; "+N" when there are more than fit. */
const SkillChips = ({ ids, skillName, max }) => {
  const names = (ids || []).map(skillName).filter(Boolean)
  if (!names.length) return <span className="user-card-none">No skills yet</span>
  const shown = max ? names.slice(0, max) : names
  return (
    <div className="user-skill-chips">
      {shown.map((n) => <span key={n} className="user-skill-chip">{n}</span>)}
      {names.length > shown.length && (
        <span className="user-skill-chip more" title={names.slice(shown.length).join(', ')}>+{names.length - shown.length}</span>
      )}
    </div>
  )
}

/** One person, as a card: who they are, role, status, skills, actions. */
const UserCard = ({ user: u, skillName, active, onOpen, onEdit, onReset }) => (
  <article className={`user-card${active ? ' active' : ''}${u.is_active ? '' : ' inactive'}`}
    onClick={onOpen} role="button" tabIndex={0}
    onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }} aria-label={`${u.name}, ${roleLabel(u.role)}`}>
    <header className="user-card-head">
      <Avatar name={u.name} size="lg" userId={u.user_id} version={u.avatar_version} />
      <div className="user-card-who">
        <span className="user-card-name">{u.name}</span>
        <span className="user-card-email">{u.email}</span>
      </div>
      <Badge variant={ROLE_TONE[u.role] || 'neutral'}>{roleLabel(u.role)}</Badge>
    </header>

    <dl className="user-card-meta">
      <div><dt>Labeller ID</dt><dd className="mono">{u.labeller_id}</dd></div>
      <div><dt>Shift</dt><dd>{u.shift_name ? headingCase(u.shift_name) : '—'}</dd></div>
      <div>
        <dt>Status</dt>
        <dd>
          <span className={`user-status ${u.is_active ? 'on' : 'off'}`}>{u.is_active ? 'Active' : 'Inactive'}</span>
          {!u.is_approved && <span className="user-status pending">Pending</span>}
        </dd>
      </div>
    </dl>

    <div className="user-card-skills">
      <span className="user-card-label">Skills & badges</span>
      <SkillChips ids={u.skill_ids} skillName={skillName} max={SKILLS_ON_CARD} />
    </div>

    <footer className="user-card-actions" onClick={(e) => e.stopPropagation()}>
      <PermissionGate permission={PERMS.USERS_RESET_PW}>
        <Button size="sm" variant="ghost" onClick={onReset}>Reset password</Button>
      </PermissionGate>
      <PermissionGate permission={[PERMS.USERS_UPDATE, PERMS.USERS_APPROVE]}>
        <Button size="sm" variant="secondary" onClick={onEdit}>Edit</Button>
      </PermissionGate>
    </footer>
  </article>
)

const UserDetailModal = ({ user: u, skillName, onClose }) => (
  <Modal open onClose={onClose} title={u.name} size="sm"
    footer={<Button onClick={onClose}>Close</Button>}
  >
    <div className="col" style={{ gap: 16 }}>
      <div className="row" style={{ gap: 12 }}>
        <Avatar name={u.name} size="lg" userId={u.user_id} version={u.avatar_version} />
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <span style={{ fontWeight: 600 }}>{u.name}</span>
          <span className="subtle text-sm truncate">{u.email}</span>
        </div>
      </div>
      <div className="grid cols-2" style={{ gap: 12 }}>
        <div>
          <div className="field-label">Labeller ID</div>
          <div className="text-sm mono">{u.labeller_id}</div>
        </div>
        <div>
          <div className="field-label">Employee ID</div>
          <div className="text-sm mono">{u.emp_id || <span className="subtle">—</span>}</div>
        </div>
        <div>
          <div className="field-label">Role</div>
          <Badge variant="primary">{roleLabel(u.role)}</Badge>
        </div>
        <div>
          <div className="field-label">Shift</div>
          <div className="text-sm">{u.shift_name ? headingCase(u.shift_name) : <span className="subtle">—</span>}</div>
        </div>
        <div>
          <div className="field-label">Joined</div>
          <div className="text-sm">{formatDate(u.created_at)}</div>
        </div>
        <div>
          <div className="field-label">Status</div>
          <div className="row-tight">
            {u.is_active
              ? <Badge variant="success" dot>Active</Badge>
              : <Badge variant="danger" dot>Inactive</Badge>}
            {u.is_approved
              ? <Badge variant="success">Approved</Badge>
              : <Badge variant="warning">Pending</Badge>}
          </div>
        </div>
      </div>
      <div>
        <div className="field-label" style={{ marginBottom: 6 }}>Skills & badges</div>
        <SkillChips ids={u.skill_ids} skillName={skillName} />
      </div>
    </div>
  </Modal>
)

const EditUserModal = ({ user, roles, shifts, onClose, onSaved, toast }) => {
  const { user: currentUser, refreshSession } = useAuth()
  const { tx } = useTaxonomy()
  const canEditSkills = usePermission(PERMS.USERS_UPDATE)
  const [skills, setSkills] = useState(() => new Set(user.skill_ids || []))
  const [form, setForm] = useState({
    name: user.name || '',
    labeller_id: user.labeller_id || '',
    emp_id: user.emp_id || '',
    role_id: roles.find((r) => r.name === user.role)?.role_id || '',
    shift_id: user.shift_id || '',
    is_approved: user.is_approved,
    is_active: user.is_active,
  })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e) => {
    e.preventDefault()
    log.form('Update user submit', { id: user.user_id })
    setBusy(true); setErrors({})
    try {
      const payload = {
        name: form.name || undefined,
        labeller_id: form.labeller_id || undefined,
        emp_id: form.emp_id.trim(),
        role_id: form.role_id ? Number(form.role_id) : undefined,
        shift_id: form.shift_id ? Number(form.shift_id) : undefined,
        is_approved: form.is_approved,
        is_active: form.is_active,
      }
      await userApi.update(user.user_id, payload)
      const before = [...(user.skill_ids || [])].sort().join(',')
      if (canEditSkills && [...skills].sort().join(',') !== before) {
        await userApi.setSkills(user.user_id, [...skills])
      }
      toast.success(`${user.name} updated.`)
      // If you just edited your own account (role/active/approved can all
      // change what you're allowed to see), re-probe the session so the
      // sidebar/routes update immediately instead of needing a reload.
      if (user.user_id === currentUser?.user_id) await refreshSession()
      onSaved()
    } catch (e2) {
      const parsed = parseApiError(e2)
      if (parsed.field) setErrors({ [parsed.field]: parsed.message })
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not update user')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Edit ${user.name}`} size="md"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Save changes</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <Input label="Name" required value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} />
        <div className="grid cols-2">
          <Input label="Labeller ID" required value={form.labeller_id}
            onChange={(e) => set('labeller_id', e.target.value)} error={errors.labeller_id}
            hint="Letters, digits, _ or -. 2–50 chars."
          />
          <Input label="Employee ID" optional value={form.emp_id} placeholder="Company employee ID"
            onChange={(e) => set('emp_id', e.target.value)} error={errors.emp_id} />
        </div>
        <Select label="Role" value={form.role_id} onChange={(e) => set('role_id', e.target.value)}
          options={roles.map((r) => ({ value: r.role_id, label: roleLabel(r.name) }))}
        />
        <Select label="Shift" value={form.shift_id} onChange={(e) => set('shift_id', e.target.value)}
          options={shifts.filter((s) => s.is_active || s.shift_id === user.shift_id).map((s) => ({ value: s.shift_id, label: headingCase(s.name) + (s.is_active ? '' : ' (inactive)') }))}
        />
        {tx && (
          <MultiSelect label="Skills & badges" optional items={tx.items('skill')} selected={skills}
            onChange={canEditSkills ? setSkills : undefined} placeholder="Search skills to add…"
            emptyText="No skills defined yet — add them in Task Taxonomy → Skills." noneText="No skills yet."
            hint="Checked against a task's required skills when it is assigned." />
        )}
        <div className="row" style={{ gap: 16 }}>
          <label className="row-tight">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
            <span>Active</span>
          </label>
          <label className="row-tight">
            <input type="checkbox" checked={form.is_approved} onChange={(e) => set('is_approved', e.target.checked)} />
            <span>Approved</span>
          </label>
        </div>
      </form>
    </Modal>
  )
}

/** Shared "custom password" vs "generate temporary password" control,
 * used by both the create-user and reset-password forms. */
const PasswordModeFields = ({ mode, setMode, password, setPassword, error }) => (
  <div className="col" style={{ gap: 8 }}>
    <div className="field-label">Password</div>
    <div className="row" style={{ gap: 16 }}>
      <label className="row-tight">
        <input type="radio" name="pwmode" checked={mode === 'custom'} onChange={() => setMode('custom')} />
        <span>Set a password</span>
      </label>
      <label className="row-tight">
        <input type="radio" name="pwmode" checked={mode === 'generate'} onChange={() => setMode('generate')} />
        <span>Generate a temporary password</span>
      </label>
    </div>
    {mode === 'custom' ? (
      <Input
        type="text"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={error}
      />
    ) : (
      <p className="text-xs subtle" style={{ margin: 0 }}>
        A random password will be generated and shown to you once, to share
        with the user. They'll be required to change it on first login.
      </p>
    )}
  </div>
)

const CreateUserModal = ({ roles, shifts, onClose, onCreated, toast }) => {
  const [form, setForm] = useState({
    email: '', name: '', labeller_id: '', emp_id: '', role_id: '', shift_id: '',
  })
  const { tx } = useTaxonomy()
  const [skills, setSkills] = useState(() => new Set())
  const [pwMode, setPwMode] = useState('generate')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const validate = () => {
    const e = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Enter a valid email.'
    if (!form.name.trim()) e.name = 'Name is required.'
    if (!/^[A-Za-z0-9_-]{2,50}$/.test(form.labeller_id)) e.labeller_id = '2–50 chars: letters/digits/_/-.'
    if (form.emp_id.trim() && !/^[A-Za-z0-9_/.-]{1,50}$/.test(form.emp_id.trim())) e.emp_id = 'Letters, digits and _ - / . only.'
    if (!form.role_id) e.role_id = 'Pick a role.'
    if (!form.shift_id) e.shift_id = 'Pick a shift.'
    if (pwMode === 'custom' && password.length < 8) e.password = 'At least 8 characters.'
    setErrors(e); return Object.keys(e).length === 0
  }

  const submit = async (e) => {
    e.preventDefault()
    log.form('Create user submit')
    if (!validate()) return
    setBusy(true)
    try {
      const created = await userApi.create({
        ...form,
        emp_id: form.emp_id.trim() || null,
        skill_ids: [...skills],
        role_id: Number(form.role_id),
        shift_id: Number(form.shift_id),
        ...(pwMode === 'generate'
          ? { generate_password: true }
          : { password }),
      })
      toast.success(`${form.name} created.`)
      onCreated(created, created?.generated_password)
    } catch (e2) {
      const parsed = parseApiError(e2)
      if (parsed.field) setErrors({ [parsed.field]: parsed.message })
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not create user')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title="Create new user"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Create user</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <Input label="Email" type="email" required value={form.email}
          onChange={(e) => set('email', e.target.value)} error={errors.email} />
        <Input label="Full name" required value={form.name}
          onChange={(e) => set('name', e.target.value)} error={errors.name} />
        <div className="grid cols-2">
          <Input label="Labeller ID" required value={form.labeller_id}
            onChange={(e) => set('labeller_id', e.target.value)} error={errors.labeller_id}
            hint="Letters, digits, _ or -. 2–50 chars." />
          <Input label="Employee ID" optional value={form.emp_id} placeholder="Company employee ID"
            onChange={(e) => set('emp_id', e.target.value)} error={errors.emp_id} />
        </div>
        <div className="grid cols-2">
          <Select label="Role" required value={form.role_id}
            onChange={(e) => set('role_id', e.target.value)} error={errors.role_id}
            options={roles.map((r) => ({ value: r.role_id, label: roleLabel(r.name) }))}
          />
          <Select label="Shift" required value={form.shift_id}
            onChange={(e) => set('shift_id', e.target.value)} error={errors.shift_id}
            options={shifts.filter((s) => s.is_active).map((s) => ({ value: s.shift_id, label: headingCase(s.name) }))}
          />
        </div>
        <PasswordModeFields
          mode={pwMode} setMode={setPwMode}
          password={password} setPassword={setPassword}
          error={errors.password}
        />
        {tx && (
          <MultiSelect label="Skills & badges" optional items={tx.items('skill')} selected={skills}
            onChange={setSkills} placeholder="Search skills to add…"
            emptyText="No skills defined yet — add them in Task Taxonomy → Skills." noneText="No skills yet."
            hint="Checked against a task's required skills when it is assigned." />
        )}
        <p className="text-xs subtle" style={{ margin: 0 }}>
          This user signs in with this email and password.
        </p>
      </form>
    </Modal>
  )
}

const ResetPasswordModal = ({ user, onClose, onDone, toast }) => {
  const [pwMode, setPwMode] = useState('generate')
  const [password, setPassword] = useState('')
  const [error, setError] = useState()
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (pwMode === 'custom' && password.length < 8) {
      setError('At least 8 characters.')
      return
    }
    setBusy(true)
    try {
      const res = await userApi.resetPassword(user.user_id, pwMode === 'generate'
        ? { generate_password: true }
        : { password })
      toast.success(`Password reset for ${user.name}. They've been signed out everywhere.`)
      onDone(res?.generated_password)
    } catch (e2) {
      const parsed = parseApiError(e2)
      setError(parsed.field === 'password' ? parsed.message : undefined)
      toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not reset password')
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Reset password — ${user.name}`} size="md"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Reset password</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        <p className="text-sm muted" style={{ marginTop: 0 }}>
          This immediately signs {user.name} out of every device. They'll need
          to sign in again with the new password.
        </p>
        <PasswordModeFields
          mode={pwMode} setMode={setPwMode}
          password={password} setPassword={setPassword}
          error={error}
        />
      </form>
    </Modal>
  )
}

const GeneratedPasswordModal = ({ info, onClose }) => {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(info.password)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable — the password is still visible to select manually.
    }
  }

  return (
    <Modal open onClose={onClose} title="Temporary password generated" size="md"
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="col" style={{ gap: 12 }}>
        <p className="text-sm muted" style={{ margin: 0 }}>
          Share this with <strong>{info.forName || info.forEmail}</strong> now — it
          will not be shown again. They'll be asked to change it on first login.
        </p>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <code className="mono" style={{
            background: 'var(--color-surface-hover)', padding: '10px 14px',
            borderRadius: 8, fontSize: 15, letterSpacing: 0.5, flex: 1,
          }}>{info.password}</code>
          <Button size="sm" variant="secondary" onClick={copy}>
            {copied ? 'Copied!' : 'Copy'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export default UsersPage
