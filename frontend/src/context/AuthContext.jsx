import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { authApi } from '../api/auth'
import { clearApiCache } from '../hooks/useApi'
import log from '../utils/logger'
import { parseApiError } from '../utils/errorMessages'
import { hasPermission as _hasPermission, PERMS, RECORDER_VIEW_PERMS, QA_VIEW_PERMS } from '../utils/permissions'
import {
  ACCESS_TOKEN_STORAGE_KEY,
  AUTH_EVENT,
  AUTH_SYNC_STORAGE_KEY,
  AUTH_TOKEN_REFRESHED_EVENT,
  broadcastAuthSync,
  setActingView,
} from '../utils/axios'

export const AuthContext = createContext(null)

// 60s safety margin: refresh ahead of actual expiry to avoid races.
const REFRESH_SAFETY_MS = 60_000

export const AuthProvider = ({ children }) => {
  const [user, setUser]           = useState(null)
  const [accessToken, setToken]   = useState(null)
  const [status, setStatus]       = useState('checking') // 'checking' | 'authenticated' | 'anonymous'
  const [error, setError]         = useState(null)
  const refreshTimerRef           = useRef(null)
  const mountedRef                = useRef(true)

  /* -------- Token expiry scheduling ------------------------------------- */

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
    }
  }, [])

  const scheduleRefresh = useCallback((expiresInSec) => {
    clearRefreshTimer()
    if (!expiresInSec || expiresInSec <= 0) return
    const delay = Math.max(5_000, expiresInSec * 1000 - REFRESH_SAFETY_MS)
    log.auth('Scheduling silent refresh', { inMs: delay })
    refreshTimerRef.current = setTimeout(() => {
      // Best-effort proactive refresh; failures fall through to interceptor.
      refreshAccessToken().catch((e) =>
        log.warn('Proactive refresh failed', e?.response?.status),
      )
    }, delay)
  }, [clearRefreshTimer]) // eslint-disable-line react-hooks/exhaustive-deps

  /* -------- Local state helpers ----------------------------------------- */

  // Cached API data belongs to one signed-in user - drop it whenever that
  // changes (login as someone else, logout), but not on a token refresh.
  const cacheOwnerRef = useRef(null)
  const applySession = useCallback((data) => {
    const uid = data.user?.user_id ?? null
    if (cacheOwnerRef.current !== uid) { clearApiCache(); cacheOwnerRef.current = uid }
    setToken(data.access_token)
    sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, data.access_token)
    setUser(data.user || null)
    setStatus('authenticated')
    setError(null)
    scheduleRefresh(data.expires_in)
    broadcastAuthSync()
    log.state('Auth state -> authenticated', { user: data.user?.email })
  }, [scheduleRefresh])

  const clearSession = useCallback(() => {
    clearApiCache()
    cacheOwnerRef.current = null
    sessionStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
    setToken(null)
    setUser(null)
    setStatus('anonymous')
    clearRefreshTimer()
    broadcastAuthSync()
    log.state('Auth state -> anonymous')
  }, [clearRefreshTimer])

  /* -------- Bootstrap: try to restore session via cookie ---------------- */

  useEffect(() => {
    mountedRef.current = true
    let cancelled = false
    log.auth('Bootstrap: probing /auth/session')

    authApi.getSession()
      .then((data) => {
        if (cancelled) return
        log.auth('Bootstrap: session restored', { user: data.user?.email })
        applySession(data)
      })
      .catch((err) => {
        if (cancelled) return
        const parsed = parseApiError(err)
        // 401 here just means "no active session" — that's fine.
        if (parsed.status === 401) {
          log.auth('Bootstrap: no active session')
        } else {
          log.error('Bootstrap: session probe failed', parsed)
        }
        clearSession()
      })

    return () => {
      cancelled = true
      mountedRef.current = false
      clearRefreshTimer()
    }
  }, [applySession, clearSession, clearRefreshTimer])

  /* -------- Listen for forced-logout broadcasts from axios -------------- */

  useEffect(() => {
    const handler = (e) => {
      log.auth('AuthContext received forced-logout event', e.detail)
      clearSession()
      setError({
        code: 'session_expired',
        message: 'Your session has expired. Please sign in again.',
      })
    }
    window.addEventListener(AUTH_EVENT, handler)
    return () => window.removeEventListener(AUTH_EVENT, handler)
  }, [clearSession])

  /* -------- Multi-tab sync via localStorage ping ------------------------ */

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== AUTH_SYNC_STORAGE_KEY) return
      log.auth('Cross-tab auth change detected, re-probing session')
      authApi.getSession()
        .then((data) => mountedRef.current && applySession(data))
        .catch(() => mountedRef.current && clearSession())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [applySession, clearSession])

  /* -------- Keep React state in sync after axios silent refresh --------- */

  useEffect(() => {
    const onTokenRefreshed = (e) => {
      const { access_token, expires_in } = e.detail || {}
      if (!access_token) return
      log.auth('AuthContext syncing token from silent refresh')
      setToken(access_token)
      sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, access_token)
      scheduleRefresh(expires_in)
    }
    window.addEventListener(AUTH_TOKEN_REFRESHED_EVENT, onTokenRefreshed)
    return () => window.removeEventListener(AUTH_TOKEN_REFRESHED_EVENT, onTokenRefreshed)
  }, [scheduleRefresh])

  /* -------- Actions ----------------------------------------------------- */

  const loginWithPassword = useCallback(async (email, password) => {
    log.auth('Login: starting email/password flow')
    try {
      const data = await authApi.passwordLogin(email, password)
      log.auth('Login: backend accepted credentials', { expiresIn: data.expires_in })
      sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, data.access_token)
      setToken(data.access_token)
      const sess = await authApi.getSession()
      applySession(sess)
      return sess.user
    } catch (err) {
      const parsed = parseApiError(err)
      log.error('Password login failed', parsed)
      clearSession()
      setError(parsed)
      throw err
    }
  }, [applySession, clearSession])

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    log.auth('Change password: starting')
    await authApi.changePassword(currentPassword, newPassword)
    // Backend also revokes other sessions; refresh our own local user flag
    // so the "please change your password" banner clears immediately.
    setUser((u) => (u ? { ...u, must_change_password: false } : u))
  }, [])

  const logout = useCallback(async () => {
    log.auth('Logout: starting')
    try { await authApi.logout() }
    catch (e) { log.warn('Logout: server call failed (continuing)', e?.response?.status) }
    finally { clearSession() }
  }, [clearSession])

  const refreshAccessToken = useCallback(async () => {
    log.auth('Manual refresh requested')
    try {
      const data = await authApi.refreshToken()
      setToken(data.access_token)
      sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, data.access_token)
      scheduleRefresh(data.expires_in)
      log.auth('Manual refresh: success')
      return data
    } catch (err) {
      log.error('Manual refresh: failed', err?.response?.status)
      clearSession()
      throw err
    }
  }, [clearSession, scheduleRefresh])

  const refreshSession = useCallback(async () => {
    // Re-probes /auth/session and applies the fresh user + permissions
    // in place - unlike refreshAccessToken (which only rotates the access
    // token), this picks up permission/role changes made elsewhere (e.g.
    // editing a role's permissions, or a user's own role) without needing
    // a full page reload. applySession() also broadcasts to other tabs.
    try {
      const data = await authApi.getSession()
      applySession(data)
      log.auth('Session refresh: success')
      return data
    } catch (err) {
      log.warn('Session refresh: failed (leaving current state as-is)', err?.response?.status)
    }
  }, [applySession])

  /* -------- Recorder view / QA view ------------------------------------ */
  // Someone holding recorder_mode.use / qa_mode.use (e.g. an admin) can
  // switch the whole app to the recorder's or the QA reviewer's screens.
  // Remembered per user in this browser; drops back automatically if the
  // permission is revoked. While on, every permission check answers as that
  // role would, so menus, routes and page sections all follow.
  const canUseRecorderView = !!user && _hasPermission(user, PERMS.RECORDER_MODE)
  const canUseQaView = !!user && _hasPermission(user, PERMS.QA_MODE)
  const viewKey = user ? `orbit.viewMode.${user.user_id}` : null
  // Read the saved choice during render (not in an effect), so the very
  // first render after a reload already knows it - route guards run then.
  const [viewChoice, setViewChoice] = useState({}) // { [viewKey]: 'recorder' | 'qa' | null } set this session
  let wantedView = null
  if (viewKey) {
    if (viewKey in viewChoice) wantedView = viewChoice[viewKey]
    else {
      try { const v = localStorage.getItem(viewKey); wantedView = v === 'recorder' || v === 'qa' ? v : null } catch { /* private mode */ }
    }
  }
  const allowed = { recorder: canUseRecorderView, qa: canUseQaView }
  const viewAs = wantedView && allowed[wantedView] ? wantedView : null
  // Every request says which view it's for (set during render, before any
  // child's fetch) - the server hides names in the recorder / QA view.
  setActingView(viewAs)
  // Blind review: names of the recorder / QA reviewer - only in the admin's
  // own view; in the recorder / QA view an admin sees what that role sees.
  const canSeeIdentities = !!user && !viewAs && _hasPermission(user, PERMS.IDENTITIES_VIEW)
  // Was in a view whose permission has since been revoked: the route guard
  // sends them home (not to "Access denied") and the layout says why.
  const viewLost = !!wantedView && !!user && !allowed[wantedView]
  const setViewAs = useCallback((view) => {
    try { if (viewKey) localStorage.setItem(viewKey, view || 'default') } catch { /* private mode */ }
    clearApiCache() // cached screens belong to the other view
    if (viewKey) setViewChoice((c) => ({ ...c, [viewKey]: view || null }))
  }, [viewKey])

  /* -------- Permission helpers (memoised) ------------------------------- */

  const hasPermission = useCallback(
    (code) => (viewAs === 'recorder' ? RECORDER_VIEW_PERMS.has(code)
      : viewAs === 'qa' ? QA_VIEW_PERMS.has(code)
        : _hasPermission(user, code)),
    [user, viewAs],
  )
  const hasAnyPermission = useCallback((codes = []) => codes.some((c) => hasPermission(c)), [hasPermission])

  const value = useMemo(() => ({
    user,
    accessToken,
    status,
    isAuthenticated: status === 'authenticated',
    isChecking: status === 'checking',
    error,
    loginWithPassword,
    changePassword,
    logout,
    refreshAccessToken,
    refreshSession,
    hasPermission,
    hasAnyPermission,
    canUseRecorderView,
    canUseQaView,
    canSeeIdentities,
    viewAs,
    viewLost,
    setViewAs,
    clearError: () => setError(null),
  }), [user, accessToken, status, error, loginWithPassword, changePassword,
       logout, refreshAccessToken, refreshSession, hasPermission, hasAnyPermission,
       canUseRecorderView, canUseQaView, canSeeIdentities, viewAs, viewLost, setViewAs])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
