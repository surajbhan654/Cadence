import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, CardBody } from '../components/common/Card'
import Avatar from '../components/common/Avatar'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import PasswordInput from '../components/common/PasswordInput'
import { IconShield } from '../components/common/Icons'
import PageHeader from '../components/layout/PageHeader'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../context/ConfirmContext'
import { useToast } from '../hooks/useToast'
import { parseApiError, apiErrorToast } from '../utils/errorMessages'
import { roleLabel, headingCase } from '../utils/format'
import log from '../utils/logger'
import { userApi } from '../api/users'
import { compressAvatar, primeAvatar, forgetAvatar } from '../utils/avatarCache'

/**
 * Your picture: hover (or tap) it to upload a new one - an upload icon shows
 * over it. Compressed in the browser first. "Remove" sits under your badges.
 */
const usePhoto = () => {
  const { user, refreshSession } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const inputRef = React.useRef(null)

  const onPick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const dataUrl = await compressAvatar(file)
      const { avatar_version: v } = await userApi.uploadAvatar(dataUrl)
      primeAvatar(user.user_id, v, dataUrl) // shown straight away, no re-download
      await refreshSession()
      toast.success('Profile picture updated.')
    } catch (err) {
      apiErrorToast(toast, err, err?.message || 'Could not update the picture')
    } finally { setBusy(false) }
  }
  const onRemove = async () => {
    if (!(await confirm({
      title: 'Remove profile picture?',
      message: 'Are you sure you want to remove your profile picture? Your initials will be shown instead.',
      confirmLabel: 'Remove',
    }))) return
    setBusy(true)
    try {
      await userApi.removeAvatar()
      forgetAvatar(user.user_id)
      await refreshSession()
      toast.success('Profile picture removed.')
    } catch (err) {
      apiErrorToast(toast, err, 'Could not remove the picture')
    } finally { setBusy(false) }
  }
  return { user, busy, inputRef, onPick, onRemove }
}

const PhotoPicker = ({ photo: { user, busy, inputRef, onPick } }) => {
  const label = user?.avatar_version ? 'Change photo' : 'Upload photo'
  return (
    <button type="button" className={`avatar-upload${busy ? ' busy' : ''}`} disabled={busy}
      onClick={() => inputRef.current?.click()} title={label} aria-label={label}>
      <Avatar name={user?.name} size="xl" userId={user?.user_id} version={user?.avatar_version} />
      <span className="avatar-upload-overlay" aria-hidden="true">
        {busy ? <span className="spinner" /> : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></svg>
        )}
      </span>
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onPick} />
    </button>
  )
}

/** One labelled value in the Account details grid. */
const Detail = ({ label, value, mono }) => (
  <div className="profile-detail">
    <dt>{label}</dt>
    <dd className={mono && value ? 'mono' : undefined}>{value || <span className="subtle">Not set</span>}</dd>
  </div>
)

const ChangePasswordCard = () => {
  const { changePassword, user } = useAuth()
  const toast = useToast()
  const [form, setForm] = useState({ current: '', next: '', confirm: '' })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e) => {
    e.preventDefault()
    log.form('Change password submit')
    const errs = {}
    if (!form.current) errs.current = 'Enter your current password.'
    if (form.next.length < 8) errs.next = 'At least 8 characters.'
    if (form.next !== form.confirm) errs.confirm = "Passwords don't match."
    setErrors(errs)
    if (Object.keys(errs).length) return

    setBusy(true)
    try {
      await changePassword(form.current, form.next)
      toast.success('Password changed. You stay signed in on this device.')
      setForm({ current: '', next: '', confirm: '' })
    } catch (err) {
      const parsed = parseApiError(err)
      if (parsed.status === 401) {
        setErrors({ current: 'Current password is incorrect.' })
      } else {
        toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : 'Could not change password')
      }
    } finally {
      setBusy(false)
    }
  }

  const longEnough = form.next.length >= 8
  const matches = !!form.next && form.next === form.confirm

  // Settings layout: what this is on the left, a compact form on the right
  // (stacks on narrow screens).
  return (
    <Card>
      <CardBody>
        {user?.must_change_password && (
          <div className="alert warning" style={{ marginBottom: 20 }}>
            <div className="grow">
              <strong style={{ display: 'block', marginBottom: 2 }}>
                Please set your own password
              </strong>
              <span className="text-sm">
                You're using a temporary password an admin generated. Set a new
                one below to finish setting up your account.
              </span>
            </div>
          </div>
        )}
        <div className="pw-settings">
          <div className="pw-intro">
            <span className="pw-icon"><IconShield width={20} height={20} /></span>
            <h3>Password</h3>
            <p>Change the password you use to sign in. You stay signed in on this device.</p>
          </div>
          <form onSubmit={submit} className="pw-form" noValidate>
            <PasswordInput
              label="Current password" autoComplete="current-password"
              value={form.current} onChange={(e) => set('current', e.target.value)}
              error={errors.current}
            />
            <PasswordInput
              label="New password" autoComplete="new-password"
              value={form.next} onChange={(e) => set('next', e.target.value)}
              error={errors.next}
            />
            <PasswordInput
              label="Confirm new password" autoComplete="new-password"
              value={form.confirm} onChange={(e) => set('confirm', e.target.value)}
              error={errors.confirm}
            />
            <ul className="pw-rules" aria-live="polite">
              <li className={longEnough ? 'ok' : ''}>At least 8 characters</li>
              <li className={matches ? 'ok' : ''}>Both new passwords match</li>
            </ul>
            <div className="pw-actions">
              <Button type="submit" loading={busy}>Update password</Button>
            </div>
          </form>
        </div>
      </CardBody>
    </Card>
  )
}

const TABS = [
  { key: 'profile',  label: 'Profile',  desc: 'Your account details and role.' },
  { key: 'security', label: 'Security', desc: 'Change the password you sign in with.' },
]

const ProfilePage = () => {
  const { user, logout } = useAuth()
  const photo = usePhoto()
  const toast = useToast()
  const navigate = useNavigate()
  const [tab, setTab] = useState('profile')

  const onLogout = async () => {
    log.ui('Profile: logout clicked')
    toast.info('You have been signed out.')
    await logout()
    navigate('/login', { replace: true })
  }

  const activeDesc = TABS.find((t) => t.key === tab)?.desc

  return (
    <>
      <PageHeader
        title="My profile"
        description="Your account details and password."
      />

      <div className="tabbar" role="tablist" aria-label="Profile sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`tabbar-btn${tab === t.key ? ' active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {activeDesc && <p className="text-sm muted tabbar-desc">{activeDesc}</p>}

      {tab === 'profile' && (
        <div className="profile-stack">
          {/* who you are */}
          <Card className="profile-hero">
            <div className="profile-hero-band" aria-hidden="true" />
            <div className="profile-hero-body">
              <div className="profile-hero-photo">
                <PhotoPicker photo={photo} />
                {user?.avatar_version && (
                  <button type="button" className="link-btn profile-remove" disabled={photo.busy} onClick={photo.onRemove}>
                    Remove photo
                  </button>
                )}
              </div>
              <div className="profile-hero-who">
                <h2>{user?.name || '—'}</h2>
                <span className="profile-hero-email">{user?.email}</span>
                <div className="row-tight" style={{ marginTop: 10 }}>
                  <Badge variant="primary">{roleLabel(user?.role) || 'No role'}</Badge>
                  {user?.is_approved
                    ? <Badge variant="success">Approved</Badge>
                    : <Badge variant="warning">Pending approval</Badge>}
                  {user?.is_active
                    ? <Badge variant="success" dot>Active</Badge>
                    : <Badge variant="danger" dot>Inactive</Badge>}
                </div>
              </div>
              <Button variant="secondary" className="profile-signout" onClick={onLogout}>Sign out</Button>
            </div>
          </Card>

          {/* the rest of the account, as compact tiles */}
          <Card>
            <CardBody>
              <h3 className="profile-section-title">Account details</h3>
              <dl className="profile-details">
                <Detail label="Employee ID" mono value={user?.emp_id} />
                <Detail label="Labeller ID" mono value={user?.labeller_id} />
                <Detail label="Shift" value={user?.shift_name ? headingCase(user.shift_name) : null} />
                <Detail label="Role" value={roleLabel(user?.role)} />
              </dl>
            </CardBody>
          </Card>
        </div>
      )}

      {tab === 'security' && <ChangePasswordCard />}
    </>
  )
}

export default ProfilePage
