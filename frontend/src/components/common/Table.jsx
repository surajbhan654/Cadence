import React from 'react'
import { SkeletonTable } from './Skeleton'
import EmptyState from './EmptyState'
import ErrorState from './ErrorState'
import ColumnPicker from './ColumnPicker'
import { useColumnVisibility } from '../../hooks/useColumnVisibility'

/**
 * Lightweight data table.
 *
 *   const columns = [
 *     { key: 'name',   header: 'Name',  render: (row) => row.name },
 *     { key: 'role',   header: 'Role',  render: (row) => row.role, width: 140 },
 *     { key: 'status', header: 'Status', render: (row) => <Badge…/> },
 *   ]
 *   <Table columns={columns} rows={users} rowKey="user_id" loading={loading} error={error} emptyTitle="…" />
 *
 * Column chooser: pass a stable `tableId` and a "Columns" button appears in
 * a toolbar above the table (right-aligned; `toolbar` fills its left side,
 * `actions` - e.g. bulk actions on the selection - sits just left of it).
 * Every column with a plain-text header can be switched off; utility
 * columns (no header, or `hideable: false`) always stay. `defaultHidden:
 * true` starts a column switched off. Choices persist per table in this
 * browser - see hooks/useColumnVisibility.
 *
 * Sizing: mark one column `grow: true` (e.g. a title) and the table packs
 * every other column to its content while that one takes the leftover
 * width (truncating long text) - no wide gaps, no horizontal overflow.
 * If the grow column is switched off, an empty filler takes the leftover
 * width instead, so the remaining columns stay packed on the left.
 *
 * Sorting: `sort: { dir: 'asc' | 'desc' | null, label?, reserve?, title?, onClick }`
 * (`reserve`: the widest label, so its space is held while unsorted)
 * makes the header a button (the page owns the order - usually the server).
 * `headerExtra` sits right of the header text, e.g. a <HeaderFilter>.
 */
const SortArrow = ({ dir, size = 12 }) => (
  <svg className="th-sort-arrow" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {dir === 'asc' && <path d="M12 19V5m-6 6 6-6 6 6" />}
    {dir === 'desc' && <path d="M12 5v14m-6-6 6 6 6-6" />}
    {!dir && <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />}
  </svg>
)

const Table = ({
  columns,
  rows = [],
  rowKey = 'id',
  loading = false,
  error,
  onRetry,
  emptyTitle = 'No records',
  emptyDescription,
  emptyAction,
  emptyIcon,
  footer,
  onRowClick,
  rowClassName,
  tableId,
  toolbar,
  actions,
}) => {
  const colState = useColumnVisibility(tableId, columns)
  const shown = tableId ? colState.visibleColumns : columns
  const sized = columns.some((c) => c.grow)
  const filler = sized && !shown.some((c) => c.grow)
  const cellClass = (c) => [c.className, c.grow && 'col-grow'].filter(Boolean).join(' ') || undefined

  // `rows` holds the PREVIOUS result while a refetch (filter/search/page
  // change) is in flight - useApi never clears data on refetch. So only
  // fall back to the full skeleton when there's nothing to show yet (first
  // load, or a refetch that started from an empty result). Otherwise keep
  // the existing header + rows on screen and just dim them, instead of
  // blanking the whole table on every filter change.
  const showSkeleton = loading && rows.length === 0 && !error

  return (
    <>
    {(tableId || toolbar || actions) && (
      <div className="table-toolbar">
        <div className="table-toolbar-left">{toolbar}</div>
        <div className="table-toolbar-right">
          {actions}
          {tableId && <ColumnPicker state={colState} />}
        </div>
      </div>
    )}
    <div className="card" role="region" aria-busy={loading || undefined}>
      <div className="table-wrap">
        {showSkeleton ? (
          <SkeletonTable rows={6} cols={shown.length} />
        ) : error ? (
          <ErrorState error={error} title={error.status === 403 ? undefined : 'Failed to load'} onRetry={onRetry} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={emptyTitle}
            description={emptyDescription}
            action={emptyAction}
            icon={emptyIcon}
          />
        ) : (
          <table className={`table${sized ? ' table-fit' : ''}`} style={loading ? { opacity: 0.55, transition: 'opacity 100ms' } : undefined}>
            <thead>
              <tr>
                {shown.map((c) => (
                  <th key={c.key} className={cellClass(c)} style={{ width: c.width, textAlign: c.align || 'left' }}
                    aria-sort={c.sort ? (c.sort.dir === 'desc' ? 'descending' : c.sort.dir ? 'ascending' : 'none') : undefined}>
                    {c.sort || c.headerExtra ? (
                      <span className="th-inner">
                        {c.sort ? (
                          <button type="button" className={`th-sort${c.sort.dir ? ' on' : ''}`} onClick={c.sort.onClick}
                            title={c.sort.title}>
                            {c.header}
                            {/* one fixed slot: the label (e.g. "P0 ↑") replaces the plain arrow,
                                and the hidden `reserve` holds its width, so clicking
                                never shifts the columns */}
                            <span className="th-sort-slot">
                              {c.sort.reserve && <span className="th-sort-label ghost" aria-hidden="true">{c.sort.reserve}<SortArrow dir="asc" size={10} /></span>}
                              {c.sort.label ? <span className="th-sort-label">{c.sort.label}<SortArrow dir={c.sort.dir} size={10} /></span> : <SortArrow dir={c.sort.dir} />}
                            </span>
                          </button>
                        ) : c.header}
                        {c.headerExtra}
                      </span>
                    ) : c.header}
                  </th>
                ))}
                {filler && <th className="col-fill" aria-hidden="true" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const id = typeof rowKey === 'function' ? rowKey(row) : row[rowKey]
                return (
                  <tr
                    key={id}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    style={{ cursor: onRowClick ? 'pointer' : 'default' }}
                    className={rowClassName ? rowClassName(row) : undefined}
                  >
                    {shown.map((c) => (
                      <td
                        key={c.key}
                        className={cellClass(c)}
                        style={{ textAlign: c.align || 'left', width: c.width }}
                      >
                        {c.render ? c.render(row) : row[c.key]}
                      </td>
                    ))}
                    {filler && <td className="col-fill" aria-hidden="true" />}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      {footer}
    </div>
    </>
  )
}

export default Table
