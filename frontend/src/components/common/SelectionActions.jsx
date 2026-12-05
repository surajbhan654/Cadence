import React from 'react'
import { IconTrash } from './Icons'

/**
 * Combined "act on the current selection" control - a delete icon and an
 * Assign(N) button sitting together in one pill so they read as a single
 * unit instead of two separate, disconnected buttons. Used both on the
 * Tasks page header and inside the Replications popup, so the same
 * selection can be acted on from either place.
 */
const SelectionActions = ({
  count, onAssign, onDelete, canAssign = true, canDelete = true,
  assignDisabled = false, deleteDisabled = false,
}) => {
  if (!canAssign && !canDelete) return null
  return (
    <div className="selection-actions">
      {canDelete && (
        <button
          type="button"
          className="selection-actions-delete"
          onClick={onDelete}
          disabled={deleteDisabled}
          title={`Delete ${count} selected`}
          aria-label={`Delete ${count} selected`}
        >
          <IconTrash width={16} height={16} />
        </button>
      )}
      {canAssign && (
        <button
          type="button"
          className="selection-actions-assign"
          onClick={onAssign}
          disabled={assignDisabled}
        >
          Assign
        </button>
      )}
    </div>
  )
}

export default SelectionActions
