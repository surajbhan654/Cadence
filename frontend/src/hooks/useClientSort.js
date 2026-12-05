import { useMemo, useState } from 'react'

// Column-header sorting for lists that are already fully loaded in the
// browser (no server round trip). Same feel as the admin Tasks page:
//   text columns: A–Z -> Z–A -> back to the default order
//   date columns: newest -> oldest -> back to the default order
//
// `columns`: { [columnKey]: { type: 'text' | 'date', get: (row) => value } }
// Returns the sorted rows and `sortProp(columnKey)` for a Table column's `sort`.
// Empty values always go last, whichever way it's sorted.
export const useClientSort = (rows, columns) => {
  const [sort, setSort] = useState(null) // { key, dir } | null

  const sorted = useMemo(() => {
    const col = sort && columns[sort.key]
    if (!col || !rows) return rows
    const sign = sort.dir === 'asc' ? 1 : -1
    const value = (r) => {
      const v = col.get(r)
      if (v == null || v === '') return null
      return col.type === 'date' ? new Date(v).getTime() : String(v)
    }
    return [...rows].sort((a, b) => {
      const va = value(a)
      const vb = value(b)
      if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1
      const cmp = col.type === 'date'
        ? va - vb
        : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' })
      return cmp * sign
    })
  }, [rows, sort, columns])

  const sortProp = (key) => {
    const isDate = columns[key]?.type === 'date'
    const first = isDate ? 'desc' : 'asc' // newest first / A–Z first
    const current = sort?.key === key ? sort.dir : null
    const next = current == null ? first : current === first ? (first === 'asc' ? 'desc' : 'asc') : null
    const label = !current ? null
      : isDate ? (current === 'desc' ? 'Newest' : 'Oldest')
        : (current === 'asc' ? 'A–Z' : 'Z–A')
    return {
      dir: current,
      label,
      reserve: isDate ? 'Newest' : 'A–Z',
      title: next == null ? 'Back to default order' : 'Sort',
      onClick: () => setSort(next == null ? null : { key, dir: next }),
    }
  }

  return { sorted, sortProp, resetSort: () => setSort(null) }
}
