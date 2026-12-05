import React from 'react'

/**
 * The ☰ button that shows / hides the left navigation. Used in the sidebar
 * (beside the Cadence logo) and in the top bar when the window is too narrow
 * for the sidebar to stay on screen.
 */
const NavToggle = ({ onClick, expanded, label, className = '' }) => (
  <button
    type="button"
    className={`nav-toggle ${className}`.trim()}
    onClick={onClick}
    aria-label={label}
    aria-expanded={expanded}
    title={label}
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </svg>
  </button>
)

export default NavToggle
