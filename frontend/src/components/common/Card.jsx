import React from 'react'
import { headingCase } from '../../utils/format'

export function Card({ children, className = '', ...rest }) {
  return <div className={`card ${className}`} {...rest}>{children}</div>
}

export function CardHeader({ title, subtitle, actions, children }) {
  if (children) {
    return <div className="card-header">{children}</div>
  }
  return (
    <div className="card-header">
      <div className="col" style={{ gap: 2 }}>
        {title    && <h3 style={{ marginBottom: 0 }}>{headingCase(title)}</h3>}
        {subtitle && <span className="subtle text-sm">{subtitle}</span>}
      </div>
      {actions && <div className="row-tight">{actions}</div>}
    </div>
  )
}

export function CardBody({ children, tight, flush, className = '' }) {
  const cls = ['card-body', tight && 'tight', flush && 'flush', className].filter(Boolean).join(' ')
  return <div className={cls}>{children}</div>
}

export function CardFooter({ children }) {
  return <div className="card-footer">{children}</div>
}

export default Card
