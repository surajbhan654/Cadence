/**
 * Display formatters. All inputs may be null/undefined — return '—' rather
 * than throwing so tables stay forgiving.
 */

const DASH = '—'

export const formatDate = (iso, opts) => {
  if (!iso) return DASH
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return DASH
  return d.toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', ...opts,
  })
}

export const formatDateTime = (iso) => {
  if (!iso) return DASH
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return DASH
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

const UNITS = [
  { ms: 60_000,          unit: 'second', divisor: 1_000 },
  { ms: 3_600_000,       unit: 'minute', divisor: 60_000 },
  { ms: 86_400_000,      unit: 'hour',   divisor: 3_600_000 },
  { ms: 2_592_000_000,   unit: 'day',    divisor: 86_400_000 },
  { ms: 31_536_000_000,  unit: 'month',  divisor: 2_592_000_000 },
  { ms: Infinity,        unit: 'year',   divisor: 31_536_000_000 },
]

export const formatRelative = (iso) => {
  if (!iso) return DASH
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return DASH
  const diff = d.getTime() - Date.now()
  const abs = Math.abs(diff)
  const u = UNITS.find((u) => abs < u.ms)
  if (!u) return formatDate(iso)
  const value = Math.round(diff / u.divisor)
  try {
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(value, u.unit)
  } catch {
    return formatDateTime(iso)
  }
}

/**
 * Compact recent-activity timestamp - "just now" / "53 min ago" / "1 hour
 * ago" while it happened today, otherwise "on 12 Jul 2026" so an older
 * item doesn't render as a vague "3 days ago"/"2 months ago". Used by the
 * Dashboard's Recent Assignments/Submissions rows.
 */
export const formatRecentTime = (iso) => {
  if (!iso) return DASH
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return DASH
  const diffMs = Date.now() - d.getTime()
  if (diffMs < 60_000) return 'just now'
  if (diffMs < 3_600_000) {
    const mins = Math.round(diffMs / 60_000)
    return `${mins} min ago`
  }
  if (diffMs < 86_400_000) {
    const hours = Math.round(diffMs / 3_600_000)
    return `${hours} hour${hours === 1 ? '' : 's'} ago`
  }
  return `on ${formatDate(iso)}`
}

export const formatTime = (timeStr) => {
  // Accepts "HH:MM" or "HH:MM:SS".
  if (!timeStr) return DASH
  const [h, m] = timeStr.split(':')
  if (h == null || m == null) return DASH
  const d = new Date()
  d.setHours(Number(h), Number(m), 0, 0)
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

// Short "username" form of an email for compact display (e.g. an assignee
// caption) - "admin1@gmail.com" -> "Admin1". Falls back to the
// display name when no email is available.
export const ldapFromEmail = (email, fallbackName) => {
  const raw = email ? email.split('@')[0] : fallbackName
  if (!raw) return null
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

export const initials = (name) => {
  if (!name) return '?'
  return name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

// Headings in Title Case ("Supported capture setups" -> "Supported Capture
// Setups"): capitalises lowercase words, leaves small joining words (and, of,
// in...) lowercase unless first, and never touches words that already have
// capitals or digits (keys, names, "QA", "TSK-RES-016"). Non-strings pass through.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'via', 'with'])
export const headingCase = (s) => {
  if (typeof s !== 'string') return s
  let first = true
  return s.replace(/[A-Za-z][\w']*/g, (w) => {
    const isFirst = first
    first = false
    if (!/^[a-z][a-z']*$/.test(w)) return w
    if (!isFirst && SMALL_WORDS.has(w)) return w
    return w.charAt(0).toUpperCase() + w.slice(1)
  })
}

export const titleCase = (s) =>
  (s || '').replace(/[_-]+/g, ' ').replace(/\w\S*/g, (w) =>
    w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
  )

// Role names for display - same as titleCase except "qa" reads as the
// acronym "QA", not "Qa".
export const roleLabel = (role) =>
  (role || '').toLowerCase() === 'qa' ? 'QA' : titleCase(role)

/**
 * Pick a semantic colour for a domain status string. Returns a className
 * matching the .badge.<variant> selectors in index.css.
 */
export const statusVariant = (status) => {
  switch (status) {
    case 'approved':
    case 'completed':
    case 'submitted':
    case 'active':
      return 'success'
    case 'in_progress':
    case 'pending_review':
    case 'qa_review_pending':
    case 'rework_needed':
    case 'draft':
      return 'warning'
    case 'rejected':
    case 'archived':
    case 'skipped':
    case 'reassigned':
      return 'danger'
    case 'assigned':
      return 'info'
    default:
      return 'neutral'
  }
}

export const priorityVariant = (p) => {
  switch (p) {
    case 'P0': return 'danger'
    case 'P1': return 'warning'
    case 'P2': return 'info'
    case 'P3': return 'neutral'
    default:   return 'neutral'
  }
}
