import random

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, func
from sqlalchemy.orm import selectinload
from datetime import datetime, timezone, date
from typing import Optional

from fastapi import HTTPException

from app.models.recorder_assignment import RecorderAssignment
from app.models.user import User
from app.models.role import Role
from app.models.task import Task
from app.schemas.recorder_assignment import (
    RecorderAssignmentCreate,
    RecorderAssignmentUpdate,
)


def _opts():
    return (
        selectinload(RecorderAssignment.recorder),
        selectinload(RecorderAssignment.task),
    )


async def _annotate(rows: list[RecorderAssignment], db: AsyncSession) -> None:
    """Attach display-only fields the response schema expects: recorder/task
    names from the already-eager-loaded relationships (no extra query), plus
    the linked recording session (started_at/submitted_at/QA reviewer/
    feedback), batched into one grouped query rather than N+1 per row."""
    for r in rows:
        r.recorder_name = r.recorder.name if r.recorder else None
        r.recorder_email = r.recorder.email if r.recorder else None
        r.task_key = r.task.task_key if r.task else None
        r.task_title = r.task.title if r.task else None
        r.task_description = r.task.description if r.task else None
        # v2 setup, for one-line "Human · Residential › Kitchen" summaries.
        r.task_agent_type_id = r.task.agent_type_id if r.task else None
        r.task_domain_id = r.task.domain_id if r.task else None
        r.task_room_id = r.task.room_id if r.task else None

    assignment_ids = [r.recorder_assignment_id for r in rows]
    recording_by_assignment = {}
    if assignment_ids:
        from app.models.recording_log import RecordingLog
        from app.crud import recording_log as recording_log_crud
        rec_rows = list((await db.execute(
            select(RecordingLog).where(RecordingLog.assignment_id.in_(assignment_ids))
        )).scalars().all())
        if rec_rows:
            # Same helper GET /recordings/{id} uses - attaches recorder_name/
            # assigned_qa_name/latest_feedback, so the nested shape here
            # matches that endpoint exactly.
            await recording_log_crud._annotate(rec_rows, db)
        recording_by_assignment = {r.assignment_id: r for r in rec_rows}

    for r in rows:
        rec = recording_by_assignment.get(r.recorder_assignment_id)
        r.started_at = rec.started_at if rec else None
        r.submitted_at = rec.ended_at if rec else None
        r.actual_time_minutes = rec.actual_time_minutes if rec else None
        r.assigned_qa_id = rec.assigned_qa_id if rec else None
        r.assigned_qa_name = rec.assigned_qa_name if rec else None
        r.attempts = rec.attempts if rec else []
        r.recorder_comment = rec.comment if rec else None
        r.video_url = rec.video_url if rec else None
        r.recording_log_id = rec.recording_log_id if rec else None
        r.recording_status = rec.status if rec else None
        r.latest_feedback = rec.latest_feedback if rec else None


async def _assert_is_assignable_user(db: AsyncSession, assignee_id: int) -> User:
    """Allow admins, recorders, and QA users to receive tasks. The assignment
    model still stores a single assignee_id, but the target role is broader than
    just Recorder to support the admin workflow described by product.
    Returns the user row so callers can read their profile shift_id."""
    user = (
        await db.execute(
            select(User).options(selectinload(User.role)).where(User.user_id == assignee_id)
        )
    ).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="assignee_not_found")
    if not user.role or user.role.name not in {"admin", "recorder", "qa"}:
        raise HTTPException(
            status_code=422,
            detail="Tasks can only be assigned to a user with the Admin, Recorder, or QA role.",
        )
    if not user.is_active or not user.is_approved:
        raise HTTPException(
            status_code=422,
            detail="This assignee's account is not active.",
        )
    return user


async def get_by_id(db: AsyncSession, assignment_id: int) -> Optional[RecorderAssignment]:
    res = await db.execute(
        select(RecorderAssignment)
        .options(*_opts())
        .where(RecorderAssignment.recorder_assignment_id == assignment_id)
    )
    row = res.scalar_one_or_none()
    if row is not None:
        await _annotate([row], db)
    return row


async def list_assignments(
    db: AsyncSession,
    skip: int = 0,
    limit: int = 50,
    recorder_id: Optional[int] = None,
    task_id: Optional[int] = None,
    status: Optional[str] = None,
    shift_id: Optional[int] = None,
    assigned_date: Optional[date] = None,
    is_active: Optional[bool] = None,
) -> list[RecorderAssignment]:
    q = select(RecorderAssignment).options(*_opts())
    if recorder_id is not None:
        q = q.where(RecorderAssignment.recorder_id == recorder_id)
    if task_id is not None:
        q = q.where(RecorderAssignment.task_id == task_id)
    if status is not None:
        q = q.where(RecorderAssignment.status == status)
    if shift_id is not None:
        q = q.where(RecorderAssignment.shift_id == shift_id)
    if assigned_date is not None:
        q = q.where(RecorderAssignment.assigned_date == assigned_date)
    # Defaults to active-only, same reasoning as crud/task.py::list_tasks -
    # no caller should ever see a deactivated row just because it forgot
    # to filter for one.
    q = q.where(RecorderAssignment.is_active == (is_active if is_active is not None else True))
    # Work on a deleted task isn't work anymore - never list it.
    q = q.where(RecorderAssignment.task_id.in_(select(Task.task_id).where(Task.is_active.is_(True))))
    q = q.order_by(RecorderAssignment.created_at.desc()).offset(skip).limit(limit)
    rows = list((await db.execute(q)).scalars().all())
    await _annotate(rows, db)
    return rows


async def create(
    db: AsyncSession, payload: RecorderAssignmentCreate, actor_id: int
) -> RecorderAssignment:
    assignee = await _assert_is_assignable_user(db, payload.recorder_id)
    data = payload.dict(exclude_unset=True)
    data.setdefault("shift_id", assignee.shift_id)
    row = RecorderAssignment(
        **data,
        assigned_by=actor_id,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return await get_by_id(db, row.recorder_assignment_id)


async def bulk_create(
    db: AsyncSession,
    task_ids: list[int],
    recorder_id: int,
    shift_id: Optional[int],
    assigned_date,
    actor_id: int,
) -> tuple[list[RecorderAssignment], list[dict]]:
    """Assign many tasks to one recorder in a single action. A task that
    already has an active assignment is skipped (not silently re-assigned -
    use the explicit reassign action for that) so bulk-assign can never
    accidentally double up on someone already working a task."""
    assignee = await _assert_is_assignable_user(db, recorder_id)
    effective_shift_id = shift_id or assignee.shift_id

    created: list[RecorderAssignment] = []
    skipped: list[dict] = []

    for task_id in task_ids:
        existing = (await db.execute(
            select(RecorderAssignment).where(
                RecorderAssignment.task_id == task_id,
                RecorderAssignment.is_active.is_(True),
                RecorderAssignment.status.notin_(["skipped", "reassigned"]),
            )
        )).scalar_one_or_none()
        if existing:
            skipped.append({"task_id": task_id, "reason": "Already has an active assignment."})
            continue
        row = RecorderAssignment(
            task_id=task_id,
            recorder_id=recorder_id,
            shift_id=effective_shift_id,
            assigned_by=actor_id,
            created_by=actor_id,
            updated_by=actor_id,
            **({"assigned_date": assigned_date} if assigned_date else {}),
        )
        db.add(row)
        await db.commit()
        await db.refresh(row)
        created.append(row)

    if created:
        created = [await get_by_id(db, r.recorder_assignment_id) for r in created]
    return created, skipped


def assignable_roles(include_admins: bool = False, include_qa: bool = False) -> list[str]:
    """Who the Assign popup hands tasks to: recorders, plus admins and / or QA
    when their checkbox is ticked."""
    return ["recorder"] + (["admin"] if include_admins else []) + (["qa"] if include_qa else [])


async def plan_distribution(
    db: AsyncSession,
    task_ids: list[int],
    recorder_ids: list[int],
    method: str,
    include_admins: bool = False,
    include_qa: bool = False,
) -> tuple[list[dict], list[dict], dict[int, int]]:
    """Decide who gets which task when tasks are handed out between people.
    Saves nothing - the caller shows the plan, then assigns it with
    bulk_create per person. Tasks that already have an active assignment are
    skipped, same as bulk_create. No people given = every active recorder
    (plus admins / QA with include_admins / include_qa)."""
    if not recorder_ids:
        roles = assignable_roles(include_admins, include_qa)
        recorder_ids = list((await db.execute(
            select(User.user_id).join(Role, User.role_id == Role.role_id)
            .where(Role.name.in_(roles), User.is_active.is_(True), User.is_approved.is_(True))
            .order_by(User.user_id)
        )).scalars().all())
        if not recorder_ids:
            who = "people" if len(roles) > 1 else "recorders"
            raise HTTPException(status_code=422, detail=f"There are no active {who} to assign to.")
    for rid in recorder_ids:
        await _assert_is_assignable_user(db, rid)

    busy = set((await db.execute(
        select(RecorderAssignment.task_id).where(
            RecorderAssignment.task_id.in_(task_ids),
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.status.notin_(["skipped", "reassigned"]),
        )
    )).scalars().all())
    skipped = [{"task_id": t, "reason": "Already has an active assignment."} for t in task_ids if t in busy]
    todo = [t for t in task_ids if t not in busy]

    counts = dict((await db.execute(
        select(RecorderAssignment.recorder_id, func.count(RecorderAssignment.recorder_assignment_id))
        .where(
            RecorderAssignment.recorder_id.in_(recorder_ids),
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.status.in_(["assigned", "in_progress"]),
        )
        .group_by(RecorderAssignment.recorder_id)
    )).all())
    open_counts = {rid: counts.get(rid, 0) for rid in recorder_ids}

    n = len(recorder_ids)
    load = dict(open_counts)
    turn = 0  # balanced: among people tied on load, take turns in the order picked
    plan = []
    for i, task_id in enumerate(todo):
        if method == "round_robin":
            rid = recorder_ids[i % n]
        elif method == "random":
            rid = random.choice(recorder_ids)
        else:
            least = min(load.values())
            k = next(k for k in range(n) if load[recorder_ids[(turn + k) % n]] == least)
            rid = recorder_ids[(turn + k) % n]
            turn = (turn + k + 1) % n
        load[rid] += 1
        plan.append({"task_id": task_id, "recorder_id": rid})

    # task key + title so the preview can name each task
    labels = {tid: (key, title) for tid, key, title in (await db.execute(
        select(Task.task_id, Task.task_key, Task.title).where(Task.task_id.in_(task_ids))
    )).all()}
    for p in plan:
        p["task_key"], p["title"] = labels.get(p["task_id"], (None, None))
    return plan, skipped, open_counts


async def workload(db: AsyncSession, roles: list[str]) -> list[dict]:
    """Open tasks per active person in `roles` - assigned (not started) and
    in progress, counted exactly as plan_distribution's balanced split does.
    Least busy first."""
    people = (await db.execute(
        select(User.user_id, User.name, Role.name).join(Role, User.role_id == Role.role_id)
        .where(Role.name.in_(roles), User.is_active.is_(True), User.is_approved.is_(True))
    )).all()
    counts = {}
    for rid, status, n in (await db.execute(
        select(RecorderAssignment.recorder_id, RecorderAssignment.status,
               func.count(RecorderAssignment.recorder_assignment_id))
        .where(
            RecorderAssignment.recorder_id.in_([p[0] for p in people]),
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.status.in_(["assigned", "in_progress"]),
        )
        .group_by(RecorderAssignment.recorder_id, RecorderAssignment.status)
    )).all():
        counts[(rid, status)] = n
    rows = [{
        "user_id": uid, "name": name, "role": str(getattr(role, "value", role)),
        "assigned": counts.get((uid, "assigned"), 0),
        "in_progress": counts.get((uid, "in_progress"), 0),
    } for uid, name, role in people]
    rows.sort(key=lambda r: (r["assigned"] + r["in_progress"], r["name"].lower()))
    return rows


async def update_assignment(
    db: AsyncSession, assignment_id: int, payload: RecorderAssignmentUpdate, actor_id: int
) -> Optional[RecorderAssignment]:
    values = payload.dict(exclude_unset=True)
    if values.get("status") == "completed" and "completed_at" not in values:
        values["completed_at"] = datetime.now(timezone.utc)
    if values:
        values["updated_by"] = actor_id
        await db.execute(
            update(RecorderAssignment)
            .where(RecorderAssignment.recorder_assignment_id == assignment_id)
            .values(**values)
        )
        await db.commit()
    return await get_by_id(db, assignment_id)


async def skip(
    db: AsyncSession, assignment_id: int, reason: str, actor_id: int
) -> Optional[RecorderAssignment]:
    await db.execute(
        update(RecorderAssignment)
        .where(RecorderAssignment.recorder_assignment_id == assignment_id)
        .values(status="skipped", skipped_reason=reason, updated_by=actor_id)
    )
    await db.commit()
    return await get_by_id(db, assignment_id)


async def reassign(
    db: AsyncSession,
    assignment_id: int,
    new_recorder_id: int,
    shift_id: Optional[int],
    actor_id: int,
) -> Optional[RecorderAssignment]:
    src = await get_by_id(db, assignment_id)
    if src is None:
        return None
    if src.status != "assigned":
        raise HTTPException(
            status_code=409,
            detail="Can't reassign - the recorder has already started work on this task.",
        )
    await _assert_is_assignable_user(db, new_recorder_id)
    await db.execute(
        update(RecorderAssignment)
        .where(RecorderAssignment.recorder_assignment_id == assignment_id)
        .values(status="reassigned", updated_by=actor_id)
    )
    new_row = RecorderAssignment(
        task_id=src.task_id,
        recorder_id=new_recorder_id,
        assigned_by=actor_id,
        assigned_date=date.today(),
        shift_id=shift_id or src.shift_id,
        status="assigned",
        reassigned_from_id=src.recorder_assignment_id,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(new_row)
    await db.commit()
    await db.refresh(new_row)
    return await get_by_id(db, new_row.recorder_assignment_id)
