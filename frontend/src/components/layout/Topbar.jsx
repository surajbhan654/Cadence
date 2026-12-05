import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import Avatar from '../common/Avatar'
import { useAuth } from '../../hooks/useAuth'
import { roleLabel } from '../../utils/format'
import log from '../../utils/logger'
import NavToggle from './NavToggle'
import { useTheme } from '../../hooks/useTheme'
import { headingCase } from '../../utils/format'

const ROUTE_TITLES = [
  ['/',                  'Dashboard'],
  ['/my-assignments',    'My assignments'],
  ['/tasks',             'Task'],
  ['/taxonomy',          'Task taxonomy'],
  ['/qa-feedback',       'QA feedback'],
  ['/users',             'Users'],
  ['/shifts',            'Shifts'],
  ['/roles',             'Roles & permissions'],
  ['/reports',           'Reports'],
  ['/profile',           'My profile'],
]

const titleFor = (path) => {
  // longest prefix wins
  const match = ROUTE_TITLES
    .filter(([p]) => path === p || path.startsWith(p + '/'))
    .sort((a, b) => b[0].length - a[0].length)[0]
  return match?.[1] || 'Cadence'
}

/** Top-right account menu: collapsed shows only avatar + name + role.
 * Click to expand full details (email, labeller id) + logout. This is the
 * ONLY place account/logout controls live — there is no duplicate in the
 * sidebar, which avoids the responsiveness issue that used to hide the
 * sidebar's own copy at ~90-100% browser zoom. */
const AccountMenu = () => {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const onLogout = async () => {
    log.ui('Account menu: logout clicked')
    setOpen(false)
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="account-menu" ref={rootRef}>
      <button
        type="button"
        className="account-menu-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <Avatar name={user?.name} userId={user?.user_id} version={user?.avatar_version} />
        <div className="col" style={{ gap: 0, textAlign: 'left' }}>
          <span className="text-sm" style={{ fontWeight: 600 }}>{user?.name || 'Account'}</span>
          <span className="subtle text-xs">{roleLabel(user?.role) || '—'}</span>
        </div>
        <span className="account-menu-caret" aria-hidden="true">▾</span>
      </button>

      {open && (
        <div className="account-menu-panel" role="menu">
          <div className="account-menu-header">
            <Avatar name={user?.name} size="lg" userId={user?.user_id} version={user?.avatar_version} />
            <div className="col" style={{ gap: 2 }}>
              <span style={{ fontWeight: 600 }}>{user?.name}</span>
              <span className="subtle text-xs">{user?.email}</span>
              <span className="subtle text-xs">{roleLabel(user?.role)}</span>
            </div>
          </div>
          <Link
            to="/profile"
            className="account-menu-item"
            role="menuitem"
            onClick={() => setOpen(false)}
          >
            View full profile
          </Link>
          <button
            type="button"
            className="account-menu-item danger"
            role="menuitem"
            onClick={onLogout}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

/** Shown in the top bar while someone is in the recorder or QA view. */
const ViewBadge = () => {
  const { viewAs, setViewAs } = useAuth()
  const navigate = useNavigate()
  if (!viewAs) return null
  return (
    <div className={`recorder-view-badge view-${viewAs}`} role="status">
      <span className="dot" aria-hidden="true" />
      <span>{viewAs === 'qa' ? 'QA view' : 'Recorder view'}</span>
      <button type="button" onClick={() => { setViewAs(null); navigate('/') }}>Exit</button>
    </div>
  )
}

/** Sun / moon button: switches light and dark mode (remembered). */
const ThemeToggle = () => {
  const { theme, toggle } = useTheme()
  const dark = theme === 'dark'
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={label} title={label}>
      {dark ? (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        </svg>
      )}
    </button>
  )
}

const Topbar = ({ onMenuClick, menuOpen }) => {
  const { pathname } = useLocation()
  const title = titleFor(pathname)

  return (
    <header className="topbar" role="banner">
      {/* only shown when the window is too narrow for the sidebar */}
      <NavToggle className="mobile-menu-btn" onClick={onMenuClick} expanded={!!menuOpen}
        label={menuOpen ? 'Close menu' : 'Open menu'} />
      <div className="topbar-title">{headingCase(title)}</div>
      <ViewBadge />
      <div className="grow" />
      <ThemeToggle />
      <AccountMenu />
    </header>
  )
}

export default Topbar
