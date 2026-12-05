import React, { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import PermissionGate from '../auth/PermissionGate'
import { PERMS } from '../../utils/permissions'
import {
  IconDashboard, IconClipboardCheck, IconTask,
  IconQaCheck, IconUsers, IconClock, IconShield, IconLayers,
  IconSwitchView, IconArrowBack, IconFlag,
} from '../common/Icons'
import NavToggle from './NavToggle'
import { headingCase } from '../../utils/format'

const linkClass = ({ isActive }) =>
  'sidebar-link' + (isActive ? ' active' : '')

/** A nav link; in the collapsed rail only the icon shows and the name
 *  becomes a tooltip. */
const Item = ({ to, end, icon, label, collapsed }) => (
  <NavLink to={to} end={end} className={linkClass} title={collapsed ? label : undefined} aria-label={collapsed ? label : undefined}>
    <span className="icon">{icon}</span> <span className="sidebar-label">{headingCase(label)}</span>
  </NavLink>
)

const viewName = (role) => (role === 'qa' ? 'QA view' : role === 'recorder' ? 'my view' : 'admin view')

// The views someone can switch to, and where each one opens.
const VIEWS = [
  { id: 'recorder', label: 'Recorder view', to: '/my-assignments', can: 'canUseRecorderView',
    hint: 'Work your own assigned tasks as a recorder', icon: <IconSwitchView /> },
  { id: 'qa', label: 'QA view', to: '/', can: 'canUseQaView',
    hint: 'Review the recordings sent to you', icon: <IconQaCheck /> },
]

/** Bottom-left: switch to the recorder / QA view, or back to your own. */
const ViewSwitch = ({ collapsed, onNavigate }) => {
  const auth = useAuth()
  const { user, viewAs, setViewAs } = auth
  const navigate = useNavigate()
  const go = (view, to) => { setViewAs(view); navigate(to); onNavigate?.() }

  if (viewAs) {
    const label = `Back to ${viewName(user?.role)}`
    return (
      <div className="sidebar-footer">
        <button type="button" className="sidebar-view-switch on" onClick={() => go(null, '/')}
          title={collapsed ? label : undefined} aria-label={label}>
          <span className="icon"><IconArrowBack /></span>
          <span className="sidebar-label">{headingCase(label)}</span>
        </button>
      </div>
    )
  }
  const available = VIEWS.filter((v) => auth[v.can])
  if (!available.length) return null
  const buttons = available.map((v) => (
        <button key={v.id} type="button" className="sidebar-view-switch" onClick={() => go(v.id, v.to)}
          title={collapsed ? v.label : undefined} aria-label={v.label}>
          <span className="icon">{v.icon}</span>
          <span className="sidebar-label">{v.label}</span>
        </button>
  ))
  // Icon rail: no room for a heading - the view icons stay visible.
  if (collapsed) return <div className="sidebar-footer">{buttons}</div>
  return <SwitchViewGroup>{buttons}</SwitchViewGroup>
}

/** 'Switch view' heading that folds the view buttons away (closed by default). */
const SwitchViewGroup = ({ children }) => {
  const [open, setOpen] = useState(false)
  return (
    <div className={`sidebar-footer switch-group${open ? ' open' : ''}`}>
      <button type="button" className="switch-group-head" onClick={() => setOpen((o) => !o)}
        aria-expanded={open} aria-controls="switch-view-list">
        <span className="icon"><IconSwitchView /></span>
        <span className="sidebar-label">Switch view</span>
        <svg className="switch-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
      </button>
      {open && <div id="switch-view-list" className="switch-group-list">{children}</div>}
    </div>
  )
}

const ADMIN_OPEN_KEY = 'orbit.nav.adminOpen'
const ADMIN_PATHS = ['/users', '/shifts', '/roles', '/qa-routing', '/reports']

/**
 * Section whose heading folds its links away - closed by default, the
 * choice remembered in this browser. It opens by itself when you land on
 * one of its pages, so the current page is never hidden. In the icon rail
 * the links always show (there's no heading to click).
 */
const FoldSection = ({ id, label, storageKey, paths, collapsed, children }) => {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(storageKey) === '1' } catch { return false }
  })
  const here = paths.some((p) => pathname === p || pathname.startsWith(p + '/'))
  useEffect(() => { if (here) setOpen(true) }, [here])
  const toggle = () => setOpen((o) => {
    try { localStorage.setItem(storageKey, o ? '0' : '1') } catch { /* private mode */ }
    return !o
  })
  if (collapsed) {
    return (
      <div>
        <div className="sidebar-section-label">{label}</div>
        <nav className="sidebar-nav" aria-label={label}>{children}</nav>
      </div>
    )
  }
  return (
    <div className={`sidebar-fold${open ? ' open' : ''}`}>
      <button type="button" className="sidebar-section-label sidebar-fold-head" onClick={toggle}
        aria-expanded={open} aria-controls={id}>
        <span>{label}</span>
        <svg className="switch-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
      </button>
      {open && <nav id={id} className="sidebar-nav sidebar-fold-list" aria-label={label}>{children}</nav>}
    </div>
  )
}

const Sidebar = ({ collapsed = false, mobileOpen = false, onToggle, toggleLabel, onNavigate }) => {
  // Someone with the QA view reviews from inside it - QA Feedback stays out
  // of their own (admin / super admin) menu.
  const { canUseQaView, viewAs } = useAuth()
  const showQaFeedback = !canUseQaView || viewAs === 'qa'
  return (
    <aside
      className={`sidebar${mobileOpen ? ' mobile-open' : ''}${collapsed ? ' collapsed' : ''}`}
      aria-label="Primary"
      onClick={(e) => {
        // Close the mobile drawer after tapping any nav link (not the
        // section headers, but harmless if it fires there too).
        if (e.target.closest('a')) onNavigate?.()
      }}
    >
      <div className="sidebar-brand">
        <NavToggle className="on-dark" onClick={onToggle} expanded={!collapsed} label={toggleLabel} />
        <span className="sidebar-label">Cadence</span>
      </div>

      <PermissionGate
        permission={[PERMS.DASHBOARD_VIEW, PERMS.MY_ASSIGNMENTS_VIEW]}
      >
        <div>
          <div className="sidebar-section-label">Overview</div>
          <nav className="sidebar-nav" aria-label="Overview">
            <PermissionGate permission={PERMS.DASHBOARD_VIEW}>
              <Item to="/" end icon={<IconDashboard />} label="Dashboard" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.MY_ASSIGNMENTS_VIEW}>
              <Item to="/my-assignments" icon={<IconClipboardCheck />} label="Assigned Tasks" collapsed={collapsed} />
            </PermissionGate>
          </nav>
        </div>
      </PermissionGate>

      <PermissionGate
        permission={[PERMS.TASKS_LIST, PERMS.TAXONOMY_MANAGE, PERMS.QA_LIST]}
      >
        <div>
          <div className="sidebar-section-label">Operations</div>
          <nav className="sidebar-nav" aria-label="Operations">
            <PermissionGate permission={PERMS.TASKS_LIST}>
              <Item to="/tasks" icon={<IconTask />} label="Task" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.TAXONOMY_MANAGE}>
              <Item to="/taxonomy" icon={<IconLayers />} label="Task Taxonomy" collapsed={collapsed} />
            </PermissionGate>
            {showQaFeedback && (
              <PermissionGate permission={PERMS.QA_LIST}>
                <Item to="/qa-feedback" icon={<IconQaCheck />} label="QA Feedback" collapsed={collapsed} />
              </PermissionGate>
            )}
          </nav>
        </div>
      </PermissionGate>

      <PermissionGate
        permission={[PERMS.USERS_LIST, PERMS.SHIFTS_LIST, PERMS.ROLES_LIST, PERMS.QA_ROUTING, PERMS.REPORTS_MANAGE]}
      >
        <FoldSection id="nav-admin" label="Administration" storageKey={ADMIN_OPEN_KEY} paths={ADMIN_PATHS} collapsed={collapsed}>
            <PermissionGate permission={PERMS.USERS_LIST}>
              <Item to="/users" icon={<IconUsers />} label="Users" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.SHIFTS_LIST}>
              <Item to="/shifts" icon={<IconClock />} label="Shifts" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.ROLES_LIST}>
              <Item to="/roles" icon={<IconShield />} label="Roles & Permissions" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.QA_ROUTING}>
              <Item to="/qa-routing" icon={<IconQaCheck />} label="QA Assignment" collapsed={collapsed} />
            </PermissionGate>
            <PermissionGate permission={PERMS.REPORTS_MANAGE}>
              <Item to="/reports" icon={<IconFlag />} label="Reports" collapsed={collapsed} />
            </PermissionGate>
        </FoldSection>
      </PermissionGate>

      <ViewSwitch collapsed={collapsed} onNavigate={onNavigate} />
    </aside>
  )
}

export default Sidebar
