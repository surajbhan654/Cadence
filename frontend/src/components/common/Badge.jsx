import React from 'react'

/**
 * Badge / status chip.
 *  variant: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info'
 *  dot:     show a leading status dot
 */
const Badge = ({ variant = 'neutral', dot = false, className = '', children, ...rest }) => (
  <span
    className={`badge ${variant} ${dot ? 'dot' : ''} ${className}`}
    {...rest}
  >
    {children}
  </span>
)

export default Badge
