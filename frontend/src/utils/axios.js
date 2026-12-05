/**
 * Central axios instance.
 *
 * Responsibilities:
 *  - Inject `Authorization: Bearer <accessToken>` from sessionStorage.
 *  - On 401 for non-auth routes: silent refresh via /auth/refresh
 *    (cookie-based; queues parallel requests during the refresh).
 *  - On refresh failure: dispatch a global `auth:unauthorized` event so the
 *    AuthContext can clean local state and redirect to /login. Decoupling
 *    via an event avoids importing React state into a plain module.
 *  - Tag every request with a stable id for log correlation.
 */

import axios from 'axios'
import { APP_ENV } from '../config/env'
import log from './logger'

export const ACCESS_TOKEN_STORAGE_KEY = 'access_token'

const AUTH_PATHS = [
  '/auth/refresh',
  '/auth/session',
  '/auth/login',
  '/auth/logout',
]
const isAuthPath = (url = '') => AUTH_PATHS.some((p) => url.includes(p))

/** Custom DOM event used to broadcast forced logout to the AuthContext. */
export const AUTH_EVENT = 'auth:unauthorized'

/** Fired after a silent refresh so AuthContext can sync React state. */
export const AUTH_TOKEN_REFRESHED_EVENT = 'auth:token-refreshed'

/**
 * localStorage key used to ping other tabs when auth state changes.
 * sessionStorage is tab-scoped and does not emit cross-tab storage events.
 */
export const AUTH_SYNC_STORAGE_KEY = 'auth_sync'

const broadcastUnauthorized = (reason) => {
  if (typeof window !== 'undefined') {
    log.auth('Broadcasting unauthorized event', { reason })
    window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: { reason } }))
  }
}

export const broadcastTokenRefreshed = (payload) => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_TOKEN_REFRESHED_EVENT, { detail: payload }))
  }
}

/** Notify other tabs to re-probe /auth/session. */
export const broadcastAuthSync = () => {
  if (typeof window !== 'undefined') {
    localStorage.setItem(AUTH_SYNC_STORAGE_KEY, String(Date.now()))
  }
}

// 'recorder' | 'qa' | null - set by AuthContext while an admin uses a view.
let actingView = null
export const setActingView = (view) => { actingView = view || null }

const api = axios.create({
  baseURL: APP_ENV.API_URL,
  withCredentials: true, // refresh cookie is httpOnly + needs to ride along
  timeout: 25_000,
})

// Counter for log correlation
let requestSeq = 0
const nextReqId = () => `r${(++requestSeq).toString(36)}`

/* -------------------------------------------------------------------------- */
/* Request                                                                    */
/* -------------------------------------------------------------------------- */

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  // Recorder / QA view: the server then hides names exactly as for that role.
  if (actingView) config.headers['X-Orbit-View'] = actingView
  config.metadata = { id: nextReqId(), startedAt: performance.now() }
  log.api('Request', {
    id: config.metadata.id,
    method: (config.method || 'get').toUpperCase(),
    url: config.url,
    params: config.params,
    hasAuth: !!token,
  })
  return config
})

/* -------------------------------------------------------------------------- */
/* Refresh state                                                              */
/* -------------------------------------------------------------------------- */

let isRefreshing = false
let waiters = []

const processWaiters = (error, token = null) => {
  waiters.forEach(({ resolve, reject }) => {
    if (error) reject(error)
    else resolve(token)
  })
  waiters = []
}

/* -------------------------------------------------------------------------- */
/* Response                                                                   */
/* -------------------------------------------------------------------------- */

api.interceptors.response.use(
  (response) => {
    const meta = response.config?.metadata
    log.api('Response', {
      id: meta?.id,
      status: response.status,
      url: response.config?.url,
      durationMs: meta ? Math.round(performance.now() - meta.startedAt) : null,
    })
    return response
  },
  async (error) => {
    const original = error.config || {}
    const status = error.response?.status
    const meta = original.metadata

    log.warn('Response error', {
      id: meta?.id,
      status,
      url: original.url,
      code: error.response?.data?.error,
      message: error.response?.data?.message,
    })

    // Auth endpoints: never retry, never trigger refresh loops.
    if (isAuthPath(original.url)) {
      return Promise.reject(error)
    }

    // Network / no-response errors: just bubble.
    if (!error.response) {
      return Promise.reject(error)
    }

    // 401 -> attempt one silent refresh.
    if (status === 401 && !original._retry) {
      if (isRefreshing) {
        // Wait for the in-flight refresh, then replay the request.
        return new Promise((resolve, reject) => {
          waiters.push({
            resolve: (token) => {
              original.headers.Authorization = `Bearer ${token}`
              original._retry = true
              resolve(api(original))
            },
            reject,
          })
        })
      }

      original._retry = true
      isRefreshing = true
      log.auth('Silent refresh: started')

      try {
        const { data } = await axios.post(
          `${APP_ENV.API_URL}/auth/refresh`,
          {},
          { withCredentials: true },
        )
        const newToken = data.access_token
        sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, newToken)
        broadcastTokenRefreshed({
          access_token: newToken,
          expires_in: data.expires_in,
        })
        log.auth('Silent refresh: success')
        processWaiters(null, newToken)

        original.headers.Authorization = `Bearer ${newToken}`
        return api(original)
      } catch (refreshError) {
        log.error('Silent refresh: failed', refreshError?.response?.status)
        sessionStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
        processWaiters(refreshError, null)
        broadcastUnauthorized('refresh_failed')
        return Promise.reject(refreshError)
      } finally {
        isRefreshing = false
      }
    }

    return Promise.reject(error)
  },
)

export default api
