from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, or_, func, text, exists, case
from sqlalchemy.orm import joinedload, selectinload
from sqlalchemy.exc import IntegrityError
from datetime import date, datetime, time, timedelta
from typing import Optional
from uuid import UUID

from app.core.taxonomy import PARAMETER_KINDS
from app.models.task import Task, TaskAttribute
from app.models.task_category import TaskCategory
from app.models.recorder_assignment import RecorderAssignment
from app.services.task_rules import ResolvedSpec


# Reverse of _EFFECTIVE_STATUS_MAP below - which raw assignment statuses
# correspond to each user-facing "Status" value, for filtering the Tasks
# list by the SAME status shown in the UI (not the raw, internal
# Task.status column, which is a different draft/approved/rejected/archived
# lifecycle field).
_EFFECTIVE_STATUS_TO_ASSIGNMENT_STATUSES = {
    "assigned":       ["assigned"],
    "in_progress":    ["in_progress"],
    "pending_review": ["submitted", "qa_review_pending"],
    "completed":      ["completed"],
    "rejected":       ["rejected"],
}


class TaskError(Exception):
    """Raised for task business-rule violations the API layer turns into a
    clean 4xx (rather than letting a DB constraint bubble up as a 500)."""


# Maps a task's own active recorder_assignment.status to the single,
# always-current "Status" shown in the UI. No active assignment -> draft.
_EFFECTIVE_STATUS_MAP = {
    "assigned": "assigned",
    "in_progress": "in_progress",
    "submitted": "pending_review",
    "qa_review_pending": "pending_review",
    "completed": "completed",
    "rejected": "rejected",
}

# Sort options for the task list: public name -> ORDER BY.
_SORTS = {
    # task ids rise in creation order (created_at is the saving transaction's
    # start, so tasks saved back to back can tie or swap) - order by id
    "newest": (Task.task_id.desc(),),
    "oldest": (Task.task_id.asc(),),
    "priority": (Task.priority.asc(), Task.created_at.desc()),
    "key": (Task.task_key.asc(),),
    "key_desc": (Task.task_key.desc(),),
    "time": (Task.estimated_time_minutes.asc(), Task.created_at.desc()),
}
# Category column: by the category's name (not its id), A-Z or Z-A.
_category_name = (
    select(func.lower(TaskCategory.name))
    .where(TaskCategory.task_category_id == Task.category_id)
    .scalar_subquery()
)
_SORTS["category"] = (_category_name.asc(), Task.task_id.desc())
_SORTS["category_desc"] = (_category_name.desc(), Task.task_id.desc())
_SORTS["title"] = (func.lower(Task.title).asc(), Task.task_id.desc())
_SORTS["title_desc"] = (func.lower(Task.title).desc(), Task.task_id.desc())
# Priority column: one level on top (priority_p1 = P1 first), the rest
# after it in order, newest first within each.
for _p in ("P0", "P1", "P2", "P3"):
    _SORTS[f"priority_{_p.lower()}"] = (case((Task.priority == _p, 0), else_=1), Task.priority.asc(), Task.task_id.desc())
SORT_OPTIONS = tuple(_SORTS)


async def _next_task_key(db: AsyncSession, prefix: str) -> str:
    """TSK-RES-001, TSK-RES-002, ... - one counter per domain prefix,
    bumped with a single atomic upsert (row-locked until this transaction
    commits), so concurrent creates can never get the same number and a
    rolled-back insert gives its number back. Grows past 3 digits
    naturally (TSK-RES-1000)."""
    n = (await db.execute(
        text(
            "INSERT INTO task_key_counters (prefix, last_value) VALUES (:p, 1) "
            "ON CONFLICT (prefix) DO UPDATE SET last_value = task_key_counters.last_value + 1 "
            "RETURNING last_value"
        ),
        {"p": prefix},
    )).scalar_one()
    return f"TSK-{prefix}-{n:03d}"


def _attach_spec_fields(t: Task) -> None:
    """Spread task_attributes rows into the list/dict fields TaskResponse
    exposes (collection_type_ids, object_ids, parameters, required skills)."""
    buckets: dict[str, list[int]] = {}
    for a in t.attributes:
        buckets.setdefault(a.kind, []).append(a.item_id)
    t.collection_type_ids = buckets.get("collection_type", [])
    t.object_ids = buckets.get("object", [])
    t.required_skill_ids = buckets.get("skill", [])
    t.parameters = {k: v[0] for k, v in buckets.items() if k in PARAMETER_KINDS and v}


def _set_attributes(task: Task, spec: ResolvedSpec) -> None:
    task.attributes = [TaskAttribute(kind=kind, item_id=item_id) for kind, item_id in spec.attributes()]


async def get_by_id(db: AsyncSession, task_id: int) -> Optional[Task]:
    res = await db.execute(
        select(Task)
        .options(joinedload(Task.creator), joinedload(Task.updater))
        .where(Task.task_id == task_id)
    )
    task = res.scalar_one_or_none()
    if task is not None:
        await _annotate([task], db)
    return task


async def get_raw(db: AsyncSession, task_id: int) -> Optional[Task]:
    """The ORM row with attributes but no computed fields - for rule
    checks that need the current spec, not the display annotations."""
    return (await db.execute(select(Task).where(Task.task_id == task_id))).scalar_one_or_none()


async def get_by_key(db: AsyncSession, task_key: str) -> Optional[Task]:
    res = await db.execute(select(Task).where(Task.task_key == task_key))
    return res.scalar_one_or_none()


def _filtered(
    *,
    status: Optional[str] = None,
    category_id: Optional[int] = None,
    priority: Optional[str] = None,
    agent_type_id: Optional[int | list[int]] = None,
    domain_id: Optional[int | list[int]] = None,
    room_id: Optional[int | list[int]] = None,
    operational_focus_id: Optional[int] = None,
    generation_source: Optional[str] = None,
    item_ids: Optional[list[int]] = None,
    search: Optional[str] = None,
    is_active: Optional[bool] = None,
    scope_user_id: Optional[int] = None,
    effective_status: Optional[str | list[str]] = None,
    created_from: Optional[date] = None,
    created_to: Optional[date] = None,
    created_by: Optional[int] = None,
):
    """WHERE clauses shared by the list query and its total count."""
    conds = [Task.replicated_from.is_(None)]
    if created_by is not None:
        conds.append(Task.created_by == created_by)

    if scope_user_id is not None:
        family_roots_subq = (
            select(func.coalesce(Task.replicated_from, Task.task_id))
            .join(RecorderAssignment, RecorderAssignment.task_id == Task.task_id)
            .where(RecorderAssignment.recorder_id == scope_user_id)
        )
        conds.append(or_(Task.created_by == scope_user_id, Task.task_id.in_(family_roots_subq)))

    for col, value in (
        (Task.status, status),
        (Task.category_id, category_id),
        (Task.priority, priority),
        (Task.agent_type_id, agent_type_id),
        (Task.domain_id, domain_id),
        (Task.room_id, room_id),
        (Task.operational_focus_id, operational_focus_id),
        (Task.generation_source, generation_source),
    ):
        # one value, or several (any of them) - the column-header filters
        values = _as_list(value)
        if len(values) == 1:
            conds.append(col == values[0])
        elif values:
            conds.append(col.in_(values))

    # Tasks that carry ALL of these taxonomy values (any kind - collection
    # type, object, gender, required skill, ...).
    for item_id in dict.fromkeys(item_ids or []):
        conds.append(exists().where(TaskAttribute.task_id == Task.task_id, TaskAttribute.item_id == item_id))

    # Defaults to active-only when the caller doesn't ask for a specific
    # value - a deleted (soft-deleted, is_active=False) task must never
    # show up in the main catalogue just because nobody filtered for it.
    conds.append(Task.is_active == (is_active if is_active is not None else True))
    if search:
        like = f"%{search.strip()}%"
        conds.append(or_(Task.title.ilike(like), Task.task_key.ilike(like), Task.description.ilike(like)))
    if created_from is not None:
        conds.append(Task.created_at >= datetime.combine(created_from, time.min))
    if created_to is not None:
        conds.append(Task.created_at < datetime.combine(created_to, time.min) + timedelta(days=1))
    # one status or several (any of them)
    wanted = _as_list(effective_status)
    if wanted:
        either = []
        if "draft" in wanted:
            active_subq = (
                select(RecorderAssignment.task_id)
                .where(
                    RecorderAssignment.is_active.is_(True),
                    RecorderAssignment.status.notin_(["skipped", "reassigned"]),
                )
            )
            either.append(Task.task_id.notin_(active_subq))
        assignment_statuses = [s for w in wanted for s in _EFFECTIVE_STATUS_TO_ASSIGNMENT_STATUSES.get(w, [])]
        if assignment_statuses or "draft" not in wanted:
            matching_subq = (
                select(RecorderAssignment.task_id)
                .where(
                    RecorderAssignment.is_active.is_(True),
                    RecorderAssignment.status.in_(assignment_statuses),
                )
            )
            either.append(Task.task_id.in_(matching_subq))
        conds.append(or_(*either))
    return conds


def _as_list(value) -> list:
    """A filter value as a list: None / [] -> [], 5 -> [5], [5, 6] -> [5, 6]."""
    if value is None:
        return []
    return list(value) if isinstance(value, (list, tuple, set)) else [value]


async def list_tasks(
    db: AsyncSession, skip: int = 0, limit: int = 50, sort: str = "newest", **filters
) -> tuple[list[Task], int]:
    """(page, total). The main Tasks list ONLY ever shows root tasks - a
    replicated copy is reachable exclusively through its parent's detail
    view (get_children / get_family), never as its own row here.

    scope_user_id (in filters): when set (a recorder without
    tasks.list_all), restricts results to tasks that recorder created, OR
    is the root of a replication family they hold any assignment in (so
    they still see the whole family, not just their one copy).
    """
    conds = _filtered(**filters)
    total = (await db.execute(select(func.count()).select_from(Task).where(*conds))).scalar_one()
    q = (
        select(Task)
        .options(joinedload(Task.creator), joinedload(Task.updater))
        .where(*conds)
        .order_by(*_SORTS.get(sort, _SORTS["newest"]))
        .offset(skip)
        .limit(limit)
    )
    tasks = list((await db.execute(q)).scalars().all())
    await _annotate(tasks, db)
    return tasks, total


async def count_copies(db: AsyncSession, **filters) -> int:
    """Active replicated copies of the root tasks matching the list filters
    (the Tasks table shows roots only; this is the "Copies" figure)."""
    roots = select(Task.task_id).where(*_filtered(**filters))
    return (await db.execute(
        select(func.count()).select_from(Task)
        .where(Task.replicated_from.in_(roots), Task.is_active.is_(True))
    )).scalar_one()


SELECTION_CAP = 5000


async def selection_candidates(db: AsyncSession, **filters) -> dict:
    """Every root task matching the list filters (all pages, not just one),
    for the Tasks table's "select all". Just ids + what selection needs:
    whether each task is assigned and its unassigned copies - three grouped
    queries, no per-task work. Capped at SELECTION_CAP roots."""
    conds = _filtered(**filters)
    roots = list((await db.execute(
        select(Task.task_id, Task.task_key)
        .where(*conds)
        .order_by(*_SORTS["newest"])
        .limit(SELECTION_CAP + 1)
    )).all())
    truncated = len(roots) > SELECTION_CAP
    roots = roots[:SELECTION_CAP]
    root_ids = [r.task_id for r in roots]
    if not root_ids:
        return {"items": [], "truncated": False}

    copies = list((await db.execute(
        select(Task.task_id, Task.replicated_from)
        .where(Task.replicated_from.in_(root_ids), Task.is_active.is_(True))
    )).all())
    all_ids = root_ids + [c.task_id for c in copies]
    assigned = set((await db.execute(
        select(RecorderAssignment.task_id).where(
            RecorderAssignment.task_id.in_(all_ids),
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.status.notin_(["skipped", "reassigned"]),
        )
    )).scalars().all())

    copies_by_root: dict[int, list[int]] = {}
    for c in copies:
        copies_by_root.setdefault(c.replicated_from, []).append(c.task_id)
    items = [
        {
            "task_id": r.task_id,
            "task_key": r.task_key,
            "is_assigned": r.task_id in assigned,
            "copy_count": len(copies_by_root.get(r.task_id, [])),
            "unassigned_copy_ids": [cid for cid in copies_by_root.get(r.task_id, []) if cid not in assigned],
        }
        for r in roots
    ]
    return {"items": items, "truncated": truncated}


async def _annotate(tasks: list[Task], db: AsyncSession) -> None:
    """Attach the computed, non-column fields TaskResponse expects:
    the v2 spec lists (from task_attributes), created_by_name, updated_by_name, child_count,
    replication_status, is_assigned, assigned_recorder_name/_id,
    effective_status. Batched into a couple of grouped queries rather than
    N+1 per task."""
    if not tasks:
        return
    for t in tasks:
        _attach_spec_fields(t)
        t.created_by_name = t.creator.name if t.creator else None
        t.updated_by_name = t.updater.name if t.updater else None

    category_ids = {t.category_id for t in tasks if t.category_id}
    category_name_by_id: dict[int, str] = {}
    if category_ids:
        from app.models.task_category import TaskCategory
        cat_rows = (await db.execute(
            select(TaskCategory.task_category_id, TaskCategory.name)
            .where(TaskCategory.task_category_id.in_(category_ids))
        )).all()
        category_name_by_id = {cid: name for cid, name in cat_rows}
    for t in tasks:
        t.category_name = category_name_by_id.get(t.category_id)

    task_ids = [t.task_id for t in tasks]

    # Every task (parent or copy) is independently assignable - whether
    # THIS row itself currently has an active assignment, to whom, and
    # what that assignment's live status is (drives effective_status).
    own_rows = (await db.execute(
        select(
            RecorderAssignment.task_id,
            RecorderAssignment.recorder_id,
            RecorderAssignment.status,
            RecorderAssignment.recorder_assignment_id,
            RecorderAssignment.assigned_date,
        )
        .where(
            RecorderAssignment.task_id.in_(task_ids),
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.status.notin_(["skipped", "reassigned"]),
        )
    )).all()
    own_by_task = {
        task_id: (recorder_id, status, assignment_id, assigned_date)
        for task_id, recorder_id, status, assignment_id, assigned_date in own_rows
    }
    recorder_ids = {v[0] for v in own_by_task.values()}
    if recorder_ids:
        from app.models.user import User
        name_rows = (await db.execute(
            select(User.user_id, User.name, User.email).where(User.user_id.in_(recorder_ids))
        )).all()
        name_by_id = {uid: name for uid, name, _email in name_rows}
        email_by_id = {uid: email for uid, _name, email in name_rows}
    else:
        name_by_id = {}
        email_by_id = {}

    # The recording session, once one exists (see recording_logs -
    # started_at/ended_at/actual_time_minutes/comment, plus whatever QA
    # feedback is attached). None until the recorder has at least hit
    # Start; actual_time_minutes/submitted_at/latest_feedback specifically
    # stay None until they've hit Submit.
    assignment_ids = [v[2] for v in own_by_task.values()]
    recording_by_assignment: dict[int, "RecordingLog"] = {}
    if assignment_ids:
        from app.models.recording_log import RecordingLog
        from app.crud import recording_log as recording_log_crud
        rec_rows = list((await db.execute(
            select(RecordingLog).where(RecordingLog.assignment_id.in_(assignment_ids))
        )).scalars().all())
        if rec_rows:
            # Attaches recorder_name/assigned_qa_name/latest_feedback, same
            # as GET /recordings/{id} - so the nested object below is
            # identical in shape to what that endpoint returns.
            await recording_log_crud._annotate(rec_rows, db)
        recording_by_assignment = {r.assignment_id: r for r in rec_rows}

    for t in tasks:
        entry = own_by_task.get(t.task_id)
        if entry:
            recorder_id, assignment_status, assignment_id, assigned_date = entry
            t.is_assigned = True
            t.assigned_recorder_id = recorder_id
            t.assigned_recorder_name = name_by_id.get(recorder_id)
            t.assigned_recorder_email = email_by_id.get(recorder_id)
            t.assigned_date = assigned_date
            t.effective_status = _EFFECTIVE_STATUS_MAP.get(assignment_status, "assigned")
            rec = recording_by_assignment.get(assignment_id)
            t.actual_time_minutes = rec.actual_time_minutes if rec else None
            t.submitted_at = rec.ended_at if rec else None
            t.latest_recording = rec
        else:
            t.is_assigned = False
            t.assigned_recorder_id = None
            t.assigned_recorder_name = None
            t.assigned_recorder_email = None
            t.assigned_date = None
            t.effective_status = "draft"
            t.actual_time_minutes = None
            t.submitted_at = None
            t.latest_recording = None

    # is_active filter: an already-deleted copy shouldn't still count
    # towards its parent's child_count/replication_status, or show up in
    # "N replicated copies" - see get_children/get_child_ids above for the
    # same reasoning applied to the other two child-listing paths.
    child_rows = (await db.execute(
        select(Task.replicated_from, func.count(Task.task_id))
        .where(Task.replicated_from.in_(task_ids), Task.is_active.is_(True))
        .group_by(Task.replicated_from)
    )).all()
    child_counts = {parent_id: count for parent_id, count in child_rows}

    parents_with_children = [tid for tid, count in child_counts.items() if count]
    assigned_map: dict[int, int] = {}
    if parents_with_children:
        rows = (await db.execute(
            select(Task.replicated_from, func.count(func.distinct(Task.task_id)))
            .join(RecorderAssignment, RecorderAssignment.task_id == Task.task_id)
            .where(
                Task.replicated_from.in_(parents_with_children),
                Task.is_active.is_(True),
                RecorderAssignment.is_active.is_(True),
            )
            .group_by(Task.replicated_from)
        )).all()
        assigned_map = {parent_id: count for parent_id, count in rows}

    for t in tasks:
        total = child_counts.get(t.task_id, 0)
        t.child_count = total
        if not total:
            t.replication_status = None
        else:
            assigned = assigned_map.get(t.task_id, 0)
            if assigned == 0:
                t.replication_status = "not_assigned"
            elif assigned >= total:
                t.replication_status = "assigned"
            else:
                t.replication_status = "partially_assigned"


async def create(
    db: AsyncSession,
    spec: ResolvedSpec,
    actor_id: int,
    key_prefix: str,
    *,
    generation_source: str = "manual",
    status: str = "draft",
) -> Task:
    row = Task(
        **spec.columns(),
        task_key=await _next_task_key(db, key_prefix),
        generation_source=generation_source,
        status=status,
        created_by=actor_id,
        updated_by=actor_id,
    )
    _set_attributes(row, spec)
    db.add(row)
    await db.commit()
    return await get_by_id(db, row.task_id)


async def bulk_create(
    db: AsyncSession,
    rows: list[tuple[ResolvedSpec, str, Optional[str]]],
    actor_id: int,
    *,
    generation_source: str,
    batch_id: UUID,
    source_sheet_name: Optional[str] = None,
) -> list[Task]:
    """Insert already-validated rows - (spec, key_prefix, source_row_id) -
    in ONE transaction: either the whole batch lands or none of it does.
    Sheet imports and reviewed AI drafts are auto-approved (an admin is the
    one running them)."""
    created: list[Task] = []
    for spec, prefix, source_row_id in rows:
        row = Task(
            **spec.columns(),
            task_key=await _next_task_key(db, prefix),
            generation_source=generation_source,
            generation_batch_id=batch_id,
            source_sheet_name=source_sheet_name,
            source_row_id=source_row_id,
            status="approved",
            created_by=actor_id,
            updated_by=actor_id,
        )
        _set_attributes(row, spec)
        db.add(row)
        created.append(row)
    await db.commit()

    ids = [t.task_id for t in created]
    result = list((await db.execute(
        select(Task)
        .options(joinedload(Task.creator), joinedload(Task.updater))
        .where(Task.task_id.in_(ids))
        .order_by(Task.task_id)
    )).scalars().all())
    await _annotate(result, db)
    return result


async def get_family(db: AsyncSession, task_id: int) -> Optional[dict]:
    """Resolve the full replication family for a task, whether `task_id` is
    itself the parent or one of its copies - so a recorder assigned to just
    one copy can still see every sibling and who has each one."""
    task = await get_by_id(db, task_id)
    if task is None:
        return None

    root_id = task.replicated_from or task.task_id
    root = task if root_id == task.task_id else await get_by_id(db, root_id)
    if root is None:
        return None

    children = await get_children(db, root.task_id)

    return {
        "parent": root,
        "parent_is_assigned": root.is_assigned,
        "parent_assigned_recorder_name": root.assigned_recorder_name,
        "children": children,
    }


async def update_task(
    db: AsyncSession,
    task_id: int,
    actor_id: int,
    spec: Optional[ResolvedSpec] = None,
    **plain_values,
) -> Optional[Task]:
    """`spec`: a re-validated full spec when any spec field changed.
    `plain_values`:
    non-spec columns like status / is_active."""
    task = await get_raw(db, task_id)
    if task is None:
        return None
    if spec is not None:
        for key, value in spec.columns().items():
            setattr(task, key, value)
        _set_attributes(task, spec)
    for key, value in plain_values.items():
        setattr(task, key, value)
    task.updated_by = actor_id
    await db.commit()
    # Pick up server-side values (updated_at) for the response - on just
    # this row; a populate_existing re-select would also reset relationships
    # on the eagerly-loaded users, e.g. the caller's own already-loaded role.
    await db.refresh(task, ["updated_at"])
    return await get_by_id(db, task_id)


async def set_status(
    db: AsyncSession, task_id: int, new_status: str, actor_id: int
) -> Optional[Task]:
    await db.execute(
        update(Task)
        .where(Task.task_id == task_id)
        .values(status=new_status, updated_by=actor_id)
    )
    await db.commit()
    return await get_by_id(db, task_id)


async def has_qa_feedback(db: AsyncSession, task_id: int) -> bool:
    """True if QA has EVER left feedback against any assignment of this
    task (approve, reject, or rework-needed - the frontend always creates
    a qa_feedback row before changing a recording's status, see
    QAFeedbackPage.jsx's review submit, so this is a strict superset of
    "effective_status == completed": it also catches rejected and
    rework-needed reviews, which completed-only would miss). Deleting a
    task that's already been reviewed would silently orphan that review
    history - see api/tasks.py::_check_task_deletable."""
    from app.models.qa_feedback import QAFeedback
    from app.models.recording_log import RecordingLog

    result = await db.execute(
        select(func.count(QAFeedback.qa_feedback_id))
        .select_from(QAFeedback)
        .join(RecordingLog, RecordingLog.recording_log_id == QAFeedback.recording_log_id)
        .join(RecorderAssignment, RecorderAssignment.recorder_assignment_id == RecordingLog.assignment_id)
        .where(RecorderAssignment.task_id == task_id, QAFeedback.is_active.is_(True))
    )
    return result.scalar_one() > 0


async def get_child_ids(db: AsyncSession, parent_id: int) -> list[int]:
    """Live (not already-deleted) copies only - an already-deleted copy
    should never count as "still exists" (it would otherwise permanently
    block the parent from ever being deletable, since a deleted id can
    never again appear in a future delete batch)."""
    return list((await db.execute(
        select(Task.task_id).where(Task.replicated_from == parent_id, Task.is_active.is_(True))
    )).scalars().all())


async def soft_delete(
    db: AsyncSession, task_id: int, actor_id: int, deleting_ids: Optional[set[int]] = None
) -> None:
    """`deleting_ids`: the full batch being deleted together in this same
    call (see api/tasks.py::bulk_delete_tasks) - a child already covered by
    that batch doesn't count as "still exists" for the purposes of this
    check, which is what makes a parent + all its copies deletable in one
    cascade instead of the parent always being blocked."""
    deleting_ids = deleting_ids or set()
    child_ids = await get_child_ids(db, task_id)
    remaining = [cid for cid in child_ids if cid not in deleting_ids]
    if remaining:
        raise TaskError(
            f"This task has {len(remaining)} replicated cop{'y' if len(remaining) == 1 else 'ies'} "
            "and can't be deleted while they exist. Delete the copies first."
        )
    await db.execute(
        update(Task).where(Task.task_id == task_id).values(is_active=False, updated_by=actor_id)
    )
    # A deleted task's assignments / recordings must not linger as open work
    # in anyone's queue or on the dashboard.
    assignment_ids = select(RecorderAssignment.recorder_assignment_id).where(
        RecorderAssignment.task_id == task_id, RecorderAssignment.is_active.is_(True)
    )
    from app.models.recording_log import RecordingLog
    await db.execute(
        update(RecordingLog)
        .where(RecordingLog.assignment_id.in_(assignment_ids), RecordingLog.is_active.is_(True))
        .values(is_active=False, updated_by=actor_id)
    )
    await db.execute(
        update(RecorderAssignment)
        .where(RecorderAssignment.task_id == task_id, RecorderAssignment.is_active.is_(True))
        .values(is_active=False, updated_by=actor_id)
    )
    await db.commit()


async def replicate(
    db: AsyncSession, src: Task, spec: ResolvedSpec, actor_id: int
) -> Task:
    """Create exactly ONE copy of a ROOT task at a time from an already
    validated spec (the parent's, with this copy's overrides merged in). A
    copy can never itself be replicated further."""
    if src.replicated_from is not None:
        raise TaskError("Only the original task can be replicated, not one of its copies.")

    existing_count = (await db.execute(
        select(func.count(Task.task_id)).where(Task.replicated_from == src.task_id)
    )).scalar_one()
    next_n = existing_count + 1
    # v2 keys read better with a separator (TSK-RES-001-C01); legacy
    # families keep their existing TASK-001C01 style.
    sep = "-" if src.task_key.startswith("TSK-") else ""

    for _attempt in range(5):
        # C01, C02, ... C99, then naturally widens to C100 onward.
        clone = Task(
            **spec.columns(),
            task_key=f"{src.task_key}{sep}C{str(next_n).zfill(2)}",
            generation_source=src.generation_source,
            generation_batch_id=src.generation_batch_id,
            source_sheet_name=src.source_sheet_name,
            source_row_id=src.source_row_id,
            replicated_from=src.task_id,
            status=src.status,
            created_by=actor_id,
            updated_by=actor_id,
        )
        _set_attributes(clone, spec)
        db.add(clone)
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            next_n += 1
            continue
        return await get_by_id(db, clone.task_id)

    raise TaskError("Could not generate a unique copy key - please try again.")


async def get_children(db: AsyncSession, parent_id: int) -> list[Task]:
    q = (
        select(Task)
        .options(joinedload(Task.creator), joinedload(Task.updater))
        .where(Task.replicated_from == parent_id, Task.is_active.is_(True))
        .order_by(Task.task_key.asc())
    )
    children = list((await db.execute(q)).scalars().all())
    await _annotate(children, db)
    return children
