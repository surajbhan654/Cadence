import React from 'react'

const EmptyState = ({
  icon = '📭',
  title = 'Nothing here yet',
  description,
  action,
}) => (
  <div className="empty-state" role="status">
    <div className="empty-icon" aria-hidden="true">{icon}</div>
    <h4>{title}</h4>
    {description && <p className="text-sm muted" style={{ maxWidth: 380 }}>{description}</p>}
    {action}
  </div>
)

export default EmptyState
