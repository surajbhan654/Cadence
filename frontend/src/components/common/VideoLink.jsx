import React from 'react'

/**
 * "▶ Watch" link to a recording's video, which lives in outside storage
 * (Google Drive, a storage bucket, ...). Cadence only keeps the link; who can
 * open it is decided by that storage's sharing setting.
 *
 * Only plain http(s) links are rendered (anything else shows a dash), and
 * they always open in a new tab without giving that page access to Cadence.
 */
const safeUrl = (url) => {
  if (!url || typeof url !== 'string') return null
  try {
    const u = new URL(url.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null
  } catch { return null }
}

const VideoLink = ({ url, compact = false }) => {
  const u = safeUrl(url)
  if (!u) return <span className="subtle text-sm">—</span>
  const host = u.hostname.replace(/^www\./, '')
  return (
    <a
      href={u.href}
      target="_blank"
      rel="noopener noreferrer"
      className="video-link"
      title={`Open the video in a new tab (${host})`}
      onClick={(e) => e.stopPropagation()}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
      <span>Watch</span>
      {!compact && <span className="video-link-host">{host}</span>}
    </a>
  )
}

export const isVideoUrl = (url) => !!safeUrl(url) && /^https?:\/\/\S+$/.test(url.trim())

export default VideoLink
