import React from 'react'

/** Line icons per agent code (same 24px / 1.8 stroke style as
 *  common/Icons.jsx). Unknown codes - an agent added later by an admin -
 *  get a generic "device" glyph. */
const base = {
  width: 28, height: 28, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
}

const PATHS = {
  human: (
    <>
      <circle cx="12" cy="4.8" r="2.3" />
      <path d="M12 7.6v7.2M12 14.8 8.6 21M12 14.8l3.4 6.2M6.5 10.4 12 9.4l5.5 1" />
    </>
  ),
  robo_dog: (
    <>
      <path d="M4 10.5h11.5l2.5-3h2.5v3.5l-2 1.5v2.5H5.5L4 13.5v-3Z" />
      <path d="M6.5 15v4.5M9.5 15v4.5M13.5 15v4.5M16.5 15v4.5" />
      <circle cx="19.2" cy="9.2" r=".6" fill="currentColor" />
    </>
  ),
  drone: (
    <>
      <rect x="9" y="10" width="6" height="4" rx="1.2" />
      <path d="M9 11 5.5 8M15 11l3.5-3M9 13l-3.5 3M15 13l3.5 3" />
      <path d="M3 7.5h5M16 7.5h5M3 16.5h5M16 16.5h5" />
      <path d="M12 14v2.5" />
    </>
  ),
  industrial_arm: (
    <>
      <path d="M4 20.5h9M6 20.5v-3h5v3" />
      <path d="M8.5 17.5 7 11l6.5-4.5L18 9" />
      <circle cx="7" cy="11" r="1.3" />
      <circle cx="13.5" cy="6.5" r="1.3" />
      <path d="M18 9l2 1.5M18 9l.5 2.5" />
    </>
  ),
}

const AgentIcon = ({ code, ...props }) => (
  <svg {...base} {...props}>
    {PATHS[code] ?? (
      <>
        <rect x="5" y="5" width="14" height="14" rx="3" />
        <path d="M9 12h6M12 9v6" />
      </>
    )}
  </svg>
)

export default AgentIcon
