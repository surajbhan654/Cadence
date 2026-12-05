import React from 'react'

export const Skeleton = ({ height = 14, width = '100%', radius = 6, style, className = '' }) => (
  <div
    className={`skeleton ${className}`}
    style={{ height, width, borderRadius: radius, ...style }}
    aria-hidden="true"
  />
)

export const SkeletonText = ({ lines = 3 }) => (
  <div className="col" style={{ gap: 8 }}>
    {Array.from({ length: lines }).map((_, i) => (
      <Skeleton key={i} height={12} width={i === lines - 1 ? '70%' : '100%'} />
    ))}
  </div>
)

export const SkeletonTable = ({ rows = 6, cols = 4 }) => (
  <div className="col" style={{ gap: 10, padding: 16 }}>
    {Array.from({ length: rows }).map((_, r) => (
      <div key={r} className="row" style={{ gap: 12 }}>
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} height={16} width={c === 0 ? '20%' : '15%'} />
        ))}
      </div>
    ))}
  </div>
)

export default Skeleton
