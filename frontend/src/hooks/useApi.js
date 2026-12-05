import { useCallback, useEffect, useRef, useState } from 'react'
import log from '../utils/logger'
import { parseApiError } from '../utils/errorMessages'

// Shared default for `useApi(..., { pollMs: LIVE_POLL_MS })` - one value so
// every screen that opts into background polling stays consistent (and easy
// to tune app-wide from a single place) rather than each page picking its
// own number.
export const LIVE_POLL_MS = 20_000

// A cached result younger than this is shown without refetching at all
// (e.g. bouncing Tasks -> Dashboard -> Tasks within a few seconds).
export const DEFAULT_STALE_MS = 5_000

/**
 * Session cache for `useApi(..., { cacheKey })`:
 *   key -> { data, at, promise }
 * `promise` de-duplicates concurrent requests for the same key (two cards,
 * or a remount while the first request is still in flight, share one HTTP
 * call). Cleared on logout - see clearApiCache().
 */
const cache = new Map()

export const clearApiCache = () => cache.clear()

/** Drop cached entries whose key starts with `prefix` (after a write that
 *  makes them wrong), so the next mount fetches fresh. */
export const invalidateApiCache = (prefix) => {
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
}

const fetchShared = (key, fetcher) => {
  const entry = cache.get(key) || {}
  if (entry.promise) return entry.promise
  const promise = fetcher()
    .then((data) => {
      cache.set(key, { data, at: Date.now() })
      return data
    })
    .catch((err) => {
      // Keep whatever good data we had; just forget the failed request.
      const current = cache.get(key)
      if (current) cache.set(key, { data: current.data, at: current.at })
      throw err
    })
  cache.set(key, { ...entry, promise })
  return promise
}

const pageVisible = () => document.visibilityState === undefined || document.visibilityState === 'visible'

/**
 * Tiny data-fetching hook. Re-runs when `deps` changes.
 *
 *   const { data, loading, error, refetch } = useApi(() => userApi.list(), [])
 *
 * - Cancellation: the in-flight result is dropped if the component unmounts
 *   or the effect re-runs.
 * - Errors are parsed into the standard {code,status,message,field} shape.
 *
 * `cacheKey` (optional, include every param the fetcher uses): stale-while-
 * revalidate. Coming back to a screen shows the last result instantly
 * (never an empty/zero flash), then refreshes silently in the background -
 * unless the cached copy is younger than `staleMs`, in which case no
 * request is made at all. Identical in-flight requests are shared.
 *
 * `pollMs`: keep data fresh against changes made by OTHER users. Also
 * re-fetches on window focus / tab becoming visible. Background refetches
 * are SILENT (no loading flash; a failed poll keeps the previous data) and
 * are skipped while the tab is hidden.
 */
export const useApi = (fetcher, deps = [], { enabled = true, pollMs, cacheKey, staleMs = DEFAULT_STALE_MS } = {}) => {
  const cached = cacheKey ? cache.get(cacheKey) : undefined
  const [data, setData] = useState(cached?.data ?? null)
  const [loading, setLoading] = useState(!!enabled && cached?.data === undefined)
  const [error, setError] = useState(null)
  const reqIdRef = useRef(0)
  const lastAtRef = useRef(cached?.at || 0)   // when this screen last got fresh data
  const busyRef = useRef(false)              // a request is already on its way

  const run = useCallback(async ({ silent = false, force = true, maxAge } = {}) => {
    // Background refreshes (poll / coming back to the tab / waking from sleep)
    // skip if the data is still younger than maxAge, or one is already running.
    if (maxAge != null) {
      const at = Math.max(lastAtRef.current, cacheKey ? (cache.get(cacheKey)?.at || 0) : 0)
      if (busyRef.current || Date.now() - at < maxAge) return
    }
    const myId = ++reqIdRef.current
    const entry = cacheKey ? cache.get(cacheKey) : undefined
    const hasCached = entry?.data !== undefined
    if (cacheKey && hasCached) {
      setData(entry.data)
      // Fresh enough - nothing to do.
      if (!force && Date.now() - entry.at < staleMs) { setLoading(false); return }
    }
    // Only a first load (nothing to show yet) is a visible loading state.
    const visible = !silent && !hasCached
    if (visible) {
      setLoading(true)
      setError(null)
    }
    busyRef.current = true
    try {
      const result = cacheKey ? await fetchShared(cacheKey, fetcher) : await fetcher()
      lastAtRef.current = Date.now()
      if (myId !== reqIdRef.current) return
      setData(result)
      setError(null)
    } catch (err) {
      if (myId !== reqIdRef.current) return
      const parsed = parseApiError(err)
      if (!visible) {
        log.warn('useApi: background refetch failed, keeping previous data', parsed)
      } else {
        log.error('useApi: fetch failed', parsed)
        setError(parsed)
      }
    } finally {
      busyRef.current = false
      if (myId === reqIdRef.current) setLoading(false)
    }
  }, [...deps, cacheKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enabled) { setLoading(false); return }
    run({ force: false })
    return () => { reqIdRef.current++ } // invalidate
  }, [run, enabled])

  useEffect(() => {
    if (!enabled || !pollMs) return
    // a little under pollMs so a poll right after a focus refresh is skipped
    const id = setInterval(() => { if (pageVisible()) run({ silent: true, maxAge: pollMs - 1000 }) }, pollMs)
    return () => clearInterval(id)
  }, [enabled, pollMs, run])

  useEffect(() => {
    if (!enabled || !pollMs) return
    // only if the data is at least one poll interval old - switching windows
    // quickly (or both focus + visibility firing) doesn't refetch
    const onFocusOrVisible = () => { if (pageVisible()) run({ silent: true, maxAge: pollMs }) }
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)
    return () => {
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
    }
  }, [enabled, pollMs, run])

  // Explicit refetch() (after a create/delete) always goes to the server.
  const refetch = useCallback((opts) => run({ force: true, ...(opts || {}) }), [run])

  return { data, loading, error, refetch, setData }
}
