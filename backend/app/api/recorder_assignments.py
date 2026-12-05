from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from datetime import date

from app.database import get_db
from app.core.deps import get_current_active_user
from app.core.permissions import require_permission, _user_permission_codes  # type: ignore
from app.models.user import User
from app.schemas.recorder_assignment import (
    RecorderAssignmentCreate,
    RecorderAssignmentUpdate,
    RecorderAssignmentResponse,
    RecorderAssignmentSkip,
    RecorderAssignmentReassign,
    RecorderAssignmentBulkCreate,
    RecorderAssignmentBulkResult,
    RecorderAssignmentPlanRequest,
    RecorderAssignmentPlan,
    WorkloadPage,
)
from app.crud import recorder_assignment as crud
from app.models.task import Task
from sqlalchemy import select

router = APIRouter()


@router.get("", response_model=list[RecorderAssignmentResponse])
async def list_assignments(
    skip: int = 0,
    limit: int = 50,
    recorder_id: Optional[int] = None,
    task_id: Optional[int] = None,
    status: Optional[str] = None,
    shift_id: Optional[int] = None,
    assigned_date: Optional[date] = None,
    is_active: Optional[bool] = None,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("assignments.list")),
):
    return await crud.list_assignments(
        db,
        skip=skip,
        limit=limit,
        recorder_id=recorder_id,
        task_id=task_id,
        status=status,
        shift_id=shift_id,
        assigned_date=assigned_date,
        is_active=is_active,
    )


@router.get("/mine", response_model=list[RecorderAssignmentResponse])
async def list_my_assignments(
    skip: int = 0,
    limit: int = 50,
    status: Optional[str] = None,
    assigned_date: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    return await crud.list_assignments(
        db,
        skip=skip,
        limit=limit,
        recorder_id=current_user.user_id,
        status=status,
        assigned_date=assigned_date,
        is_active=True,
    )


@router.get("/workload", response_model=WorkloadPage)
async def get_workload(
    skip: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=50),
    search: Optional[str] = Query(None, max_length=100),
    include_admins: bool = False,
    include_qa: bool = False,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("assignments.create")),
):
    """Who has how much open work - the Assign popup's "View workload".
    Recorders, plus admins / QA when the popup's "Admins" / "QA" boxes are
    ticked, least busy first, a page at a time (the popup loads more as it
    scrolls)."""
    rows = await crud.workload(db, crud.assignable_roles(include_admins, include_qa))
    max_open = max((r["assigned"] + r["in_progress"] for r in rows), default=0)
    if search and search.strip():
        q = search.strip().lower()
        rows = [r for r in rows if q in r["name"].lower()]
    return WorkloadPage(items=rows[skip:skip + limit], total=len(rows), max_open=max_open)


@router.get("/{assignment_id}", response_model=RecorderAssignmentResponse)
async def get_assignment(
    assignment_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    row = await crud.get_by_id(db, assignment_id)
    if row is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    # Owner can always see; otherwise needs assignments.get
    if row.recorder_id != current_user.user_id:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "assignments.get" not in codes:
                raise HTTPException(status_code=403, detail="missing_permission:assignments.get")
    return row


async def _check_can_assign(db: AsyncSession, user: User, task_ids: list[int], recorder_id: int) -> None:
    """assignments.create: assign any task to anyone. assignments.self_assign
    (recorders): only tasks they created themselves, and only to themselves."""
    if user.role and user.role.name == "super_admin":
        return
    codes = await _user_permission_codes(db, user)
    if "assignments.create" in codes:
        return
    if "assignments.self_assign" not in codes:
        raise HTTPException(status_code=403, detail="missing_permission:assignments.create")
    if recorder_id != user.user_id:
        raise HTTPException(status_code=403, detail="You can only assign tasks to yourself.")
    creators = (await db.execute(
        select(Task.task_id, Task.created_by).where(Task.task_id.in_(task_ids))
    )).all()
    if any(created_by != user.user_id for _tid, created_by in creators):
        raise HTTPException(status_code=403, detail="You can only assign tasks you created yourself.")


@router.post("", response_model=RecorderAssignmentResponse, status_code=201)
async def create_assignment(
    payload: RecorderAssignmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    await _check_can_assign(db, current_user, [payload.task_id], payload.recorder_id)
    return await crud.create(db, payload, actor_id=current_user.user_id)


@router.post("/bulk", response_model=RecorderAssignmentBulkResult, status_code=201)
async def bulk_create_assignments(
    payload: RecorderAssignmentBulkCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Assign many tasks to one recorder in one action - e.g. selecting a
    batch of tasks (or a batch of a replicated task's copies) and handing
    them all to the same person at once. Tasks that already have an active
    assignment are skipped rather than silently overwritten."""
    await _check_can_assign(db, current_user, payload.task_ids, payload.recorder_id)
    created, skipped = await crud.bulk_create(
        db,
        task_ids=payload.task_ids,
        recorder_id=payload.recorder_id,
        shift_id=payload.shift_id,
        assigned_date=payload.assigned_date,
        actor_id=current_user.user_id,
    )
    return RecorderAssignmentBulkResult(created=created, skipped=skipped)


@router.post("/plan", response_model=RecorderAssignmentPlan)
async def plan_assignments(
    payload: RecorderAssignmentPlanRequest,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("assignments.create")),
):
    """Preview how selected tasks would be handed out between people
    (balanced / round robin / random). Nothing is saved; the admin confirms
    and the plan is assigned with /bulk, one call per person. No people
    given = every active recorder (plus admins / QA with include_admins /
    include_qa)."""
    plan, skipped, open_counts = await crud.plan_distribution(
        db, task_ids=payload.task_ids, recorder_ids=payload.recorder_ids, method=payload.method,
        include_admins=payload.include_admins, include_qa=payload.include_qa,
    )
    return RecorderAssignmentPlan(plan=plan, skipped=skipped, open_counts=open_counts)


@router.patch("/{assignment_id}", response_model=RecorderAssignmentResponse)
async def update_assignment(
    assignment_id: int,
    payload: RecorderAssignmentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    existing = await crud.get_by_id(db, assignment_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    # Recorder can move their own assignment through workflow transitions.
    if existing.recorder_id != current_user.user_id:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "assignments.update" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:assignments.update"
                )
    return await crud.update_assignment(db, assignment_id, payload, actor_id=current_user.user_id)


@router.post("/{assignment_id}/skip", response_model=RecorderAssignmentResponse)
async def skip_assignment(
    assignment_id: int,
    payload: RecorderAssignmentSkip,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    existing = await crud.get_by_id(db, assignment_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    if existing.recorder_id != current_user.user_id:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "assignments.skip" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:assignments.skip"
                )
    return await crud.skip(db, assignment_id, payload.reason, actor_id=current_user.user_id)


@router.post("/{assignment_id}/reassign", response_model=RecorderAssignmentResponse, status_code=201)
async def reassign_assignment(
    assignment_id: int,
    payload: RecorderAssignmentReassign,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("assignments.reassign")),
):
    new_row = await crud.reassign(
        db,
        assignment_id,
        new_recorder_id=payload.new_recorder_id,
        shift_id=payload.shift_id,
        actor_id=current_user.user_id,
    )
    if new_row is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    return new_row
