import React from 'react'
import { headingCase } from '../../utils/format'

const PageHeader = ({ title, description, actions, children }) => (
  <div className="page-header">
    <div className="title">
      <h1>{headingCase(title)}</h1>
      {description && <span className="description">{description}</span>}
      {children}
    </div>
    {actions && <div className="actions">{actions}</div>}
  </div>
)

export default PageHeader
