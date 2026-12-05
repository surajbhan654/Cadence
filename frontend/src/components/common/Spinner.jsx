import React from 'react'

const Spinner = ({ size, label = 'Loading', className = '' }) => (
  <span
    className={`spinner ${size === 'lg' ? 'lg' : ''} ${className}`}
    role="status"
    aria-live="polite"
    aria-label={label}
  />
)

export default Spinner
