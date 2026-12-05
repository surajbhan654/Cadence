import React, { useCallback, useMemo, useState } from 'react'
import Badge from '../components/common/Badge'
import Button from '../components/common/Button'
import Select from '../components/common/Select'
import MultiSelect from '../components/common/MultiSelect'
import WorkloadPanel from '../components/tasks/WorkloadPanel'
import SearchInput from '../components/common/SearchInput'
import HeaderFilter from '../components/common/HeaderFilter'
import Table from '../components/common/Table'
import Pagination from '../components/common/Pagination'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import Spinner from '../components/common/Spinner'
import PageHeader from '../components/layout/PageHeader'
import PermissionGate from '../components/auth/PermissionGate'
import SelectionActions from '../components/common/SelectionActions'
import { RecorderCommentBlock, QaFeedbackBlock, AttemptHistory } from '../components/tasks/RecordingCommentsSection'
import { IconUsers, IconQaCheck, IconEye, IconDownload } from '../components/common/Icons'
import { useApi, LIVE_POLL_MS } from '../hooks/useApi'
import { useToast } from '../hooks/useToast'
import { useConfirm } from '../context/ConfirmContext'
import { useAuth } from '../hooks/useAuth'
import { taskApi } from '../api/tasks'
import { taskCategoryApi } from '../api/taskCategories'
import { userApi } from '../api/users'
import { assignmentApi } from '../api/assignments'
import { PERMS } from '../utils/permissions'
import { formatDate, formatDateTime, ldapFromEmail, priorityVariant, titleCase } from '../utils/format'
import { parseApiError, apiErrorToast } from '../utils/errorMessages'
import log from '../utils/logger'
import NewTaskMenu from '../components/tasks/NewTaskMenu'
import AiGenerateModal from '../components/tasks/AiGenerateModal'
import ImportSheetModal from '../components/tasks/ImportSheetModal'
import TaskFormModal from '../components/tasks/TaskFormModal'
import ReplicateModal from '../components/tasks/ReplicateModal'
import TaskOverview from '../components/tasks/TaskOverview'
import { useTaxonomy } from '../hooks/useTaxonomy'
import '../styles/tasks.css' // also pulled in by TaskOverview; explicit for the list cells
import UserLink from '../components/users/UserLink'


// Column-header sorting (server-side, see _SORTS in backend/app/crud/task.py).
// Each click moves to the next order; the last one returns to the default
// (newest first). Priority brings one level to the top at a time.
const SORT_DEFAULT = 'newest'
const SORT_CYCLES = {
  priority: ['priority_p0', 'priority_p1', 'priority_p2', 'priority_p3'],
  category: ['category', 'category_desc'],
  title: ['title', 'title_desc'],
  key: ['key', 'key_desc'],
  created: ['newest', 'oldest'],
}
const nextSort = (column, current) => {
  const cycle = SORT_CYCLES[column]
  const i = cycle.indexOf(current)
  return i === cycle.length - 1 ? SORT_DEFAULT : cycle[i + 1] // -1 (another column) -> the first
}

const SOURCE_LABEL = { manual: 'Manual', sheet: 'Sheet', ai: 'AI' }

const PAGE = 25

// The single "Status" shown everywhere - see EffectiveStatus in the backend.
const EFFECTIVE_STATUS = {
  draft: { variant: 'neutral', label: 'Unassigned' },
  assigned: { variant: 'info', label: 'Assigned' },
  in_progress: { variant: 'warning', label: 'In Progress' },
  pending_review: { variant: 'warning', label: 'Pending Review' },
  completed: { variant: 'success', label: 'Completed' },
  rejected: { variant: 'danger', label: 'Rejected' },
}
const StatusBadge = ({ status }) => {
  const s = EFFECTIVE_STATUS[status] || EFFECTIVE_STATUS.draft
  return <Badge variant={s.variant}>{s.label}</Badge>
}

// Mirrors backend/app/api/tasks.py::_check_task_deletable's status table -
// once real work has started or it's anywhere in the QA pipeline, only a
// super_admin can delete it. "assigned" (not started) and "draft" aren't
// here on purpose - nothing real to lose yet, so those stay deletable.
const DELETE_LOCKED_STATUSES = new Set(['in_progress', 'pending_review', 'completed', 'rejected'])

const STATUS_FILTER_OPTIONS = [
  ...Object.entries(EFFECTIVE_STATUS).map(([value, s]) => ({ value, label: s.label })),
]

const TasksPage = () => {
  const { hasPermission, user } = useAuth()
  const [sort, setSort] = useState(SORT_DEFAULT)
  const [effectiveStatus, setEffectiveStatus] = useState([])
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  // Task v2 filters, set from the column headers (lists of taxonomy ids, [] = any).
  const [agentId, setAgentId] = useState([])
  const [domainId, setDomainId] = useState([])
  const [roomId, setRoomId] = useState([])
  const [skip, setSkip] = useState(0)
  const [showCreate, setShowCreate] = useState(false)
  const [showAi, setShowAi] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const { tx } = useTaxonomy()
  const [editingTask, setEditingTask] = useState(null)
  const [detailStack, setDetailStack] = useState([]) // [task, task, ...] - last is current
  // Separate from detailStack - stays set after the detail popup is closed,
  // so the row you were just looking at stays visibly marked until you
  // click a different one (not just while the popup happens to be open).
  const [highlightedTaskId, setHighlightedTaskId] = useState(null)
  const [assigningTaskIds, setAssigningTaskIds] = useState(null) // array|null
  const [bulkDeleteIds, setBulkDeleteIds] = useState(null) // array|null - selected rows -> "Delete selected"
  const [selected, setSelected] = useState(() => new Set()) // task_id (may include a replicated task selected "alone")
  const [viewingReplicationsFor, setViewingReplicationsFor] = useState(null) // task | null
  const [viewingAssignmentFor, setViewingAssignmentFor] = useState(null) // task | null - "Assigned to" column's info icon
  // True when the Replications popup was opened by checking a task's row
  // checkbox (pre-select every unassigned copy + the parent) rather than by
  // clicking the "N copies" badge (plain browsing, nothing pre-selected).
  const [replicationsPreselect, setReplicationsPreselect] = useState(false)
  // Asked right after checking a replicated task's row checkbox, before
  // deciding whether to open the Replications popup at all.
  const [confirmingReplicasFor, setConfirmingReplicasFor] = useState(null) // task | null
  // Header "select all" hit tasks that have copies: { ids, families } | null
  const [confirmingSelectAll, setConfirmingSelectAll] = useState(null)
  const [selectingAll, setSelectingAll] = useState(false)
  // Root task ids "select all" picked for the current filters (all pages).
  const [allMatchingIds, setAllMatchingIds] = useState(null)
  // Set only when a task's detail was opened FROM the replications popup -
  // remembers which parent to reopen when the user backs out, instead of
  // the popup just being gone (see backFromDetail).
  const [returnToReplicationsFor, setReturnToReplicationsFor] = useState(null) // task | null
  const toast = useToast()

  // assignments.create: any task to anyone. assignments.self_assign
  // (recorders): only tasks they created, only to themselves.
  const canAssignAny = hasPermission(PERMS.ASSIGN_CREATE)
  const selfAssignOnly = !canAssignAny && hasPermission(PERMS.ASSIGN_SELF)
  const canAssign = canAssignAny || selfAssignOnly
  const canAssignTask = (t) => !!t && (canAssignAny || (selfAssignOnly && t.created_by === user?.user_id))
  const canBulkCreate = hasPermission(PERMS.TASKS_BULK_CREATE)
  const canReplicate = hasPermission(PERMS.TASKS_REPLICATE)
  const canUpdate = hasPermission(PERMS.TASKS_UPDATE)
  const canDeleteOwn = hasPermission(PERMS.TASKS_DELETE_OWN)
  const canDeleteOthers = hasPermission(PERMS.TASKS_DELETE_OTHERS)
  const openDetail = (t) => { setDetailStack([t]); setHighlightedTaskId(t.task_id) }
  const pushDetail = (t) => { setDetailStack((s) => [...s, t]); setHighlightedTaskId(t.task_id) }
  const popDetail = () => setDetailStack((s) => s.slice(0, -1))
  const closeDetail = () => { setDetailStack([]); setReturnToReplicationsFor(null) }
  const backFromDetail = () => {
    if (returnToReplicationsFor) {
      const parent = returnToReplicationsFor
      setReturnToReplicationsFor(null)
      setDetailStack([])
      setViewingReplicationsFor(parent)
    } else {
      popDetail()
    }
  }

  // The children/family endpoints return a lightweight TaskChildSummary
  // (just enough for a preview row) - navigating INTO a copy needs the
  // full task record, same shape as any row in the main list.
  const openChildDetail = async (childId) => {
    const full = await taskApi.get(childId)
    openDetail(full)
  }
  const pushChildDetail = async (childId) => {
    const full = await taskApi.get(childId)
    pushDetail(full)
  }
  // From the replications popup specifically - remembers the parent so
  // "← Back" returns to that list instead of just closing.
  // The copies list stays open underneath; the copy's details open on top
  // and closing them returns to the list.
  const openChildDetailFromReplications = async (_parentTask, childId) => {
    const full = await taskApi.get(childId)
    pushDetail(full)
  }
  // remount the copies list after a change made from a copy's popup
  const [replicationsKey, setReplicationsKey] = useState(0)

  React.useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => clearTimeout(id)
  }, [search])

  const filterKey = [sort, effectiveStatus, createdFrom, createdTo, debouncedSearch,
    agentId, domainId, roomId].join('|')
  React.useEffect(() => { setSkip(0); setSelected(new Set()); setAllMatchingIds(null) }, [filterKey])
  // A room only makes sense inside its domain: drop rooms whose domain was unpicked.
  React.useEffect(() => {
    if (!tx) return
    const allowed = new Set(domainId.flatMap((d) => tx.children('domain_room', Number(d)).map((r) => String(r.item_id))))
    setRoomId((rooms) => (rooms.every((r) => allowed.has(String(r))) ? rooms : rooms.filter((r) => allowed.has(String(r)))))
  }, [domainId, tx])

  const params = useMemo(() => ({
    limit: PAGE, skip,
    ...(sort !== SORT_DEFAULT ? { sort } : {}),
    ...(effectiveStatus.length ? { effective_status: effectiveStatus } : {}),
    ...(createdFrom ? { created_from: createdFrom } : {}),
    ...(createdTo ? { created_to: createdTo } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(agentId.length ? { agent_type_id: agentId } : {}),
    ...(domainId.length ? { domain_id: domainId } : {}),
    ...(roomId.length ? { room_id: roomId } : {}),
  }), [filterKey, skip]) // eslint-disable-line react-hooks/exhaustive-deps

  // pollMs: status/assignment on a task changes from other users' actions
  // (another admin assigning it, a recorder submitting, QA reviewing) -
  // poll so the catalogue reflects that without a manual reload.
  const { data, loading, error, refetch } = useApi(
    () => taskApi.listPage(params),
    [params],
    // Same filters/page -> same key: coming back shows the list instantly.
    { pollMs: LIVE_POLL_MS, cacheKey: `tasks.list:${JSON.stringify(params)}` },
  )
  const cats = useApi(() => taskCategoryApi.list({ limit: 200 }), [], { cacheKey: 'categories.all', staleMs: 60_000 })

  const rows = data?.items ?? []
  const total = data?.total
  // column-header filters (Setup: agent, Status, Location: domain + room)
  const columnFiltered = [effectiveStatus, agentId, domainId, roomId].some((v) => v.length > 0)
  const clearColumnFilters = () => { setEffectiveStatus([]); setAgentId([]); setDomainId([]); setRoomId([]) }
  // rooms of every picked domain
  const roomOptions = tx
    ? domainId.flatMap((d) => tx.children('domain_room', Number(d)).map((r) => ({ value: r.item_id, label: r.name })))
    : []
  // `sort` prop for a sortable column header (see Table)
  const sortBy = (column, dir, label, reserve) => ({
    dir, label, reserve,
    title: nextSort(column, sort) === SORT_DEFAULT ? 'Back to newest first' : 'Sort',
    onClick: () => setSort(nextSort(column, sort)),
  })
  const prioritySort = SORT_CYCLES.priority.includes(sort) ? sort.slice(-2).toUpperCase() : null
  // A-Z -> Z-A -> default (title, category)
  const alphaSort = (column) => sortBy(column,
    sort === column ? 'asc' : sort === `${column}_desc` ? 'desc' : null,
    sort === column ? 'A–Z' : sort === `${column}_desc` ? 'Z–A' : null, 'A–Z')
  const txOptions = (kind) => (tx ? tx.items(kind).map((i) => ({ value: i.item_id, label: i.name })) : [])
  const categories = cats.data ?? []
  const categoryName = (id) => titleCase(categories.find((c) => c.task_category_id === id)?.name) || `#${id}`

  // Edit stays permission-gated + ownership-restricted the way it always
  // was (mirrors backend _assert_owns_or_privileged, which only restricts
  // recorders - admin/super_admin can edit any task once they hold
  // tasks.update).
  const canEditTask = (t) => {
    if (!t || !canUpdate) return false
    // approved by QA: final for everyone (backend refuses it too)
    if (t.effective_status === 'completed') return false
    if (user?.role === 'admin' || user?.role === 'super_admin') return true
    return t.created_by === user?.user_id
  }

  // Delete is its own, more granular check - two separate permissions
  // (tasks.delete_own / tasks.delete_others) instead of one, applied
  // uniformly by ownership regardless of role (mirrors the backend).
  // In progress, or anywhere in the QA pipeline, locks a task down to
  // super_admin only - checked first since it overrides both codes.
  // "assigned" (not started) and "draft" stay freely deletable - mirrors
  // backend/app/api/tasks.py::_check_task_deletable's status table.
  // (A further server-side rule - already-reviewed-by-QA even if the
  // status has since moved on - isn't checkable here without another
  // request; that case still surfaces via the blocked-reason message
  // after clicking Delete instead of being hidden upfront.)
  const canDeleteTask = (t) => {
    if (!t) return false
    if (user?.role === 'super_admin') {
      const isOwner = t.created_by === user?.user_id
      return isOwner ? canDeleteOwn : canDeleteOthers
    }
    if (DELETE_LOCKED_STATUSES.has(t.effective_status)) return false
    // a recorder's own task can't be deleted once it's assigned (still editable)
    if (user?.role === 'recorder' && (t.is_assigned || t.effective_status !== 'draft')) return false
    const isOwner = t.created_by === user?.user_id
    return isOwner ? canDeleteOwn : canDeleteOthers
  }

  // A task with no replications just toggles into the simple multi-task
  // bulk-select (feeds "Assign selected" / "Delete selected" in the page
  // header). For an assign-capable user, a task WITH replications is asked
  // first - it might get selected on its own (plain toggle) or, if they
  // want its copies too, opens the Replications popup pre-selected with
  // every unassigned copy (and the parent, if unassigned). That popup is
  // assign-only, so a delete-only user (no canAssign) just plain-toggles a
  // task with copies too - bulk-deleting a family without ALL its copies
  // in the selection gets a clear "still has N copies" message back from
  // the server; cascading a family in one shot is what the per-task detail
  // view's Delete button is for (see TaskDetailModal).
  // parent task_id -> copy ids selected along with it, so unticking the
  // parent drops them instantly.
  const copiesPicked = React.useRef(new Map())
  const clearSelection = () => { setSelected(new Set()); setAllMatchingIds(null); copiesPicked.current.clear() }

  const toggleSelect = (task) => {
    if (canAssign && task.child_count > 0) {
      if (selected.has(task.task_id)) {
        // Unchecking the parent must also drop any of its replicated
        // copies that got selected alongside it (via the Replications
        // popup) - those copies aren't their own row here, so leaving
        // them behind in `selected` would be an invisible, unexplainable
        // "ghost" count in the header's Assign/Delete control with no way
        // to see or undo it from this table.
        // Untick straight away (no popup, no wait); its copies that came
        // along via "Yes, review copies" / select-all are known locally.
        const copies = copiesPicked.current.get(task.task_id) || []
        copiesPicked.current.delete(task.task_id)
        setSelected((prev) => {
          const next = new Set(prev)
          next.delete(task.task_id)
          copies.forEach((id) => next.delete(id))
          return next
        })
        return
      }
      setConfirmingReplicasFor(task)
      return
    }
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(task.task_id) ? next.delete(task.task_id) : next.add(task.task_id)
      return next
    })
  }

  const selectedTaskIds = useMemo(() => Array.from(selected), [selected])

  // Header checkbox = "select all" for the current search + filters, across
  // every page (so the count doesn't depend on which page is showing or how
  // the list is filtered). While assigning that means the unassigned tasks;
  // a delete-only user can pick any task. Tasks with unassigned copies get a
  // confirmation first.
  const allPicked = !!allMatchingIds?.length && allMatchingIds.every((id) => selected.has(id))
  const toggleSelectAll = async () => {
    if (selected.size > 0) { clearSelection(); return }
    setSelectingAll(true)
    try {
      const { limit: _l, skip: _s, ...filters } = params
      const { items, truncated } = await taskApi.selection(filters)
      if (truncated) toast.error(`Only the first ${items.length} matching tasks can be selected at once - narrow the filters to pick the rest.`)
      const ids = items.filter((t) => (canAssign ? !t.is_assigned : true)).map((t) => t.task_id)
      const families = canAssign ? items.filter((t) => t.unassigned_copy_ids.length) : []
      if (!ids.length && !families.length) {
        toast.error('There are no unassigned tasks to select.')
        return
      }
      if (families.length) { setConfirmingSelectAll({ ids, families }); return }
      setSelected(new Set(ids))
      setAllMatchingIds(ids)
    } catch (err) {
      toast.error(parseApiError(err).message)
    } finally { setSelectingAll(false) }
  }
  const confirmSelectAll = (withCopies) => {
    const { ids, families } = confirmingSelectAll
    const copyIds = withCopies ? families.flatMap((t) => t.unassigned_copy_ids) : []
    if (withCopies) families.forEach((t) => copiesPicked.current.set(t.task_id, t.unassigned_copy_ids))
    setSelected(new Set([...ids, ...copyIds]))
    setAllMatchingIds(ids)
    setConfirmingSelectAll(null)
  }

  // The "nothing left to assign" lock only makes sense while assigning -
  // gated on canAssign so a delete-only user can still select an already-
  // assigned task to bulk-delete it.
  const isSelectLocked = (t) => (canAssign && t.is_assigned && !t.child_count) || (selfAssignOnly && t.created_by !== user?.user_id)

  const columns = [
    ...((canAssign || canDeleteOwn || canDeleteOthers) ? [{
      key: 'sel', width: 36,
      header: (
        <HeaderCheckbox
          checked={allPicked}
          indeterminate={selected.size > 0 && !allPicked}
          disabled={total === 0 || selectingAll}
          onChange={toggleSelectAll}
          label={selected.size > 0 ? 'Deselect all' : (canAssign ? 'Select all unassigned tasks' : 'Select all tasks')}
        />
      ),
      render: (t) => {
        const locked = isSelectLocked(t)
        return (
          <label
            className="table-cell-select"
            onClick={(e) => e.stopPropagation()}
            title={locked ? 'Already assigned' : (canAssign && t.child_count > 0 ? 'Choose which replicated copies to assign' : undefined)}
          >
            <input
              type="checkbox"
              className="table-checkbox"
              checked={selected.has(t.task_id)}
              disabled={locked}
              onChange={() => toggleSelect(t)}
              aria-label={`Select ${t.task_key}`}
            />
          </label>
        )
      },
    }] : []),
    {
      key: 'key', header: 'Key',
      sort: sortBy('key', sort === 'key' ? 'asc' : sort === 'key_desc' ? 'desc' : null),
      render: (t) => (
        <div className="col" style={{ gap: 4, minWidth: 143 }}>
          {/* key with its copies badge right beside it, source underneath */}
          <div className="row-tight" style={{ flexWrap: 'nowrap' }}>
            <span className="mono" style={{ whiteSpace: 'nowrap' }}>{t.task_key}</span>
            {t.child_count > 0 && (
              <Badge
                variant="neutral" className="badge-clickable copies-badge"
                onClick={(e) => {
                  e.stopPropagation()
                  setReplicationsPreselect(false)
                  setViewingReplicationsFor(t)
                }}
              >
                {t.child_count} cop{t.child_count === 1 ? 'y' : 'ies'}
              </Badge>
            )}
          </div>
          <span className={`ts-source${t.generation_source === 'ai' ? ' ai' : ''}`} style={{ alignSelf: 'flex-start' }}>
            {SOURCE_LABEL[t.generation_source] || 'Manual'}
          </span>
        </div>
      ),
    },
    {
      key: 'title', header: 'Title', grow: true,
      render: (t) => (
        <div className="col" style={{ gap: 2 }}>
          <span className="truncate" style={{ fontWeight: 600 }}>{t.title}</span>
          <span className="subtle text-xs truncate">{t.description}</span>
        </div>
      ),
      sort: alphaSort('title'),
    },
    {
      key: 'category', header: 'Category', render: (t) => <CategoryCell name={categoryName(t.category_id)} />,
      sort: alphaSort('category'),
    },
    {
      key: 'setup', header: 'Setup', render: (t) => <SetupCell tx={tx} task={t} />,
      // agent (Human / Humanoid / ...) is the first line of this column
      headerExtra: <HeaderFilter label="Agent" value={agentId} onChange={setAgentId}
        options={txOptions('agent_type')} />,
    },
    {
      key: 'location', header: 'Location', render: (t) => <LocationCell tx={tx} task={t} />,
      // domain, then a room inside it (rooms only make sense per domain)
      headerExtra: <HeaderFilter label="Location" sections={[
        { label: 'Domain', value: domainId, onChange: setDomainId, options: txOptions('domain') },
        {
          label: 'Room', value: roomId, onChange: setRoomId,
          options: roomOptions,
          emptyNote: domainId.length ? null : 'Pick a domain first',
        },
      ]} />,
    },
    {
      key: 'priority', header: 'Priority', render: (t) => <Badge variant={priorityVariant(t.priority)}>{t.priority}</Badge>,
      sort: sortBy('priority', prioritySort ? 'asc' : null, prioritySort, 'P0'),
    },
    {
      key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.effective_status} />,
      headerExtra: <HeaderFilter label="Status" value={effectiveStatus} onChange={setEffectiveStatus} options={STATUS_FILTER_OPTIONS} />,
    },
    {
      key: 'assignedTo', header: 'Assigned to', width: 150, align: 'center', defaultHidden: true,
      render: (t) => t.is_assigned ? (
        <span className="row-tight" style={{ justifyContent: 'center' }}>
          <UserLink userId={t.assigned_recorder_id} className="text-sm">
            {ldapFromEmail(t.assigned_recorder_email, t.assigned_recorder_name)}
          </UserLink>
          <button
            type="button"
            className="icon-btn"
            title="View details"
            aria-label={`View assignment details for ${t.task_key}`}
            onClick={(e) => { e.stopPropagation(); setViewingAssignmentFor(t) }}
          >
            <IconEye width={15} height={15} />
          </button>
        </span>
      ) : (
        <span className="subtle text-sm">—</span>
      ),
    },
    {
      // date only, so the column stays narrow; the time is on hover
      // off by default: with it on, the table no longer fits a laptop screen
      key: 'created', header: 'Created At', width: 130, defaultHidden: true,
      render: (t) => <span title={formatDateTime(t.created_at)} style={{ whiteSpace: 'nowrap' }}>{formatDate(t.created_at)}</span>,
      sort: sortBy('created', sort === 'newest' ? 'desc' : sort === 'oldest' ? 'asc' : null),
    },
    { key: 'expectedTime', header: 'Estimated Time', defaultHidden: true, width: 130, render: (t) => `${t.estimated_time_minutes} min` },
    {
      // Empty until the recorder has actually submitted - it's computed from
      // real started_at/ended_at timestamps, not known while still draft/
      // in progress (see crud/task.py::_annotate on the backend).
      key: 'totalTime', header: 'Actual Duration', defaultHidden: true, width: 130,
      render: (t) => t.actual_time_minutes != null ? `${t.actual_time_minutes} min` : <span className="subtle text-sm">—</span>,
    },
    {
      // The moment the recorder hit Submit (recording_logs.ended_at) - empty
      // until then, same as Actual Time.
      key: 'submittedAt', header: 'Submitted at', defaultHidden: true, width: 160,
      render: (t) => t.submitted_at ? formatDateTime(t.submitted_at) : <span className="subtle text-sm">—</span>,
    },
    // The bulk-select checkbox isn't a data column - always shown when the
    // user can assign, never subject to the Columns picker.
  ]

  return (
    <>
      <PageHeader
        title="Tasks"
        description="The catalogue of work available for assignment."
        actions={
          <div className="row-tight">
            <PermissionGate permission={PERMS.TASKS_CREATE}>
              {canBulkCreate
                ? <NewTaskMenu onManual={() => setShowCreate(true)} onImport={() => setShowImport(true)} onAiGenerate={() => setShowAi(true)} />
                : <Button onClick={() => setShowCreate(true)}>+ New task</Button>}
            </PermissionGate>
          </div>
        }
      />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body tight">
          <div className="filters-row">
            <SearchInput
              placeholder="Search by title, key, or description"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: '1 1 200px' }}
            />
            <div className="row-tight date-range">
              <span className="text-xs subtle">From</span>
              <input type="date" className="input" style={{ width: 150 }}
                value={createdFrom} onChange={(e) => setCreatedFrom(e.target.value)} max={createdTo || undefined} />
              <span className="text-xs subtle">To</span>
              <input type="date" className="input" style={{ width: 150 }}
                value={createdTo} onChange={(e) => setCreatedTo(e.target.value)} min={createdFrom || undefined} />
              {(createdFrom || createdTo) && (
                <Button size="sm" variant="ghost" onClick={() => { setCreatedFrom(''); setCreatedTo('') }}>Clear</Button>
              )}
            </div>
          </div>
        </div>
      </div>

      <Table
        tableId="tasks"
        toolbar={typeof total === 'number' && (
          <div className="table-stats">
            {/* Total = main tasks (the rows) + their replicated copies; hover for the split */}
            {typeof data?.copies === 'number' ? (
              <span className="stat-tip" tabIndex={0} aria-describedby="tasks-total-split">
                Total: <strong>{(total + data.copies).toLocaleString()}</strong>
                <span id="tasks-total-split" role="tooltip" className="stat-tip-body">
                  <span>Main Task: <strong>{total.toLocaleString()}</strong></span>
                  <span>Copied Task: <strong>{data.copies.toLocaleString()}</strong></span>
                </span>
              </span>
            ) : (
              <span>Total: <strong>{total.toLocaleString()}</strong></span>
            )}
            {selectedTaskIds.length > 0 && (
              <span className="table-stats-selected">Selected: <strong>{selectedTaskIds.length}</strong></span>
            )}
          </div>
        )}
        actions={selectedTaskIds.length > 0 && (
          <SelectionActions
            count={selectedTaskIds.length}
            canAssign={canAssign}
            canDelete={canDeleteOwn || canDeleteOthers}
            onAssign={() => setAssigningTaskIds(selectedTaskIds)}
            onDelete={() => setBulkDeleteIds(selectedTaskIds)}
          />
        )}
        columns={columns}
        rows={rows}
        rowKey="task_id"
        loading={loading}
        error={error}
        onRetry={refetch}
        emptyTitle="No tasks match"
        emptyDescription="Try adjusting your filters."
        emptyAction={columnFiltered && (
          <Button variant="secondary" size="sm" onClick={clearColumnFilters}>Clear column filters</Button>
        )}
        emptyIcon="📋"
        onRowClick={(t) => openDetail(t)}
        rowClassName={(t) => t.task_id === highlightedTaskId ? 'row-active' : ''}
        footer={
          <Pagination
            skip={skip} limit={PAGE} count={rows.length} total={total}
            onPrev={() => setSkip((s) => Math.max(0, s - PAGE))}
            onNext={() => setSkip((s) => s + PAGE)}
            onPage={(p) => setSkip(p * PAGE)}
          />
        }
      />

      {showImport && (
        <ImportSheetModal
          toast={toast}
          onClose={() => setShowImport(false)}
          onCreated={(created) => {
            toast.success(`${created.length} task${created.length === 1 ? '' : 's'} imported from the sheet.`)
            setShowImport(false)
            refetch()
          }}
        />
      )}

      {showAi && (
        <AiGenerateModal
          categories={categories}
          toast={toast}
          onClose={() => setShowAi(false)}
          onCreated={(created) => {
            toast.success(`${created.length} task${created.length === 1 ? '' : 's'} created with AI.`)
            setShowAi(false)
            refetch()
          }}
        />
      )}

      {showCreate && (
        <TaskFormModal
          categories={categories}
          onClose={() => setShowCreate(false)}
          onSaved={(t, { keepOpen } = {}) => {
            toast.success(`Task ${t.task_key} created.`)
            if (!keepOpen) setShowCreate(false)
            refetch()
          }}
        />
      )}

      {editingTask && (
        <TaskFormModal
          categories={categories}
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={(t) => {
            toast.success(`Task ${t.task_key} updated.`)
            setEditingTask(null)
            closeDetail()
            refetch()
          }}
        />
      )}

      {/* Opening a copy from a task's popup stacks it on top - the main
          task's popup stays open underneath; closing the copy returns to it. */}
      {detailStack.map((dt, i) => (
        <TaskDetailModal
          key={`${i}-${dt.task_id}`}
          task={dt}
          hasBack={i === 0 && !!returnToReplicationsFor}
          categories={categories}
          canEdit={canEditTask(dt)}
          canDelete={canDeleteTask(dt)}
          canReplicate={canReplicate && !dt.replicated_from}
          canAssign={canAssignTask(dt)}
          onClose={i === 0 ? closeDetail : popDetail}
          onBack={backFromDetail}
          onEdit={(t) => { closeDetail(); setEditingTask(t) }}
          onDeleted={() => { closeDetail(); refetch(); setReplicationsKey((k) => k + 1) }}
          onAssign={(t) => setAssigningTaskIds([t.task_id])}
          onNavigateChild={(t) => pushDetail(t)}
          onNavigateChildById={(id) => pushChildDetail(id)}
          onReplicated={refetch}
          toast={toast}
        />
      ))}

      {assigningTaskIds && (
        <AssignModal
          taskIds={assigningTaskIds}
          selfOnly={selfAssignOnly}
          me={user}
          onClose={() => setAssigningTaskIds(null)}
          onDone={(result) => {
            setAssigningTaskIds(null)
            setSelected(new Set())
            refetch()
            const n = result.created?.length ?? 1
            toast.success(`Assigned ${n} task${n === 1 ? '' : 's'}.`)
            if (result.skipped?.length) {
              toast.error(`${result.skipped.length} task(s) already had an active assignment and were skipped.`)
            }
          }}
          toast={toast}
        />
      )}

      {bulkDeleteIds && (
        <BulkDeleteModal
          taskIds={bulkDeleteIds}
          onClose={() => setBulkDeleteIds(null)}
          onDeleted={(deletedIds) => {
            setBulkDeleteIds(null)
            setSelected((prev) => {
              const next = new Set(prev)
              deletedIds.forEach((id) => next.delete(id))
              return next
            })
            refetch()
            toast.success(`Deleted ${deletedIds.length} task${deletedIds.length === 1 ? '' : 's'}.`)
          }}
        />
      )}

      {confirmingSelectAll && (() => {
        const fam = confirmingSelectAll.families
        const n = confirmingSelectAll.ids.length
        const copies = fam.reduce((sum, t) => sum + t.unassigned_copy_ids.length, 0)
        return (
          <Modal
            open
            onClose={() => setConfirmingSelectAll(null)}
            title="Include replicated copies?"
            size="sm"
            footer={<>
              <Button variant="ghost" onClick={() => confirmSelectAll(false)}>
                No, just these tasks
              </Button>
              <Button onClick={() => confirmSelectAll(true)}>Yes, include copies</Button>
            </>}
          >
            <p className="text-sm" style={{ marginTop: 0 }}>
              Selecting all <strong>{n}</strong> unassigned task{n === 1 ? '' : 's'} in this list.{' '}
              {fam.length === 1
                ? <><strong className="mono">{fam[0].task_key}</strong> has {copies} unassigned replicated cop{copies === 1 ? 'y' : 'ies'}.</>
                : <><strong>{fam.length}</strong> tasks have unassigned replicated copies ({copies} in total).</>}
            </p>
            <p className="text-sm subtle" style={{ marginBottom: 0 }}>
              Do you also want to select those copies? Copies that are already assigned are left out.
            </p>
          </Modal>
        )
      })()}

      {confirmingReplicasFor && (
        <Modal
          open
          onClose={() => setConfirmingReplicasFor(null)}
          title="Include replicated copies?"
          size="sm"
          footer={<>
            <Button
              variant="ghost"
              onClick={() => {
                setSelected((prev) => new Set(prev).add(confirmingReplicasFor.task_id))
                setConfirmingReplicasFor(null)
              }}
            >
              No, just this task
            </Button>
            <Button
              onClick={() => {
                const t = confirmingReplicasFor
                setConfirmingReplicasFor(null)
                setReplicationsPreselect(true)
                setViewingReplicationsFor(t)
              }}
            >
              Yes, review copies
            </Button>
          </>}
        >
          <p className="text-sm" style={{ marginTop: 0 }}>
            <strong className="mono">{confirmingReplicasFor.task_key}</strong> has{' '}
            {confirmingReplicasFor.child_count} replicated cop{confirmingReplicasFor.child_count === 1 ? 'y' : 'ies'}.
            Do you want to select the replicated copies too?
          </p>
        </Modal>
      )}

      {viewingReplicationsFor && (
        <ReplicationsModal
          key={replicationsKey}
          task={viewingReplicationsFor}
          categories={categories}
          canAssign={canAssign}
          canDelete={canDeleteOwn || canDeleteOthers}
          preselectUnassigned={replicationsPreselect}
          // So the popup can (a) restore whatever's already selected for
          // this family when it opens - e.g. reopening via the "N copies"
          // badge after having picked some copies earlier shouldn't start
          // blank - and (b) sync deselections back out too, not just
          // additions. See onClose below and ReplicationsModal's own
          // effect that seeds selectedIds/includeParent from this.
          mainSelected={selected}
          toast={toast}
          // Only the "Yes, review copies" entry (preselectUnassigned=true)
          // commits its selection back on close - that path came from the
          // admin explicitly saying "select this family". Opened straight
          // from the "N copies" badge instead, this is just browsing: any
          // picks made in there are scoped to that popup session and
          // discarded on close, not merged into the main table's selection.
          onClose={({ familyIds, selectedIds } = {}) => {
            setViewingReplicationsFor(null)
            if (replicationsPreselect && familyIds?.length) {
              // True two-way sync: clear every id in this family first,
              // then re-add only what's currently checked - so a
              // deselection inside the popup takes effect too, not just
              // new picks.
              const parentId = viewingReplicationsFor.task_id
              copiesPicked.current.set(parentId, familyIds.filter((id) => id !== parentId))
              setSelected((prev) => {
                const next = new Set(prev)
                familyIds.forEach((id) => next.delete(id))
                selectedIds.forEach((id) => next.add(id))
                return next
              })
            }
          }}
          onOpenChild={(id) => openChildDetailFromReplications(viewingReplicationsFor, id)}
          onAssignChildren={(ids) => { setViewingReplicationsFor(null); setAssigningTaskIds(ids) }}
          onDeleteChildren={(ids) => { setViewingReplicationsFor(null); setBulkDeleteIds(ids) }}
        />
      )}

      {viewingAssignmentFor && (
        <AssignmentDetailsModal
          task={viewingAssignmentFor}
          onClose={() => setViewingAssignmentFor(null)}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// "Assigned to" column's info icon - everything about who has this task and
// where it stands: recorder, assigned/start/submitted dates, then QA
// reviewer + feedback at the bottom. Read-only, no fetch - every field is
// already on the task row (see TaskResponse.latest_recording).
// ---------------------------------------------------------------------------
const AssignmentDetailsModal = ({ task, onClose }) => {
  const rec = task.latest_recording
  return (
    <Modal open onClose={onClose} title={`Assignment — ${task.task_key}`} size="md"
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <div className="col" style={{ gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="text-sm muted">Overall status</span>
          <StatusBadge status={task.effective_status} />
        </div>

        <div className="detail-section">
          <div className="detail-section-header">
            <span className="icon-badge"><IconUsers width={15} height={15} /></span>
            <h4>Recorder</h4>
          </div>
          <div className="col" style={{ gap: 14 }}>
            <div className="grid cols-2" style={{ gap: 12 }}>
              <div>
                <div className="field-label">Name</div>
                <div className="text-sm">{task.assigned_recorder_name
                  ? <UserLink userId={task.assigned_recorder_id}>{task.assigned_recorder_name}</UserLink>
                  : <span className="subtle">Unassigned</span>}</div>
              </div>
              <div>
                <div className="field-label">Actual Recorded Time</div>
                <div className="text-sm">{task.actual_time_minutes != null ? `${task.actual_time_minutes} min` : <span className="subtle">—</span>}</div>
              </div>
              <div>
                <div className="field-label">Assigned Date</div>
                <div className="text-sm">{task.assigned_date ? formatDate(task.assigned_date) : <span className="subtle">—</span>}</div>
              </div>
              <div>
                <div className="field-label">Start Date</div>
                <div className="text-sm">{rec?.started_at ? formatDateTime(rec.started_at) : <span className="subtle">—</span>}</div>
              </div>
            </div>
            <RecorderCommentBlock recording={rec} />
          </div>
        </div>

        <div className="detail-section">
          <div className="detail-section-header">
            <span className="icon-badge"><IconQaCheck width={15} height={15} /></span>
            <h4>QA</h4>
          </div>
          <div className="col" style={{ gap: 14 }}>
            <div className="grid cols-2" style={{ gap: 12 }}>
              <div>
                <div className="field-label">Reviewer</div>
                <div className="text-sm">{rec?.assigned_qa_name
                  ? <UserLink userId={rec.assigned_qa_id}>{rec.assigned_qa_name}</UserLink>
                  : <span className="subtle">Not sent for review yet</span>}</div>
              </div>
              <div>
                <div className="field-label">End Date</div>
                <div className="text-sm">
                  {rec?.latest_feedback?.created_at ? formatDateTime(rec.latest_feedback.created_at) : <span className="subtle">—</span>}
                </div>
              </div>
            </div>
            <QaFeedbackBlock recording={rec} />
            {/* earlier attempts QA sent back for rework (folded by default) */}
            <AttemptHistory attempts={rec?.attempts} />
          </div>
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// What makes a replicated copy different at a glance: its room + operator
// profile / conditions.
// ---------------------------------------------------------------------------
/** Setup / Location cells - shared by the main list and the copies popup. */
/** Table-header "select all" checkbox with a mixed (some selected) state. */
const HeaderCheckbox = ({ checked, indeterminate, disabled, onChange, label }) => {
  const ref = React.useRef(null)
  React.useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate }, [indeterminate])
  return (
    <input ref={ref} type="checkbox" className="table-checkbox" checked={checked} disabled={disabled}
      onChange={onChange} title={label} aria-label={label} />
  )
}

/** Category names can be long ("Industrial And Warehouse") - cap the width
 *  so one long name doesn't widen the column for every row. */
const CategoryCell = ({ name }) => (
  <span className="truncate" style={{ display: 'inline-block', maxWidth: 100, verticalAlign: 'middle' }}>{name}</span>
)

const SetupCell = ({ tx, task }) => {
  const agent = tx?.item(task.agent_type_id)
  if (!agent) return <span className="subtle text-sm">—</span>
  const names = task.collection_type_ids.map((c) => tx.item(c)?.name)
  return (
    <div style={{ minWidth: 0 }}>
      <div className="text-sm" style={{ fontWeight: 500 }}>{agent.name}</div>
      <div className="ts-cell-sub setup">{names.join(' + ')}</div>
    </div>
  )
}

const LocationCell = ({ tx, task }) => {
  if (!tx || !task.domain_id) return <span className="subtle text-sm">—</span>
  const profile = Object.entries(task.parameters || {})
    .filter(([k]) => tx.kind(k)?.group === 'diversity').map(([, id]) => tx.item(id)?.name).join(' · ')
  return (
    <div style={{ minWidth: 0 }}>
      <div className="text-sm">{tx.item(task.domain_id)?.name} <span className="subtle">›</span> {tx.item(task.room_id)?.name}</div>
      {profile && <div className="ts-cell-sub location">{profile}</div>}
    </div>
  )
}

const CopyVariation = ({ tx, task }) => {
  if (!tx) return null
  const parts = [tx.item(task.room_id)?.name, ...Object.values(task.parameters || {}).map((id) => tx.item(id)?.name)]
    .filter(Boolean)
  return parts.length ? <span>{parts.join(' · ')}</span> : <span className="subtle">—</span>
}

// ---------------------------------------------------------------------------
// Assign (single task or bulk-selected tasks + auto-included copies).
// Shift is not shown - it's taken from the recorder's own profile.
// ---------------------------------------------------------------------------
// Today in the user's own timezone, as YYYY-MM-DD (toISOString is UTC and
// can be a day off).
const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// How tasks are handed out. The first three spread them over every active
// recorder (and admin / QA when "Also assign to admins and QA" is ticked);
// "By person" uses the people the admin picks (never more people than tasks). Every way is previewed task by task before anything is saved
// - the server works out who gets what (crud.plan_distribution).
const ASSIGN_METHODS = [
  { value: 'balanced', label: 'Balanced (recommended)', hint: 'Each task goes to the person with the fewest open tasks; ties take turns.' },
  { value: 'random', label: 'Random', hint: 'Each task goes to a randomly chosen person.' },
  { value: 'round_robin', label: 'Round robin', hint: 'Tasks go to each person in turn.' },
  { value: 'by_person', label: 'By person', hint: 'Pick who gets the tasks - one person, or several to share them.' },
]

const AssignModal = ({ taskIds, onClose, onDone, toast, selfOnly, me }) => {
  // selfOnly (recorders): no choices - the task goes to them
  const admins = useApi(() => userApi.list({ role: 'admin', limit: 200, is_active: true }), [], { enabled: !selfOnly })
  const recorders = useApi(() => userApi.list({ role: 'recorder', limit: 200, is_active: true }), [], { enabled: !selfOnly })
  const qaUsers = useApi(() => userApi.list({ role: 'qa', limit: 200, is_active: true }), [], { enabled: !selfOnly })
  const [date, setDate] = useState(localToday)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [method, setMethod] = useState('balanced')
  const [people, setPeople] = useState(() => new Set()) // By person
  // tasks go to recorders; these let admins and/or QA get them too
  const [includeAdmins, setIncludeAdmins] = useState(false)
  const [includeQa, setIncludeQa] = useState(false)
  const [plan, setPlan] = useState(null) // the server's preview
  const [showWorkload, setShowWorkload] = useState(false)
  // stable, so the stacked popup isn't re-registered on every render
  const openWorkload = useCallback(() => setShowWorkload(true), [])
  const closeWorkload = useCallback(() => setShowWorkload(false), [])
  const togglePerson = useCallback((id) => setPeople((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else if (next.size < taskIds.length) next.add(id)
    return next
  }), [taskIds.length])

  // One combined list, in a fixed order - recorders first (they do most of
  // the recording), then admins, then QA users.
  const byName = (list) => [...(list ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const allUsers = [...byName(recorders.data), ...byName(admins.data), ...byName(qaUsers.data)]
  const nameOf = (id) => allUsers.find((u) => u.user_id === id)?.name || `User #${id}`
  // who can be picked By person: recorders, plus admins / QA when ticked
  const pickable = [
    ...byName(recorders.data),
    ...(includeAdmins ? byName(admins.data) : []),
    ...(includeQa ? byName(qaUsers.data) : []),
  ]
  const toggleRole = (setOn, list) => (on) => {
    setOn(on)
    // unticking drops the people of that role already picked
    if (!on) {
      const drop = new Set((list ?? []).map((u) => u.user_id))
      setPeople((prev) => new Set([...prev].filter((id) => !drop.has(id))))
    }
  }
  const isBulk = taskIds.length > 1
  const byPerson = method === 'by_person'
  const methodInfo = ASSIGN_METHODS.find((m) => m.value === method)

  const doAssign = async () => {
    setBusy(true)
    try {
      if (selfOnly) {
        const id = Number(me.user_id)
        if (isBulk) {
          onDone(await assignmentApi.bulkCreate({ task_ids: taskIds, recorder_id: id, assigned_date: date }))
        } else {
          const created = await assignmentApi.create({ task_id: taskIds[0], recorder_id: id, assigned_date: date })
          onDone({ created: [created], skipped: [] })
        }
        return
      }
      // the previewed plan, assigned one person at a time
      const groups = new Map()
      plan.plan.forEach(({ task_id, recorder_id }) => {
        groups.set(recorder_id, [...(groups.get(recorder_id) || []), task_id])
      })
      const created = []
      const skipped = [...plan.skipped]
      for (const [recorderId, ids] of groups) {
        const result = await assignmentApi.bulkCreate({ task_ids: ids, recorder_id: recorderId, assigned_date: date })
        created.push(...result.created)
        skipped.push(...result.skipped)
      }
      onDone({ created, skipped })
    } catch (err) {
      apiErrorToast(toast, err, 'Could not assign')
    } finally { setBusy(false) }
  }

  const submit = async (e) => {
    e.preventDefault()
    const errs = {}
    if (!selfOnly && byPerson && !people.size) errs.people = 'Pick at least one person.'
    // typed dates skip the picker's min, so check here too
    if (!date) errs.date = 'Pick a date.'
    else if (date < localToday()) errs.date = "Can't assign to a past date. Pick today or later."
    setErrors(errs)
    if (Object.keys(errs).length) return
    if (!selfOnly) {
      setBusy(true)
      try {
        setPlan(await assignmentApi.plan(byPerson
          // the picked people share the tasks, least busy first
          ? { task_ids: taskIds, method: 'balanced', recorder_ids: [...people] }
          : { task_ids: taskIds, method, include_admins: includeAdmins, include_qa: includeQa }))
      } catch (err) {
        apiErrorToast(toast, err, 'Could not prepare the preview')
        return
      } finally { setBusy(false) }
    }
    setConfirming(true)
  }

  if (confirming && selfOnly) {
    return (
      <Modal open onClose={onClose} title="Confirm assignment" size="sm"
        footer={<>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>Back</Button>
          <Button onClick={doAssign} loading={busy}>Yes, assign</Button>
        </>}
      >
        <p className="text-sm">Assign {plural(taskIds.length, 'task')} to <strong>yourself</strong>?</p>
      </Modal>
    )
  }

  if (confirming && plan) {
    const counts = new Map()
    plan.plan.forEach(({ recorder_id }) => counts.set(recorder_id, (counts.get(recorder_id) || 0) + 1))
    return (
      <Modal open onClose={onClose} title={`Preview: ${plural(plan.plan.length, 'task')}`}
        footer={<>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>Back</Button>
          <Button onClick={doAssign} loading={busy} disabled={!plan.plan.length}>Yes, assign</Button>
        </>}
      >
        <div className="col" style={{ gap: 'var(--space-3)' }}>
          <p className="text-sm subtle">
            {methodInfo?.label} · {[...counts].map(([id, n]) => `${nameOf(id)} ${n}`).join(' · ')}
          </p>
          <div className="split-preview-wrap">
            <table className="split-preview">
              <thead><tr><th>Task</th><th>Assigned to</th></tr></thead>
              <tbody>
                {plan.plan.map((p) => (
                  <tr key={p.task_id}>
                    <td>
                      <span className="mono">{p.task_key || `#${p.task_id}`}</span>{' '}
                      <span className="subtle">{p.title}</span>
                    </td>
                    <td>{nameOf(p.recorder_id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.skipped.length > 0 && (
            <p className="text-sm subtle">
              {plural(plan.skipped.length, 'task')} already {plan.skipped.length === 1 ? 'has' : 'have'} an active assignment and will be skipped.
            </p>
          )}
        </div>
      </Modal>
    )
  }

  const max = taskIds.length
  return (
    <>
    {/* Workload opens as its own popup ON TOP of this one (Modal stacks):
        closing it - Done, ×, Esc or a click outside - returns here with
        everything entered kept. By person picks made there show up below. */}
    <Modal open={showWorkload} onClose={closeWorkload} title="Workload" size="md"
      footer={<>
        {byPerson && <span className="wl-picked">{people.size} of {max} picked</span>}
        <Button onClick={closeWorkload}>Done</Button>
      </>}
    >
      <WorkloadPanel includeAdmins={includeAdmins} includeQa={includeQa}
        note={includeAdmins && includeQa ? null
          : `Recorders${includeAdmins ? ' and admins' : includeQa ? ' and QA' : ''} only - tick ${!includeAdmins && !includeQa ? 'Admins or QA' : includeAdmins ? 'QA' : 'Admins'} in the Assign popup to include them.`}
        picked={byPerson ? people : undefined} full={people.size >= max}
        onToggle={byPerson ? togglePerson : undefined} />
    </Modal>
    <Modal open onClose={onClose} title={isBulk ? `Assign ${taskIds.length} tasks` : 'Assign task'} size="sm"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} loading={busy}>Continue</Button>
      </>}
    >
      <form onSubmit={submit} className="col">
        {selfOnly ? (
          <div className="field">
            <div className="field-label">Assign to</div>
            <div className="assign-self">{me?.name || 'You'} <span className="subtle">(you)</span></div>
            <div className="field-hint">You can assign tasks you created to yourself.</div>
          </div>
        ) : (
          <>
            <div className="field">
              <div className="assign-label-row">
                <label className="field-label" htmlFor="assign-method">How to assign</label>
                <button type="button" className="link-btn" aria-haspopup="dialog"
                  title="See how many open tasks each person has" onClick={openWorkload}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h9M4 12h15M4 18h6" /></svg>
                  View workload
                </button>
              </div>
              <Select id="assign-method" value={method} placeholder=""
                onChange={(e) => { setMethod(e.target.value); setErrors({}) }}
                options={ASSIGN_METHODS.map(({ value, label }) => ({ value, label }))}
                hint={methodInfo?.hint} />
            </div>
            {byPerson && (
              <div className="field">
                <MultiSelect label={max === 1 ? 'Person' : 'People'}
                  items={pickable.map((u) => ({ item_id: u.user_id, name: u.name }))}
                  selected={people} onChange={setPeople} max={max} placeholder="Search people…"
                  noneText={max === 1 ? 'Pick one person.' : `Pick up to ${max} people.`}
                  hint={people.size >= max
                    ? (max === 1 ? 'One task - one person.' : `${max} tasks - up to ${max} people.`)
                    : undefined} />
                {errors.people && <div className="field-error">{errors.people}</div>}
              </div>
            )}
          </>
        )}
        <Input label="Assigned date" type="date" value={date} onChange={(e) => setDate(e.target.value)} min={localToday()}
          error={errors.date} />
        {!selfOnly && (
          // last in the form: recorders always; admins and QA each opt in
          <div className="assign-roles" role="group" aria-label="Who can get tasks">
            <span className="assign-roles-label">Assign to</span>
            <label className="assign-role" title="Recorders always get tasks">
              <input type="checkbox" className="table-checkbox" checked disabled />
              Recorders
            </label>
            <label className="assign-role">
              <input type="checkbox" className="table-checkbox" checked={includeAdmins}
                onChange={(e) => toggleRole(setIncludeAdmins, admins.data)(e.target.checked)} />
              Admins
            </label>
            <label className="assign-role">
              <input type="checkbox" className="table-checkbox" checked={includeQa}
                onChange={(e) => toggleRole(setIncludeQa, qaUsers.data)(e.target.checked)} />
              QA
            </label>
          </div>
        )}
      </form>
    </Modal>
    </>
  )
}

// ---------------------------------------------------------------------------
// Bulk delete - selected rows from the main table (checkbox multi-select).
// All-or-nothing on the server: either every id in the batch is deletable
// and all get deleted, or nothing does and the response explains exactly
// which ones blocked it and why (not owned, completed, or a family missing
// some of its copies - see BulkDeleteModal's usage of taskApi.bulkDelete).
// ---------------------------------------------------------------------------
const BulkDeleteModal = ({ taskIds, onClose, onDeleted }) => {
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(null) // [{task_id, task_key, reason, message}] | null

  const submit = async () => {
    setBusy(true)
    try {
      const result = await taskApi.bulkDelete(taskIds)
      if (result.blocked?.length) {
        setBlocked(result.blocked)
      } else {
        onDeleted(result.deleted_task_ids)
      }
    } catch (err) {
      setBlocked([{ task_key: '', message: parseApiError(err).message }])
    } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={`Delete ${taskIds.length} task${taskIds.length === 1 ? '' : 's'}`} size="sm"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>{blocked ? 'Close' : 'Cancel'}</Button>
        {!blocked && <Button variant="danger" onClick={submit} loading={busy}>Delete</Button>}
      </>}
    >
      {blocked ? (
        <div className="col" style={{ gap: 8 }}>
          <p className="text-sm" style={{ marginTop: 0 }}>
            Nothing was deleted - {blocked.length === 1 ? 'this is blocking it' : 'these are blocking it'}:
          </p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {blocked.map((b, i) => <li key={i} className="text-sm">{b.message}</li>)}
          </ul>
        </div>
      ) : (
        <p className="text-sm" style={{ marginTop: 0 }}>
          Delete {taskIds.length} task{taskIds.length === 1 ? '' : 's'}? This can't be undone.
        </p>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Replications — the popup opened from the "N copies" badge next to a
// task's key in the main table. Same columns as the main list (the
// children endpoint only returns a lightweight summary, so each copy's
// full record is fetched to render every column identically to a parent
// row); clicking a row opens that copy's full detail.
// ---------------------------------------------------------------------------
const ReplicationsModal = ({
  task, categories, canAssign, canDelete, preselectUnassigned, mainSelected, toast,
  onClose, onOpenChild, onAssignChildren, onDeleteChildren,
}) => {
  const { data: summaries } = useApi(() => taskApi.children(task.task_id), [task.task_id])
  const { tx } = useTaxonomy()
  const [rows, setRows] = useState(null)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [includeParent, setIncludeParent] = useState(false)

  React.useEffect(() => {
    let cancelled = false
    setRows(null)
    setSelectedIds(new Set())
    setIncludeParent(false)
    if (summaries) {
      Promise.all(summaries.map((c) => taskApi.get(c.task_id))).then((full) => {
        if (cancelled) return
        setRows(full)
        if (preselectUnassigned) {
          setSelectedIds(new Set(full.filter((c) => !c.is_assigned).map((c) => c.task_id)))
          setIncludeParent(!task.is_assigned)
        } else {
          // Reopening (e.g. via the "N copies" badge) after some of this
          // family was already picked shouldn't start from scratch -
          // restore whatever's currently checked in the main table.
          setSelectedIds(new Set(full.filter((c) => mainSelected?.has(c.task_id)).map((c) => c.task_id)))
          setIncludeParent(!!mainSelected?.has(task.task_id))
        }
      })
    }
    return () => { cancelled = true }
  }, [summaries]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSelected = (taskId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.has(taskId) ? next.delete(taskId) : next.add(taskId)
      return next
    })
  }

  // All / Unassigned / Assigned - narrows the table; "select all" and the
  // Total count follow the filter, picks made under another filter stay.
  const [assignFilter, setAssignFilter] = useState('all')
  const visibleRows = (rows ?? []).filter((c) =>
    assignFilter === 'all' ? true : assignFilter === 'assigned' ? c.is_assigned : !c.is_assigned)
  const assignableIds = visibleRows.filter((c) => !c.is_assigned).map((c) => c.task_id)
  // "Select all" = every unassigned task shown: the copies in the table plus
  // the main task when it's unassigned (and not filtered out by "Assigned").
  const parentPickable = !task.is_assigned && assignFilter !== 'assigned'
  const pickableCount = assignableIds.length + (parentPickable ? 1 : 0)
  const pickedCount = assignableIds.filter((id) => selectedIds.has(id)).length + (parentPickable && includeParent ? 1 : 0)
  const allSelected = pickableCount > 0 && pickedCount === pickableCount
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      assignableIds.forEach((id) => (allSelected ? next.delete(id) : next.add(id)))
      return next
    })
    if (parentPickable) setIncludeParent(!allSelected)
  }

  const totalSelectedCount = selectedIds.size + (includeParent ? 1 : 0)
  const selectedTaskIds = () => {
    const ids = Array.from(selectedIds)
    if (includeParent) ids.push(task.task_id)
    return ids
  }
  const handleAssignSelected = () => {
    if (totalSelectedCount === 0) {
      toast.error('No replication task is selected')
      return
    }
    onAssignChildren(selectedTaskIds())
  }
  const handleDeleteSelected = () => {
    if (totalSelectedCount === 0) {
      toast.error('No replication task is selected')
      return
    }
    onDeleteChildren(selectedTaskIds())
  }
  // Closing (X / backdrop / Esc) without acting must sync BOTH ways - hand
  // back every id in this family (so the caller can clear stale picks for
  // it) plus whichever ones are currently checked (so it can re-add just
  // those). A plain "add what's checked" isn't enough: it would never let
  // a deselection inside this popup take effect back on the main table.
  const closeAndKeepSelection = () => {
    const familyIds = [task.task_id, ...(rows ?? []).map((r) => r.task_id)]
    onClose({ familyIds, selectedIds: selectedTaskIds() })
  }

  const categoryName = (id) => titleCase(categories.find((c) => c.task_category_id === id)?.name) || `#${id}`

  const columns = [
    ...((canAssign || canDelete) ? [{
      key: 'sel',
      header: (
        <HeaderCheckbox
          checked={allSelected}
          indeterminate={pickedCount > 0 && !allSelected}
          disabled={pickableCount === 0}
          onChange={toggleSelectAll}
          label={allSelected ? 'Deselect all' : 'Select all unassigned tasks'}
        />
      ),
      width: 36,
      render: (c) => (
        <label
          className="table-cell-select"
          onClick={(e) => e.stopPropagation()}
          title={c.is_assigned ? 'Already assigned' : undefined}
        >
          <input
            type="checkbox"
            className="table-checkbox"
            checked={selectedIds.has(c.task_id)}
            disabled={c.is_assigned}
            onChange={() => toggleSelected(c.task_id)}
            aria-label={`Select ${c.task_key}`}
          />
        </label>
      ),
    }] : []),
    {
      key: 'key', header: 'Key',
      render: (c) => (
        <div className="col" style={{ gap: 2 }}>
          <span className="mono">{c.task_key}</span>
          <span className={`ts-source${c.generation_source === 'ai' ? ' ai' : ''}`}>{SOURCE_LABEL[c.generation_source] || 'Manual'}</span>
        </div>
      ),
    },
    {
      key: 'title', header: 'Title', grow: true,
      render: (c) => (
        <div className="col" style={{ gap: 2 }}>
          <span className="truncate" style={{ fontWeight: 600 }}>{c.title}</span>
          <span className="subtle text-xs truncate">{c.description}</span>
        </div>
      ),
    },
    { key: 'category', header: 'Category', render: (c) => <CategoryCell name={categoryName(c.category_id)} /> },
    { key: 'setup', header: 'Setup', render: (c) => <SetupCell tx={tx} task={c} /> },
    { key: 'location', header: 'Location', render: (c) => <LocationCell tx={tx} task={c} /> },
    { key: 'priority', header: 'Priority', render: (c) => <Badge variant={priorityVariant(c.priority)}>{c.priority}</Badge> },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.effective_status} /> },
    {
      // Same reasoning as the main table - Status already shows assigned/
      // unassigned, and assigning happens via the checkbox selection above
      // ("Assign selected") or from the copy's own detail view, not a
      // per-row button here.
      key: 'assignedTo', header: 'Assigned to', width: 110, align: 'center', defaultHidden: true,
      render: (c) => c.is_assigned ? (
        <UserLink userId={c.assigned_recorder_id} className="text-xs">
          {ldapFromEmail(c.assigned_recorder_email, c.assigned_recorder_name)}
        </UserLink>
      ) : (
        <span className="subtle text-xs">—</span>
      ),
    },
  ]

  return (
    <Modal open onClose={closeAndKeepSelection} title={`Replication of ${task.task_key}`} size="2xl" fullscreenOnMobile>
      {(canAssign || canDelete) && (
        task.is_assigned ? (
          <div className="alert info text-sm" style={{ marginBottom: 12 }}>
            Main task <strong className="mono">{task.task_key}</strong> is already assigned to{' '}
            {ldapFromEmail(task.assigned_recorder_email, task.assigned_recorder_name)} — it can't be
            included here.
          </div>
        ) : (
          // Only the checkbox itself toggles - the text beside it is not a
          // click target (a full-width <label> made the whole row one).
          <div className="row-tight" style={{ marginBottom: 12 }}>
            <input
              type="checkbox"
              className="table-checkbox"
              checked={includeParent}
              onChange={(e) => setIncludeParent(e.target.checked)}
              aria-label={`Include main task ${task.task_key}`}
            />
            <span className="text-sm">
              Include main task <strong className="mono">{task.task_key}</strong> — {task.title}
            </span>
          </div>
        )
      )}

      <Table
        tableId="task-copies"
        toolbar={rows != null && (
          <div className="table-stats">
            <div className="ts-segment" role="radiogroup" aria-label="Filter copies">
              {[['all', 'All'], ['unassigned', 'Unassigned'], ['assigned', 'Assigned']].map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={assignFilter === v}
                  className={assignFilter === v ? 'on' : ''} onClick={() => setAssignFilter(v)}>{label}</button>
              ))}
            </div>
            <span>Total: <strong>{visibleRows.length}</strong></span>
            {totalSelectedCount > 0 && <span>Selected: <strong>{totalSelectedCount}</strong></span>}
          </div>
        )}
        actions={totalSelectedCount > 0 && (
          <SelectionActions
            count={totalSelectedCount}
            canAssign={canAssign}
            canDelete={canDelete}
            onAssign={handleAssignSelected}
            onDelete={handleDeleteSelected}
          />
        )}
        columns={columns}
        rows={visibleRows}
        rowKey="task_id"
        loading={rows == null}
        onRowClick={(c) => onOpenChild(c.task_id)}
        emptyTitle={assignFilter === 'all' ? 'No replicated copies' : `No ${assignFilter} copies`}
      />
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Task detail — full info + audit trail + "show all copies" (only when
// there are any) with a back button that returns to whatever was shown
// before, so drilling into a copy and back to the parent feels natural.
// ---------------------------------------------------------------------------
const TaskDetailModal = ({
  task, hasBack, categories, canEdit, canDelete, canReplicate, canAssign,
  onClose, onBack, onEdit, onDeleted, onAssign, onNavigateChild, onNavigateChildById, onReplicated, toast,
}) => {
  const isCompleted = task.effective_status === 'completed'
  const hasCopies = task.child_count > 0
  const children = useApi(() => task.child_count > 0 ? taskApi.children(task.task_id) : Promise.resolve([]), [task.task_id, task.child_count])
  const [showChildren, setShowChildren] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false) // a delete came back blocked
  const confirm = useConfirm()
  const askDelete = async () => {
    const copies = `${task.child_count} replicated cop${task.child_count === 1 ? 'y' : 'ies'}`
    const ok = await confirm({
      title: `Delete ${task.task_key}?`,
      message: hasCopies
        ? `Are you sure? This task has ${copies}${isCompleted ? ' and is completed' : ''} - ${task.child_count === 1 ? 'it' : 'they'} will be deleted too. This can't be undone.`
        : isCompleted
          ? "Are you sure? This task is completed - deleting it can't be undone."
          : "Are you sure you want to delete this task? This can't be undone.",
      confirmLabel: hasCopies ? 'Yes, delete all' : 'Delete',
    })
    if (ok) { setConfirmingDelete(true); doDelete() }
  }
  // Set only when a cascade delete (this task + its copies) came back
  // blocked - e.g. one of the copies was created by someone else and this
  // user only holds tasks.delete_own. Shown in place of the confirm text
  // instead of a toast, since it can list more than one blocking reason.
  const [deleteBlocked, setDeleteBlocked] = useState(null) // [{message}] | null
  const [replicating, setReplicating] = useState(false)
  const [busy, setBusy] = useState(false)

  const categoryName = (id) => titleCase(categories.find((c) => c.task_category_id === id)?.name) || `#${id}`
  const { tx } = useTaxonomy()
  const downloadManifest = async () => {
    try {
      const manifest = await taskApi.manifest(task.task_id)
      const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `${task.task_key}.manifest.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      apiErrorToast(toast, err, 'Could not download manifest')
    }
  }

  const doDelete = async () => {
    setBusy(true)
    setDeleteBlocked(null)
    try {
      if (hasCopies) {
        // Deleting a task with replicated copies always means deleting
        // the whole family together in one request - the server rejects
        // deleting just the parent while copies still exist.
        const childIds = (children.data ?? []).map((c) => c.task_id)
        const result = await taskApi.bulkDelete([task.task_id, ...childIds])
        if (result.blocked?.length) {
          setDeleteBlocked(result.blocked)
          return
        }
        toast.success(`Deleted ${task.task_key} and ${childIds.length} replicated cop${childIds.length === 1 ? 'y' : 'ies'}.`)
      } else {
        await taskApi.remove(task.task_id)
        toast.success(`Task ${task.task_key} deleted.`)
      }
      onDeleted()
    } catch (err) {
      apiErrorToast(toast, err, 'Could not delete task')
    } finally { setBusy(false) }
  }

  return (
    <>
      <Modal open onClose={onClose} title={task.task_key} size="lg"
        footer={<div className="row" style={{ width: '100%', justifyContent: 'space-between' }}>
          <div className="row-tight">
            {hasBack && <Button size="sm" variant="ghost" onClick={onBack}>← Back</Button>}
            {canDelete && (
              confirmingDelete && deleteBlocked ? (
                  <>
                    <span className="text-sm muted" style={{ maxWidth: 420 }}>
                      Nothing was deleted — {deleteBlocked.map((b) => b.message).join(' ')}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => { setConfirmingDelete(false); setDeleteBlocked(null) }}>
                      Close
                    </Button>
                  </>
              ) : (
                <Button size="sm" variant="ghost" onClick={askDelete}
                  loading={busy} disabled={hasCopies && children.loading}>Delete</Button>
              )
            )}
          </div>
          <div className="row-tight">
            {canReplicate && <Button size="sm" variant="secondary" onClick={() => setReplicating(true)}>Replicate</Button>}
            {canAssign && !task.is_assigned && <Button size="sm" variant="secondary" onClick={() => onAssign(task)}>Assign</Button>}
            {canEdit && <Button size="sm" onClick={() => onEdit(task)}>Edit</Button>}
          </div>
        </div>}
      >
        <TaskOverview
          task={task}
          tx={tx}
          categoryName={categoryName(task.category_id)}
          setupAction={(
            <Button size="sm" variant="ghost" leftIcon={<IconDownload width={15} height={15} />} onClick={downloadManifest}>
              Manifest
            </Button>
          )}
        >
          {task.child_count > 0 && (
            <div className="td-copies">
              {!showChildren ? (
                <Button size="sm" variant="secondary" onClick={() => setShowChildren(true)}>
                  Show all {task.child_count} replicated cop{task.child_count === 1 ? 'y' : 'ies'}
                </Button>
              ) : (
                <>
                  <div className="field-label" style={{ marginBottom: 8 }}>Replicated copies</div>
                  {children.loading ? <Spinner size="sm" /> : (
                    <div className="children-scroll">
                      {(children.data ?? []).map((c) => (
                        <div key={c.task_id} className="children-scroll-row" style={{ cursor: 'pointer' }}
                          onClick={() => onNavigateChildById(c.task_id)}>
                          <span className="mono text-xs">{c.task_key}</span>
                          <span className="text-xs subtle"><CopyVariation tx={tx} task={c} /></span>
                          <StatusBadge status={c.effective_status} />
                          {/* the status already says Unassigned - only name who has it */}
                          {c.is_assigned && <Badge variant="info" className="text-xs">{c.assigned_recorder_name}</Badge>}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </TaskOverview>
      </Modal>

      {replicating && (
        <ReplicateModal
          task={task}
          categories={categories}
          onClose={() => setReplicating(false)}
          onDone={(created) => {
            toast.success(`${created.task_key} created.`)
            setReplicating(false)
            onReplicated?.()
            onNavigateChild(created)
          }}
          toast={toast}
        />
      )}
    </>
  )
}

export default TasksPage
