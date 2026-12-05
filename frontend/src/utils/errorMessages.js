/**
 * Maps backend `error` codes (from the standard error envelope
 *   { error, message, field?, errors? }
 * ) into user-friendly strings.
 *
 * Use `getApiErrorMessage(error)` anywhere you handle an axios error.
 * If no specific mapping is found we fall back to a generic message
 * keyed by HTTP status, then a final catch-all.
 */

const CODE_MAP = {
  // Auth
  user_not_registered:    'This email is not registered. Please ask your admin to create an account for you.',
  session_expired:        'Your session has expired. Please sign in again.',
  // By the time the backend raises this, it has already confirmed the
  // email IS registered (see /auth/login) - so the only thing left that
  // could be wrong is the password.
  invalid_credentials:    'Incorrect password.',
  invalid_email_domain:   'Please sign in with your gmail.com email address.',
  email_domain_not_allowed: 'Users must have a gmail.com email address.',
  account_not_approved:   'Your account is not active. Please contact your admin.',

  // Validation
  validation_error:       'Some of the fields are not valid. Please review and try again.',

  // Conflict / integrity
  email_already_registered: 'A user with that email already exists.',
  labeller_id_already_registered: 'That labeller ID is already in use by another user.',
  category_name_exists:   'A category with that name already exists.',
  shift_name_exists:      'That shift already exists.',
  too_many_in_progress:   'You already have 3 tasks in progress. Send one for review before starting another.',
  assignment_not_started_yet: 'This task is scheduled for a later date. You can start it on its assigned date.',
  integrity_violation:    'This action conflicts with existing data.',
  conflict:               'This action conflicts with existing data.',

  // Generic
  not_found:              'The requested item could not be found.',
  forbidden:              'You do not have permission to perform this action.',
  bad_request:            'The request was not understood.',
  internal_error:         'Something went wrong on our side. Please try again shortly.',
  http_error:             'Unexpected error. Please try again.',
}

const STATUS_FALLBACK = {
  400: 'The request was not understood.',
  401: 'You need to sign in to continue.',
  403: 'You do not have permission to perform this action.',
  404: 'The requested item could not be found.',
  409: 'This action conflicts with existing data.',
  422: 'Some of the fields are not valid. Please review and try again.',
  429: 'Too many requests. Please slow down and try again.',
  500: 'Something went wrong on our side. Please try again shortly.',
  502: 'The server is temporarily unreachable. Please try again.',
  503: 'The service is temporarily unavailable. Please try again shortly.',
  504: 'The server took too long to respond. Please try again.',
}

const TOKEN_HUMANIZERS = [
  // missing_permission:tasks.create -> "You don't have permission to create tasks."
  {
    test: (code) => code?.startsWith?.('missing_permission:'),
    msg:  () => "You don't have permission to perform this action.",
  },
  // <resource>_not_found  -> "<Resource> was not found."
  {
    test: (code) => /_not_found$/.test(code || ''),
    msg:  (code) => {
      const resource = code.replace(/_not_found$/, '').replace(/_/g, ' ')
      return `${capitalize(resource)} was not found.`
    },
  },
]

const capitalize = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s

/**
 * Pull a sensible code + message + field out of any axios error.
 */
export const parseApiError = (err) => {
  // Network / no response
  if (err && err.code === 'ERR_NETWORK') {
    return {
      code: 'network_error',
      status: 0,
      message: 'Could not reach the server. Check your internet connection.',
      field: null,
      errors: null,
    }
  }
  if (err && err.code === 'ECONNABORTED') {
    return {
      code: 'timeout',
      status: 0,
      message: 'The request took too long. Please try again.',
      field: null,
      errors: null,
    }
  }
  const response = err?.response
  const status = response?.status ?? 0
  const data = response?.data || {}

  const code = data.error || data.detail || 'http_error'
  const field = data.field || null
  const errors = data.errors || null

  let message = CODE_MAP[code]
  if (!message) {
    for (const h of TOKEN_HUMANIZERS) {
      if (h.test(code)) { message = h.msg(code); break }
    }
  }
  // Plenty of endpoints raise HTTPException(detail="<actual sentence>") for
  // a business-rule error (e.g. "This task has 3 replicated copies and
  // can't be deleted while they exist. Delete the copies first.") - the
  // global handler echoes that same text into both `error` and `message`
  // (see install_exception_handlers), so `code` above ends up being the
  // whole sentence too and never matches CODE_MAP/TOKEN_HUMANIZERS. That
  // specific, actionable text is more useful than a generic per-status
  // line, so prefer it - but only when it actually reads as a sentence
  // (has whitespace), not a raw snake_case token like
  // "recording_already_started", which would look broken shown verbatim.
  if (!message && data.message && /\s/.test(data.message)) message = data.message
  if (!message) message = STATUS_FALLBACK[status]
  if (!message) message = data.message || 'Something went wrong. Please try again.'

  return { code, status, message, field, errors }
}

export const getApiErrorMessage = (err) => parseApiError(err).message

/**
 * Show a toast for a failed API call, with a consistent "Permission denied"
 * title whenever the failure was a 403 - instead of every call site's own
 * generic "Could not save/update/delete…" title, which doesn't tell the
 * user WHY it failed. Use in place of a raw `toast.error(parsed.message, title)`
 * in a catch block:
 *
 *   } catch (err) {
 *     apiErrorToast(toast, err, 'Could not update user')
 *   }
 */
export const apiErrorToast = (toast, err, fallbackTitle) => {
  const parsed = parseApiError(err)
  toast.error(parsed.message, parsed.status === 403 ? 'Permission denied' : fallbackTitle)
  return parsed
}
