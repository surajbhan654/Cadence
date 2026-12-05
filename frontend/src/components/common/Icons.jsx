import React from 'react'

/**
 * Hand-drawn line icons (no icon-library dependency) - consistent 24x24
 * viewBox, 1.8px stroke, currentColor so they inherit the sidebar link's
 * text color (including the active/hover states already styled there).
 * Sized down to 18px by the existing `.sidebar-link .icon` CSS rule.
 */
const base = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

export const IconDashboard = (props) => (
  <svg {...base} {...props}>
    <path d="M3 11.5 12 4l9 7.5" />
    <path d="M5.5 10v9a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-9" />
    <path d="M9.5 20v-6h5v6" />
  </svg>
)

export const IconClipboardCheck = (props) => (
  <svg {...base} {...props}>
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" />
    <path d="m9 13 2 2 4-4" />
  </svg>
)

export const IconTask = (props) => (
  <svg {...base} {...props}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 8h8M8 12h8M8 16h5" />
  </svg>
)

export const IconTag = (props) => (
  <svg {...base} {...props}>
    <path d="M12.5 3H5a2 2 0 0 0-2 2v7.5a1 1 0 0 0 .3.7l9.5 9.5a1 1 0 0 0 1.4 0l7.5-7.5a1 1 0 0 0 0-1.4L12.2 3.3a1 1 0 0 0-.7-.3Z" />
    <circle cx="8.2" cy="8.2" r="1.4" />
  </svg>
)

export const IconQaCheck = (props) => (
  <svg {...base} {...props}>
    <path d="M12 3.5c2.4 1.4 4.3 1.9 7 1.9v6c0 5-3 8-7 9.1-4-1.1-7-4.1-7-9.1v-6c2.7 0 4.6-.5 7-1.9Z" />
    <path d="m9 12.5 2 2 4-4.2" />
  </svg>
)

export const IconUsers = (props) => (
  <svg {...base} {...props}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 20c.6-3.4 2.9-5.3 5.5-5.3s4.9 1.9 5.5 5.3" />
    <path d="M15.8 5.2a3.2 3.2 0 0 1 0 6.3" />
    <path d="M15 14.9c2.4.3 4.3 2.2 4.8 5.1" />
  </svg>
)

export const IconClock = (props) => (
  <svg {...base} {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
)

export const IconShield = (props) => (
  <svg {...base} {...props}>
    <path d="M12 3.2 5 5.8v5.4c0 5 2.9 8 7 9.6 4.1-1.6 7-4.6 7-9.6V5.8Z" />
    <path d="m9.2 12 2 2 3.6-4" />
  </svg>
)

export const IconEye = (props) => (
  <svg {...base} {...props}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

export const IconEyeOff = (props) => (
  <svg {...base} {...props}>
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    <path d="M6.6 6.7C4 8.4 2.5 12 2.5 12S6 18.5 12 18.5a9.9 9.9 0 0 0 3.4-.6M10.6 5.6A10.6 10.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15 15 0 0 1-3.1 3.9" />
    <path d="M3 3l18 18" />
  </svg>
)

export const IconTrash = (props) => (
  <svg {...base} {...props}>
    <path d="M4 7h16" />
    <path d="M9 7V4.8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V7" />
    <path d="M6 7l1 12.2a1.8 1.8 0 0 0 1.8 1.8h6.4a1.8 1.8 0 0 0 1.8-1.8L18 7" />
    <path d="M10 11v6M14 11v6" />
  </svg>
)

export const IconLayers = (props) => (
  <svg {...base} {...props}>
    <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
    <path d="m3 12 9 4.5 9-4.5" />
    <path d="m3 16.5 9 4.5 9-4.5" />
  </svg>
)

export const IconSparkles = (props) => (
  <svg {...base} {...props}>
    <path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4-5.7-1.8L10.2 9 12 3.5Z" />
    <path d="M19 3v3M17.5 4.5h3M5 17v3M3.5 18.5h3" />
  </svg>
)

export const IconColumns = (props) => (
  <svg {...base} {...props}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9.2 4.5v15M14.8 4.5v15" />
  </svg>
)

export const IconRefresh = (props) => (
  <svg {...base} {...props}>
    <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
    <path d="M4 4v4h4" />
    <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
    <path d="M20 20v-4h-4" />
  </svg>
)

export const IconPencil = (props) => (
  <svg {...base} {...props}>
    <path d="M15.2 5.2l3.6 3.6" />
    <path d="M4 20l1-4.2L16.3 4.5a1.8 1.8 0 0 1 2.5 0l.7.7a1.8 1.8 0 0 1 0 2.5L8.2 19 4 20z" />
  </svg>
)

export const IconUndo = (props) => (
  <svg {...base} {...props}>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
)

export const IconDownload = (props) => (
  <svg {...base} {...props}>
    <path d="M12 4v11" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 19h14" />
  </svg>
)

export const IconSwitchView = (props) => (
  <svg {...base} {...props}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
    <path d="m17 4 2.5 2.5L17 9" />
    <path d="M19.5 6.5H15" />
  </svg>
)

export const IconArrowBack = (props) => (
  <svg {...base} {...props}>
    <path d="M10 6 4 12l6 6" />
    <path d="M4 12h16" />
  </svg>
)

/** Sidebar/login brand mark - a planet + orbit ring, matching the app name.
 * Sits inside the existing gradient `.logo-mark` box, so it only needs to
 * draw the ring + planet in white. */
export const OrbitMark = (props) => (
  <svg viewBox="0 0 24 24" fill="none" {...props}>
    <ellipse cx="12" cy="12" rx="10" ry="4.2" stroke="#fff" strokeWidth="1.6" transform="rotate(-24 12 12)" />
    <circle cx="12" cy="12" r="3.4" fill="#fff" />
  </svg>
)

// Report an issue
export const IconFlag = (props) => (
  <svg {...base} {...props}>
    <path d="M5 21V4" />
    <path d="M5 4h11l-1.8 4L16 12H5" />
  </svg>
)
