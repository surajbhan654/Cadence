import React from 'react'
import Button from './Button'

/**
 * Offset/limit pagination control.
 *
 *   <Pagination skip={skip} limit={limit} count={rows.length} total={total}
 *     onPrev={...} onNext={...} onPage={(pageIndex) => ...} />
 *
 * With `total` (from an X-Total-Count header) it shows "N–M of T" and
 * page numbers; without it, it falls back to inferring "has next" from
 * `count === limit`.
 */
const pageWindow = (current, pages) => {
  // 1 … 4 5 [6] 7 8 … 20
  const set = new Set([0, pages - 1, current - 1, current, current + 1])
  if (current <= 2) [1, 2, 3].forEach((p) => set.add(p))
  if (current >= pages - 3) [pages - 2, pages - 3, pages - 4].forEach((p) => set.add(p))
  const list = [...set].filter((p) => p >= 0 && p < pages).sort((a, b) => a - b)
  const out = []
  list.forEach((p, i) => {
    if (i && p - list[i - 1] > 1) out.push(`gap-${p}`)
    out.push(p)
  })
  return out
}

const Pagination = ({ skip = 0, limit = 20, count = 0, total, onPrev, onNext, onPage }) => {
  const from = count === 0 ? 0 : skip + 1
  const to   = skip + count
  const hasTotal = typeof total === 'number'
  const hasPrev = skip > 0
  const hasNext = hasTotal ? to < total : count >= limit
  const pages = hasTotal ? Math.max(1, Math.ceil(total / limit)) : 0
  const current = Math.floor(skip / limit)

  return (
    <div className="pagination">
      <span>
        Showing <strong>{from}</strong>–<strong>{to}</strong>
        {hasTotal && <> of <strong>{total.toLocaleString()}</strong></>}
      </span>
      <div className="spacer" />
      <div className="pages">
        <Button variant="secondary" size="sm" onClick={onPrev} disabled={!hasPrev} aria-label="Previous page">←</Button>
        {hasTotal && onPage && pages > 1 && pageWindow(current, pages).map((p) => (
          typeof p === 'string'
            ? <span key={p} className="pagination-gap" aria-hidden="true">…</span>
            : (
              <Button key={p} size="sm" variant={p === current ? 'primary' : 'ghost'}
                className="pagination-num" aria-current={p === current ? 'page' : undefined}
                aria-label={`Page ${p + 1}`} onClick={() => onPage(p)}>
                {p + 1}
              </Button>
            )
        ))}
        <Button variant="secondary" size="sm" onClick={onNext} disabled={!hasNext} aria-label="Next page">→</Button>
      </div>
    </div>
  )
}

export default Pagination
