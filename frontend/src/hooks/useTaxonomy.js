import { useEffect, useState } from 'react'
import { taxonomyApi } from '../api/taxonomy'
import { buildTaxonomyIndex } from '../utils/taxonomy'
import { parseApiError } from '../utils/errorMessages'
import log from '../utils/logger'

/**
 * App-wide cached taxonomy. The first component that needs it triggers
 * one fetch; every other component (task form, filters, admin screen,
 * generator) shares the same in-memory copy. When a consumer mounts and the
 * copy is older than STALE_MS it is quietly revalidated (an ETag 304 when
 * nothing changed), so changes made elsewhere - another admin, a migration -
 * show up without a page reload. Admin edits call refreshTaxonomy(), which
 * refetches once and pushes the new copy to every mounted consumer.
 *
 *   const { tx, loading, error } = useTaxonomy()
 *   tx.items('domain'); tx.children('domain_room', domainId)
 */

const STALE_MS = 30_000

let cached = null       // built index
let fetchedAt = 0       // when `cached` was last confirmed current
let inflight = null     // Promise while a fetch is running
const listeners = new Set()

const notify = () => listeners.forEach((fn) => fn())

let seq = 0             // newest request wins; an older one finishing late is ignored

const fetchBundle = () => {
  const mine = ++seq
  const req = taxonomyApi.get()
    .then((bundle) => {
      if (mine !== seq) return cached
      fetchedAt = Date.now()
      // Keep the same object when nothing changed, so consumers don't re-render.
      if (!cached || cached.version !== bundle.version) cached = buildTaxonomyIndex(bundle)
      return cached
    })
    .finally(() => { if (inflight === req) inflight = null })
  inflight = req
  return req
}

// Reads share one in-flight request.
const load = () => inflight || fetchBundle()

// After a write: a request already in flight may have started before the
// write, so wait for it and fetch again rather than reuse its (old) answer.
const loadFresh = () => (inflight ? inflight.catch(() => {}).then(fetchBundle) : fetchBundle())

export const refreshTaxonomy = async () => {
  try {
    await loadFresh()
    notify()
  } catch (err) {
    log.error('taxonomy refresh failed', parseApiError(err))
  }
}

export const useTaxonomy = () => {
  const [, force] = useState(0)
  const [error, setError] = useState(null)

  useEffect(() => {
    const onChange = () => force((n) => n + 1)
    listeners.add(onChange)
    if (!cached) {
      load().then(onChange).catch((err) => setError(parseApiError(err)))
    } else if (Date.now() - fetchedAt > STALE_MS) {
      const before = cached
      load().then((next) => { if (next !== before) notify() })
        .catch((err) => log.warn('taxonomy revalidate failed', parseApiError(err)))
    }
    return () => listeners.delete(onChange)
  }, [])

  const retry = () => {
    setError(null)
    load().then(notify).catch((err) => setError(parseApiError(err)))
  }

  return { tx: cached, loading: !cached && !error, error, retry }
}
