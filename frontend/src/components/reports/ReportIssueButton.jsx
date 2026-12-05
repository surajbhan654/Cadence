import React, { useState } from 'react'
import PermissionGate from '../auth/PermissionGate'
import { IconFlag } from '../common/Icons'
import { PERMS } from '../../utils/permissions'
import ReportIssueModal from './ReportIssueModal'

/**
 * "Report an issue" at the bottom-right of every page (scrolls with it): just the
 * flag icon; on hover / keyboard focus it slides open to the left to show
 * its name. Sends a bug or query to the admins (Reports page).
 */
const ReportIssueButton = () => {
  const [open, setOpen] = useState(false)
  return (
    <PermissionGate permission={PERMS.REPORTS_CREATE}>
      <div className="report-fab-row">
        <button type="button" className="report-fab" onClick={() => setOpen(true)}
          aria-label="Report an issue" title="Report a bug or ask a query">
          <span className="report-fab-label">Report an Issue</span>
          <span className="report-fab-icon"><IconFlag width={16} height={16} /></span>
        </button>
      </div>
      {open && <ReportIssueModal onClose={() => setOpen(false)} />}
    </PermissionGate>
  )
}

export default ReportIssueButton
