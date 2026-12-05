/**
 * Single source of truth for permission codes used by the UI.
 * Mirrors the backend's PERMISSIONS registry in
 * backend/app/core/permissions.py.
 *
 * Use `hasPermission(user, code)` to gate UI elements.
 * `super_admin` always passes (matches backend bypass).
 */

export const PERMS = {
  // Pages (plain nav/page visibility, not tied to one specific action)
  DASHBOARD_VIEW:      'dashboard.view',
  MY_ASSIGNMENTS_VIEW:  'my_assignments.view',
  MY_RECORDINGS_VIEW:   'my_recordings.view',
  // Switch the app to the recorder's view (admins working their own tasks)
  RECORDER_MODE:        'recorder_mode.use',
  // Switch the app to the QA reviewer's view (admins reviewing recordings)
  QA_MODE:              'qa_mode.use',
  // How recordings sent for review are given to QA reviewers (admins)
  QA_ROUTING:           'qa_routing.manage',
  // Blind review: see who recorded / who reviewed (admins by default)
  IDENTITIES_VIEW:      'identities.view',
  // Report an issue (everyone) / see + handle all reports (admins)
  REPORTS_CREATE:       'reports.create',
  REPORTS_MANAGE:       'reports.manage',

  // Roles
  ROLES_LIST:        'roles.list',
  ROLES_CREATE:      'roles.create',
  ROLES_UPDATE:      'roles.update',
  ROLES_DELETE:      'roles.delete',
  PERMS_LIST:        'permissions.list',
  PERMS_ASSIGN:      'permissions.assign',

  // Users
  USERS_ME:          'users.me',
  USERS_LIST:        'users.list',
  USERS_CREATE:      'users.create',
  USERS_UPDATE:      'users.update',
  USERS_DELETE:      'users.delete',
  USERS_APPROVE:     'users.approve',
  USERS_RESET_PW:    'users.reset_password',

  // Shifts
  SHIFTS_LIST:       'shifts.list',
  SHIFTS_CREATE:     'shifts.create',
  SHIFTS_UPDATE:     'shifts.update',

  // Task categories
  CATS_LIST:         'task_categories.list',
  CATS_CREATE:       'task_categories.create',
  CATS_UPDATE:       'task_categories.update',

  // Task taxonomy (reading needs no permission)
  TAXONOMY_MANAGE:   'taxonomy.manage',

  // Tasks
  TASKS_LIST:        'tasks.list',
  TASKS_GET:         'tasks.get',
  TASKS_CREATE:      'tasks.create',
  TASKS_BULK_CREATE: 'tasks.bulk_create',
  TASKS_UPDATE:      'tasks.update',
  TASKS_DELETE_OWN:    'tasks.delete_own',
  TASKS_DELETE_OTHERS: 'tasks.delete_others',
  TASKS_STATUS:      'tasks.change_status',
  TASKS_REPLICATE:   'tasks.replicate',

  // Task comments
  COMMENTS_LIST:     'task_comments.list',
  COMMENTS_CREATE:   'task_comments.create',

  // Assignments
  ASSIGN_LIST:       'assignments.list',
  ASSIGN_GET:        'assignments.get',
  ASSIGN_CREATE:     'assignments.create',
  ASSIGN_SELF:       'assignments.self_assign',
  ASSIGN_UPDATE:     'assignments.update',
  ASSIGN_SKIP:       'assignments.skip',
  ASSIGN_REASSIGN:   'assignments.reassign',

  // Recordings
  REC_LIST:          'recordings.list',
  REC_LIST_ALL:      'recordings.list_all',
  REC_GET:           'recordings.get',
  REC_CREATE_ANY:    'recordings.create_any',
  REC_UPDATE:        'recordings.update',
  REC_REVIEW:        'recordings.review',

  // Task replications
  REPL_LIST:         'task_replications.list',
  REPL_CREATE:       'task_replications.create',

  // QA feedback
  QA_LIST:           'qa_feedback.list',
  QA_CREATE:         'qa_feedback.create',
  QA_UPDATE:         'qa_feedback.update',
}

export const ROLE_SUPER_ADMIN = 'super_admin'

/**
 * Permission codes for the UI. When /auth/session includes a `permissions`
 * array on the user object, that list is authoritative. Otherwise we fall
 * back to optimistic role defaults (see ROLE_DEFAULT_PERMS).
 *
 * NOTE: super_admin is deliberately NOT short-circuited to `true` here. The
 * backend's `require_permission()` still bypasses super_admin unconditionally
 * (a safety net so the role can never be locked out of its own Roles
 * screen) - see backend/app/core/permissions.py. But the UI should reflect
 * whatever is actually checked/unchecked for it on the Roles screen, so
 * unchecking e.g. "My assignments" for super_admin hides that menu item /
 * blocks that route, even though the API would still technically allow it.
 */
export const hasPermission = (user, _code) => {
  if (!user) return false
  // If/when the backend ships a `permissions` array on the user, prefer that:
  if (Array.isArray(user.permissions)) return user.permissions.includes(_code)
  // Conservative default: assume false so the UI doesn't promise the user
  // something the server will then deny. Specific role mappings below give
  // sensible defaults so common roles see most of the app.
  return ROLE_DEFAULT_PERMS[user.role]?.has(_code) ?? false
}

/**
 * Optimistic permission table per role name so the UI is usable without a
 * permissions payload from /auth/session. The server is still authoritative.
 * Mirrors DEFAULT_ROLE_PERMISSIONS in backend/app/core/permissions.py.
 */
const set = (...codes) => new Set(codes)

// A recorder's whole world is their own work - no task-catalogue access
// (that's admin's job now, including the Task Category screen), beyond
// TASKS_GET so the read-only task popup (opened from a task key on
// Dashboard/My assignments) still works - it shows a category name from
// TaskResponse.category_name (denormalized server-side), not a separate
// CATS_LIST-gated fetch.
// TASKS_DELETE_OWN is included even though recorder has no TASKS_CREATE by
// default - "delete something you made yourself" is a low-risk baseline,
// not a privilege escalation, so it's not worth gating behind an admin
// opt-in. It only does anything once TASKS_CREATE is also granted via the
// Roles screen - mirrors backend DEFAULT_ROLE_PERMISSIONS.
const RECORDER_PERMS = set(
  PERMS.DASHBOARD_VIEW, PERMS.MY_ASSIGNMENTS_VIEW, PERMS.MY_RECORDINGS_VIEW,
  PERMS.USERS_ME, PERMS.TASKS_GET, PERMS.TASKS_DELETE_OWN,
  PERMS.REPORTS_CREATE,
  // their own tasks (My assignments > My created): manual create, edit, assign to themselves
  PERMS.TASKS_CREATE, PERMS.TASKS_UPDATE, PERMS.CATS_LIST, PERMS.ASSIGN_SELF,
)

// QA can also work as a recorder day-to-day, on top of reviewing whatever's
// sent to them - deliberately no REC_LIST_ALL, so their own queue stays
// scoped to just what's routed to them. Unlike recorder, QA keeps
// CATS_LIST (matches backend DEFAULT_ROLE_PERMISSIONS - only recorder had
// it removed).
const QA_PERMS = set(
  // Dashboard + QA Feedback; their own recording work is in recorder view.
  PERMS.DASHBOARD_VIEW, PERMS.USERS_ME, PERMS.TASKS_GET, PERMS.TASKS_DELETE_OWN,
  PERMS.REC_LIST, PERMS.REC_GET, PERMS.REC_REVIEW,
  PERMS.QA_LIST, PERMS.QA_CREATE, PERMS.QA_UPDATE,
  PERMS.RECORDER_MODE,
  PERMS.REPORTS_CREATE,
)

// Admin's job is task management + people management - MY_ASSIGNMENTS_VIEW
// is deliberately not included by default (admins assign/manage work,
// they don't pick up their own queue out of the box); MY_RECORDINGS_VIEW
// and QA_* stay QA/recorder-only, that's their own domain.
const ADMIN_PERMS = set(
  PERMS.DASHBOARD_VIEW,
  PERMS.USERS_ME,
  PERMS.USERS_LIST, PERMS.USERS_CREATE, PERMS.USERS_UPDATE, PERMS.USERS_APPROVE, PERMS.USERS_RESET_PW,
  PERMS.ROLES_LIST, PERMS.PERMS_LIST, PERMS.PERMS_ASSIGN,
  PERMS.SHIFTS_LIST,
  PERMS.CATS_LIST, PERMS.CATS_CREATE, PERMS.CATS_UPDATE,
  PERMS.TASKS_LIST, PERMS.TASKS_GET, PERMS.TASKS_CREATE, PERMS.TASKS_UPDATE, PERMS.TASKS_BULK_CREATE,
  PERMS.TASKS_DELETE_OWN, PERMS.TASKS_DELETE_OTHERS, PERMS.TASKS_STATUS, PERMS.TASKS_REPLICATE,
  PERMS.COMMENTS_LIST, PERMS.COMMENTS_CREATE,
  PERMS.ASSIGN_LIST, PERMS.ASSIGN_GET, PERMS.ASSIGN_CREATE, PERMS.ASSIGN_UPDATE, PERMS.ASSIGN_REASSIGN,
  PERMS.REC_LIST, PERMS.REC_LIST_ALL, PERMS.REC_GET, PERMS.REC_REVIEW,
  PERMS.RECORDER_MODE, PERMS.QA_MODE, PERMS.QA_ROUTING,
  PERMS.IDENTITIES_VIEW,
  PERMS.REPORTS_CREATE, PERMS.REPORTS_MANAGE,
)

export const ROLE_DEFAULT_PERMS = {
  recorder: RECORDER_PERMS,
  qa: QA_PERMS,
  admin: ADMIN_PERMS,
  super_admin: ADMIN_PERMS, // also short-circuited above
}

/** What the app shows while someone is in recorder view: exactly a
 *  recorder's default screens, whatever their real role allows. */
export const RECORDER_VIEW_PERMS = RECORDER_PERMS
/** ... and in the QA view: exactly a QA reviewer's screens. */
export const QA_VIEW_PERMS = new Set([...QA_PERMS].filter((c) => c !== PERMS.RECORDER_MODE))

export const hasAnyPermission = (user, codes = []) =>
  codes.some((c) => hasPermission(user, c))
