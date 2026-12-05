import React, { useEffect, useState } from 'react'
import { initials as toInitials } from '../../utils/format'
import { cachedAvatar, loadAvatar } from '../../utils/avatarCache'

/**
 * Round avatar: the person's picture when they have one (pass userId +
 * version - see utils/avatarCache, fetched at most once per version and kept
 * in this browser), otherwise their initials.
 */
const Avatar = ({ name, size = 'md', userId, version, className = '', ...rest }) => {
  const [src, setSrc] = useState(() => cachedAvatar(userId, version))

  useEffect(() => {
    let live = true
    const hit = cachedAvatar(userId, version)
    setSrc(hit)
    if (!hit && userId && version) loadAvatar(userId, version).then((s) => { if (live) setSrc(s) })
    return () => { live = false }
  }, [userId, version])

  return (
    <span
      className={`avatar ${size === 'lg' ? 'lg' : size === 'xl' ? 'xl' : ''}${src ? ' has-img' : ''} ${className}`}
      aria-label={name}
      {...rest}
    >
      {src ? <img src={src} alt="" draggable="false" /> : toInitials(name)}
    </span>
  )
}

export default Avatar
