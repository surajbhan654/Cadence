import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Avatar from '../common/Avatar'
import Badge from '../common/Badge'
import { userApi } from '../../api/users'
import { roleLabel } from '../../utils/format'
import UserQuickView from './UserQuickView'

// one request per person per page load, shared by every hover card
const cache = new Map()
const loadSummary = (id) => {
  if (!cache.has(id)) cache.set(id, userApi.summary(id).catch((e) => { cache.delete(id); throw e }))
  return cache.get(id)
}

const ROLE_TONE = { super_admin: 'danger', admin: 'primary', qa: 'info', recorder: 'success' }

/**
 * A person's name (or username): hover / focus shows a small profile card
 * beside it, click opens the full Profile popup - on top of whatever popup
 * it sits in, which stays open underneath.
 */
const UserLink = ({ userId, children, className = '' }) => {
  const ref = useRef(null)
  const timers = useRef({})
  const [hover, setHover] = useState(null) // { top, left } while the card shows
  const [user, setUser] = useState(null)
  const [open, setOpen] = useState(false)

  useEffect(() => () => { clearTimeout(timers.current.show); clearTimeout(timers.current.hide) }, [])
  if (!userId) return <span className={className}>{children}</span>

  const show = () => {
    // not right after the Profile popup closes (focus comes back to this link)
    if (Date.now() < (timers.current.quietUntil || 0)) return
    clearTimeout(timers.current.hide)
    timers.current.show = setTimeout(() => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      const left = Math.min(Math.max(8, r.left), document.documentElement.clientWidth - 300)
      const below = r.bottom + 8 + 150 < window.innerHeight
      setHover({ left, top: below ? r.bottom + 8 : r.top - 8, above: !below })
      loadSummary(userId).then(setUser).catch(() => setHover(null))
    }, 250)
  }
  const hide = () => {
    clearTimeout(timers.current.show)
    timers.current.hide = setTimeout(() => setHover(null), 120)
  }

  return (
    <>
      <button ref={ref} type="button" className={`link-btn user-link ${className}`}
        onMouseEnter={show} onMouseLeave={hide} onBlur={hide}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) show() }}
        onClick={(e) => { e.stopPropagation(); setHover(null); setOpen(true) }}>
        {children}
      </button>
      {/* the card and popup render elsewhere in the page, but clicks inside them
          must not reach a clickable row this link sits in */}
      <span className="user-link-layer" onClick={(e) => e.stopPropagation()}>
      {hover && createPortal(
        <div className={`user-hovercard${hover.above ? ' above' : ''}`} role="tooltip"
          style={{ left: hover.left, top: hover.top }} onMouseEnter={() => clearTimeout(timers.current.hide)} onMouseLeave={hide}>
          {!user ? <div className="user-hovercard-loading"><span className="skeleton" /><span className="skeleton" /></div> : (
            <>
              <div className="user-hovercard-band" aria-hidden="true" />
              <div className="user-hovercard-body">
                <Avatar name={user.name} size="lg" userId={user.user_id} version={user.avatar_version} />
                <div className="user-hovercard-who">
                  <div className="user-hovercard-name">
                    <strong>{user.name}</strong>
                    <Badge variant={ROLE_TONE[user.role] || 'neutral'}>{roleLabel(user.role)}</Badge>
                  </div>
                  <span className="user-hovercard-email">{user.email}</span>
                </div>
              </div>
              <div className="user-hovercard-foot">
                {user.labeller_id
                  ? <span className="user-hovercard-id"><em>ID</em>{user.labeller_id}</span>
                  : <span />}
                <button type="button" className="user-hovercard-more" onClick={() => { setHover(null); setOpen(true) }}>
                  View profile <span aria-hidden="true">→</span>
                </button>
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
      {open && <UserQuickView userId={userId} onClose={() => { timers.current.quietUntil = Date.now() + 800; setOpen(false) }} />}
      </span>
    </>
  )
}

export default UserLink
