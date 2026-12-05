import api from './axios'

/**
 * Profile pictures, fetched at most once per version.
 *
 * Every user record carries `avatar_version` (null = no picture). The image
 * itself is kept in localStorage as a small data URL keyed by user, so it
 * shows instantly on later visits and logins - no request at all until the
 * version changes (a new upload). In-flight requests are shared, so a page
 * full of the same avatar makes one call.
 */
const PREFIX = 'orbit.avatar.'
const INDEX_KEY = 'orbit.avatar.index' // most-recent-first user ids, to cap storage
const MAX_ENTRIES = 80

const memory = new Map()   // userId -> { v, src }
const inflight = new Map() // `${userId}:${v}` -> Promise<src|null>

const read = (userId) => {
  if (memory.has(userId)) return memory.get(userId)
  try {
    const raw = localStorage.getItem(PREFIX + userId)
    if (raw) { const e = JSON.parse(raw); memory.set(userId, e); return e }
  } catch { /* private mode / bad JSON */ }
  return null
}

const write = (userId, v, src) => {
  memory.set(userId, { v, src })
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify({ v, src }))
    const ids = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]').filter((x) => x !== userId)
    ids.unshift(userId)
    for (const old of ids.slice(MAX_ENTRIES)) localStorage.removeItem(PREFIX + old)
    localStorage.setItem(INDEX_KEY, JSON.stringify(ids.slice(0, MAX_ENTRIES)))
  } catch { /* quota / private mode - the memory copy still works */ }
}

export const forgetAvatar = (userId) => {
  memory.delete(userId)
  try { localStorage.removeItem(PREFIX + userId) } catch { /* ignore */ }
}

/** The cached picture for exactly this version, or null. */
export const cachedAvatar = (userId, version) => {
  if (!userId || !version) return null
  const e = read(userId)
  return e && e.v === version ? e.src : null
}

/** Cached picture, else fetch it once (shared) and cache it. */
export const loadAvatar = (userId, version) => {
  if (!userId || !version) return Promise.resolve(null)
  const hit = cachedAvatar(userId, version)
  if (hit) return Promise.resolve(hit)
  const key = `${userId}:${version}`
  if (!inflight.has(key)) {
    inflight.set(key, api.get(`/users/${userId}/avatar`, { params: { v: version }, responseType: 'blob' })
      .then((r) => new Promise((resolve) => {
        const fr = new FileReader()
        fr.onload = () => { write(userId, version, fr.result); resolve(fr.result) }
        fr.onerror = () => resolve(null)
        fr.readAsDataURL(r.data)
      }))
      .catch(() => null)
      .finally(() => inflight.delete(key)))
  }
  return inflight.get(key)
}

/** After your own upload: cache the picture you just sent (no re-download). */
export const primeAvatar = (userId, version, src) => write(userId, version, src)

/**
 * Crop to a centred square and compress in the browser: 160px WebP (JPEG
 * where WebP isn't supported), typically 5-20 KB, before it's uploaded.
 */
export const compressAvatar = (file, size = 160) => new Promise((resolve, reject) => {
  if (!file || !/^image\//.test(file.type)) { reject(new Error('Choose an image file.')); return }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.onload = () => {
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2
    const canvas = document.createElement('canvas')
    canvas.width = size; canvas.height = size
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
    URL.revokeObjectURL(url)
    let out = canvas.toDataURL('image/webp', 0.82)
    if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.85)
    resolve(out)
  }
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture could not be opened.')) }
  img.src = url
})
