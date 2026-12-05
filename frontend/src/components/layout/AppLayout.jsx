import React, { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, Link } from 'react-router-dom'
import Sidebar from './Sidebar'
import SidebarResizer, { RAIL_W, MIN_W, MAX_W, DEFAULT_W, SNAP_W } from './SidebarResizer'
import Topbar from './Topbar'
import ReportIssueButton from '../reports/ReportIssueButton'
import { VOICE_ACTION_EVENT } from '../voice/VoiceAgent'
import Spinner from '../common/Spinner'
import { useAuth } from '../../hooks/useAuth'
import { useToast } from '../../hooks/useToast'
import log from '../../utils/logger'

/** Scoped to the content area only - Sidebar/Topbar stay mounted while a
 * lazily-loaded page chunk is fetched, so switching pages never looks like
 * a full app reload. */
const ContentFallback = () => (
  <div className="content-loading">
    <Spinner size="lg" />
  </div>
)

// Below this width the sidebar hides completely (opened from the top bar's
// ☰ as a slide-in drawer). Keep in sync with the @media rules in index.css.
const NARROW_QUERY = '(max-width: 1099px)'
const COLLAPSED_KEY = 'orbit.sidebar.collapsed'
const WIDTH_KEY = 'orbit.sidebar.width'

const useNarrow = () => {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(NARROW_QUERY)
    const on = (e) => setNarrow(e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

/**
 * Authenticated application shell:
 *   [ sidebar | topbar      ]
 *              [ page content ]
 *
 * Wide windows: the ☰ beside the Cadence logo collapses the sidebar to an
 * icon rail, and dragging its right border resizes it (SidebarResizer) -
 * both remembered per browser. Narrow windows: the sidebar hides and
 * the top bar's ☰ opens it as a drawer that closes on navigation or a tap
 * outside.
 */
const AppLayout = () => {
  const location = useLocation()
  const { user, viewLost, setViewAs } = useAuth()
  const toast = useToast()
  const narrow = useNarrow()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === '1' } catch { return false }
  })
  // Open width, set by dragging the menu's right border (remembered too).
  const [width, setWidth] = useState(() => {
    try {
      const w = Number(localStorage.getItem(WIDTH_KEY))
      return w >= MIN_W && w <= MAX_W ? w : DEFAULT_W
    } catch { return DEFAULT_W }
  })
  const [liveWidth, setLiveWidth] = useState(null) // while dragging
  const dragging = liveWidth != null
  // while dragging, narrower than the snap point already shows the icon rail
  const railed = !narrow && (dragging ? liveWidth < SNAP_W : collapsed)
  const shownWidth = dragging ? liveWidth : collapsed ? RAIL_W : width

  const saveCollapsed = (c) => {
    setCollapsed(c)
    try { localStorage.setItem(COLLAPSED_KEY, c ? '1' : '0') } catch { /* private mode */ }
  }
  const toggleCollapsed = () => saveCollapsed(!collapsed)
  const finishResize = ({ width: w, collapsed: c }) => {
    setLiveWidth(null)
    setWidth(w)
    try { localStorage.setItem(WIDTH_KEY, String(w)) } catch { /* private mode */ }
    saveCollapsed(c)
  }

  // Dialogs are portalled to <body>; they read the sidebar's width from here.
  useEffect(() => {
    const root = document.documentElement
    root.dataset.sidebar = narrow ? 'hidden' : railed ? 'collapsed' : 'expanded'
    if (narrow) root.style.removeProperty('--sidebar-offset')
    else root.style.setProperty('--sidebar-offset', `${shownWidth}px`)
  }, [narrow, railed, shownWidth])
  // Their recorder / QA view was turned off for their role while in it.
  const lostNoticeShown = useRef(false) // once, even if effects run twice
  useEffect(() => {
    if (!viewLost) { lostNoticeShown.current = false; return }
    setViewAs(null)
    if (!lostNoticeShown.current) {
      lostNoticeShown.current = true
      toast.info('This view has been turned off for your role.', 'Back to your own view')
    }
  }, [viewLost]) // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving narrow mode closes a drawer that was left open.
  useEffect(() => { if (!narrow) setMobileNavOpen(false) }, [narrow])

  useEffect(() => {
    log.route('Navigation', { pathname: location.pathname, search: location.search })
    setMobileNavOpen(false) // close the drawer whenever the route changes
  }, [location.pathname, location.search])

  // After the voice agent changes something, remount the page so it shows
  // the new data (the agent panel lives outside it and keeps its session).
  const [pageKey, setPageKey] = useState(0)
  useEffect(() => {
    const bump = () => setPageKey((k) => k + 1)
    window.addEventListener(VOICE_ACTION_EVENT, bump)
    return () => window.removeEventListener(VOICE_ACTION_EVENT, bump)
  }, [])

  return (
    <div className="app-shell" data-collapsed={railed} data-mobile-nav-open={mobileNavOpen}
      data-resizing={dragging || undefined}
      style={narrow ? undefined : { gridTemplateColumns: `${shownWidth}px minmax(0, 1fr)` }}>
      <Sidebar
        collapsed={railed}
        mobileOpen={mobileNavOpen}
        onToggle={narrow ? () => setMobileNavOpen(false) : toggleCollapsed}
        toggleLabel={narrow ? 'Close menu' : railed ? 'Expand menu' : 'Collapse menu'}
        onNavigate={() => setMobileNavOpen(false)}
      />
      {!narrow && (
        <SidebarResizer width={width} collapsed={collapsed} live={liveWidth}
          onLive={setLiveWidth} onDone={finishResize} onToggle={toggleCollapsed} />
      )}
      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <div className="app-main">
        <Topbar onMenuClick={() => setMobileNavOpen((o) => !o)} menuOpen={mobileNavOpen} />
        {user?.must_change_password && location.pathname !== '/profile' && (
          <div className="alert warning" role="alert" style={{ margin: '12px 20px 0' }}>
            <div className="grow text-sm">
              You're signed in with a temporary password.{' '}
              <Link to="/profile" style={{ fontWeight: 600, textDecoration: 'underline' }}>
                Set your own password
              </Link>{' '}
              to finish setting up your account.
            </div>
          </div>
        )}
        <main id="main" className="app-content" tabIndex={-1}>
          <Suspense fallback={<ContentFallback />}>
            <Outlet key={pageKey} />
          </Suspense>
        </main>
        <ReportIssueButton />
      </div>
    </div>
  )
}

export default AppLayout
