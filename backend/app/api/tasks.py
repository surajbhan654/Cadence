from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from datetime import date
from typing import Any, Literal, Optional
from uuid import uuid4

from app.database import get_db
from app.core.deps import get_current_active_user
from app.core.exceptions import SpecValidationError
from app.core.permissions import require_permission, _user_permission_codes
from app.models.task_category import TaskCategory
from app.models.user import User
from app.schemas.task import (
    SPEC_FIELDS,
    TaskCreate,
    TaskSpec,
    TaskUpdate,
    TaskResponse,
    TaskStatusChange,
    TaskBulkImportRequest,
    TaskBulkImportResult,
    TaskImportRow,
    TaskImportRowError,
    TaskBulkDeleteRequest,
    TaskBulkDeleteResult,
    TaskBulkDeleteBlockedItem,
    TaskReplicateRequest,
    TaskChildSummary,
    TaskFamilyResponse,
    TaskSelectionResult,
    TaskValidateRequest,
    TaskValidateResult,
    TaskSimilarRequest,
    TaskSimilarResult,
)
from app.schemas.task_comment import TaskCommentResponse, TaskCommentCreate
from app.crud import task as crud
from app.crud import taxonomy as taxonomy_crud
from app.crud.task import TaskError, SORT_OPTIONS
from app.crud import task_comment as comment_crud
from app.core.rate_limit import rate_limit
from app.services.task_manifest import build_manifest
from app.services import task_duplicates, task_coverage
from app.services.task_rules import ResolvedSpec, referenced_ids, spec_dict_from_task, validate_spec

router = APIRouter()


class _RuleContext:
    """Everything validate_spec needs, loaded once per request (the
    taxonomy index itself is cached process-wide)."""

    def __init__(self, idx, limits, categories):
        self.idx = idx
        self.limits = limits
        self.categories = categories

    @classmethod
    async def load(cls, db: AsyncSession) -> "_RuleContext":
        idx = await taxonomy_crud.get_index(db)
        rows = (await db.execute(select(TaskCategory.task_category_id, TaskCategory.is_active))).all()
        return cls(idx, idx.bundle.task_time, {cid: active for cid, active in rows})

    def validate(self, spec: TaskSpec, **kw) -> ResolvedSpec:
        return validate_spec(spec, self.idx, self.limits, self.categories, **kw)


def _pydantic_errors(exc: ValidationError) -> list[dict]:
    """Pydantic errors -> [{field, message}] in the same shape as
    SpecValidationError, so a row's structural and rule problems read alike."""
    out = []
    for e in exc.errors():
        loc = [str(x) for x in e.get("loc", [])]
        # A required field that's absent or null (e.g. a legacy task with
        # no operational focus yet) reads better as "required" than as
        # pydantic's "Input should be a valid integer".
        missing = e.get("type") == "missing" or e.get("input", ...) is None
        out.append({
            "field": ".".join(loc) or None,
            "message": "This field is required." if missing else e.get("msg", "invalid"),
        })
    return out


def _merge_spec(ctx: _RuleContext, task, changes: dict[str, Any]) -> TaskSpec:
    base = spec_dict_from_task(task, ctx.idx)
    base.update(changes)
    try:
        return TaskSpec.model_validate(base)
    except ValidationError as e:
        raise SpecValidationError(_pydantic_errors(e))


def _is_recorder(user: User) -> bool:
    return bool(user.role and user.role.name == "recorder")


async def _assert_not_completed(db: AsyncSession, task_id: int) -> None:
    """Once QA has approved a task's recording the task is final: nobody -
    admin and super admin included - can edit it any more."""
    annotated = await crud.get_by_id(db, task_id)
    if annotated is not None and annotated.effective_status == "completed":
        raise HTTPException(
            status_code=409,
            detail=f"{annotated.task_key} has been approved by QA and can no longer be edited.",
        )


async def _assert_owns_or_privileged(db: AsyncSession, task_id: int, current_user: User) -> None:
    """A recorder may only EDIT tasks THEY created. Admin/super_admin (and
    QA, which doesn't hold tasks.update anyway) are unaffected. Delete has
    its own, more granular check - see _check_task_deletable below."""
    if not _is_recorder(current_user):
        return
    task = await crud.get_by_id(db, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    if task.created_by != current_user.user_id:
        raise HTTPException(status_code=403, detail="You can only edit tasks you created yourself.")


async def _check_task_deletable(
    db: AsyncSession, task, current_user: User, is_super_admin: bool,
    codes: Optional[set[str]] = None,
) -> Optional[TaskBulkDeleteBlockedItem]:
    """None if `task` can be deleted by `current_user` right now; otherwise
    a blocked-item describing exactly why (shared by the single-delete and
    bulk-delete endpoints so the two can never drift out of sync).

    Deliberately does NOT check for remaining replicated copies - that's
    soft_delete()'s job, since it needs to know the whole batch being
    deleted together (a cascade delete), not just this one task_id.
    """
    if is_super_admin:
        return None

    # Once real work has started (in_progress) or it's anywhere in the QA
    # pipeline (submitted for review, or already reviewed either way),
    # only a super_admin can delete it - even the task's own creator can't.
    # "assigned" (handed out, recorder hasn't hit Start yet) and "draft"
    # (never assigned) are left out on purpose - nothing real exists yet
    # to lose, so those stay freely deletable by their owner/admin.
    blocked_status_reasons = {
        "in_progress":    ("in_progress",    "is currently in progress"),
        "pending_review": ("pending_review", "is currently with QA for review"),
        "completed":      ("completed",      "is completed"),
        "rejected":       ("qa_reviewed",    "has QA feedback recorded"),
    }
    status_block = blocked_status_reasons.get(task.effective_status)
    if status_block:
        reason, phrase = status_block
        return TaskBulkDeleteBlockedItem(
            task_id=task.task_id, task_key=task.task_key, reason=reason,
            message=f"{task.task_key} {phrase} — you don't have permission to delete it.",
        )
    # Defense in depth: the workflow shouldn't allow a task to sit back at
    # "assigned"/"draft" while still carrying QA feedback from an earlier
    # cycle, but if it ever did, deleting it would orphan that review
    # history - so check directly rather than relying only on the status.
    if await crud.has_qa_feedback(db, task.task_id):
        return TaskBulkDeleteBlockedItem(
            task_id=task.task_id, task_key=task.task_key, reason="qa_reviewed",
            message=f"{task.task_key} has QA feedback recorded — you don't have permission to delete it.",
        )

    # A recorder's own task stops being deletable once it's been assigned
    # (to themselves or by an admin) - they can still edit it.
    if _is_recorder(current_user) and (task.is_assigned or task.effective_status != "draft"):
        return TaskBulkDeleteBlockedItem(
            task_id=task.task_id, task_key=task.task_key, reason="assigned",
            message=f"{task.task_key} is assigned, so it can no longer be deleted (it can still be edited).",
        )

    is_owner = task.created_by == current_user.user_id
    required_code = "tasks.delete_own" if is_owner else "tasks.delete_others"
    if codes is None:
        codes = await _user_permission_codes(db, current_user)
    if required_code not in codes:
        reason = "missing_permission" if is_owner else "not_owner"
        message = (
            f"You don't have permission to delete {task.task_key}."
            if is_owner else
            f"You don't have permission to delete {task.task_key} — it was created by another user."
        )
        return TaskBulkDeleteBlockedItem(task_id=task.task_id, task_key=task.task_key, reason=reason, message=message)
    return None


@router.get("", response_model=list[TaskResponse])
async def list_tasks(
    response: Response,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    sort: Literal[SORT_OPTIONS] = "newest",  # type: ignore[valid-type]
    status: Optional[str] = None,
    category_id: Optional[int] = None,
    priority: Optional[str] = None,
    agent_type_id: list[int] = Query(default=[], max_length=20),
    domain_id: list[int] = Query(default=[], max_length=20),
    room_id: list[int] = Query(default=[], max_length=50),
    operational_focus_id: Optional[int] = None,
    generation_source: Optional[Literal["manual", "sheet", "ai"]] = None,
    # Tasks carrying ALL of these taxonomy values (collection type, object,
    # gender, lighting, required skill, ... - any kind): ?item_ids=3&item_ids=57
    item_ids: list[int] = Query(default=[], max_length=20),
    search: Optional[str] = Query(None, max_length=200),
    is_active: Optional[bool] = None,
    # The user-facing Status column (draft/assigned/in_progress/pending_
    # review/completed/rejected) - distinct from `status` above, which is
    # the raw draft/approved/rejected/archived lifecycle field.
    effective_status: list[str] = Query(default=[], max_length=10),
    created_from: Optional[date] = None,
    created_to: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.list")),
):
    """One page of root tasks. The total matching count (for "page 3 of
    40") is returned in the X-Total-Count header, so the body stays a plain
    array for existing callers."""
    scope_user_id = None
    if _is_recorder(current_user):
        codes = await _user_permission_codes(db, current_user)
        if "tasks.list_all" not in codes:
            scope_user_id = current_user.user_id

    filters = dict(
        status=status,
        category_id=category_id,
        priority=priority,
        agent_type_id=agent_type_id,
        domain_id=domain_id,
        room_id=room_id,
        operational_focus_id=operational_focus_id,
        generation_source=generation_source,
        item_ids=item_ids,
        search=search,
        is_active=is_active,
        scope_user_id=scope_user_id,
        effective_status=effective_status,
        created_from=created_from,
        created_to=created_to,
    )
    tasks, total = await crud.list_tasks(db, skip=skip, limit=limit, sort=sort, **filters)
    response.headers["X-Total-Count"] = str(total)
    # Replicated copies of those tasks - not rows in the list, shown
    # next to the total so it's clear what the total counts.
    response.headers["X-Copies-Count"] = str(await crud.count_copies(db, **filters))
    return tasks


@router.get("/coverage")
async def task_coverage_counts(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.bulk_create")),
    _rl=Depends(rate_limit("tasks_coverage", limit=60, window_sec=60)),
):
    """Live tasks per taxonomy value and per category - counts only, for
    AI suggestion to prefer less-covered options. Same permission as
    Generate with AI; cached for a minute (services/task_coverage.py)."""
    return await task_coverage.coverage(db)


@router.get("/mine", response_model=list[TaskResponse])
async def list_my_created_tasks(
    response: Response,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.create")),
):
    """Tasks you created yourself (the recorder's "My created" tab) - no
    access to the task catalogue (tasks.list) needed or given."""
    rows, total = await crud.list_tasks(db, skip=skip, limit=limit, created_by=current_user.user_id)
    response.headers["X-Total-Count"] = str(total)
    return rows


@router.get("/selection", response_model=TaskSelectionResult)
async def task_selection(
    status: Optional[str] = None,
    category_id: Optional[int] = None,
    priority: Optional[str] = None,
    agent_type_id: list[int] = Query(default=[], max_length=20),
    domain_id: list[int] = Query(default=[], max_length=20),
    room_id: list[int] = Query(default=[], max_length=50),
    operational_focus_id: Optional[int] = None,
    generation_source: Optional[Literal["manual", "sheet", "ai"]] = None,
    item_ids: list[int] = Query(default=[], max_length=20),
    search: Optional[str] = Query(None, max_length=200),
    effective_status: list[str] = Query(default=[], max_length=10),
    created_from: Optional[date] = None,
    created_to: Optional[date] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.list")),
):
    """Every task matching the same filters as GET /tasks - all pages, ids
    only - so "select all" means the whole filtered list, not one page."""
    scope_user_id = None
    if _is_recorder(current_user):
        codes = await _user_permission_codes(db, current_user)
        if "tasks.list_all" not in codes:
            scope_user_id = current_user.user_id
    return await crud.selection_candidates(
        db,
        status=status,
        category_id=category_id,
        priority=priority,
        agent_type_id=agent_type_id,
        domain_id=domain_id,
        room_id=room_id,
        operational_focus_id=operational_focus_id,
        generation_source=generation_source,
        item_ids=item_ids,
        search=search,
        scope_user_id=scope_user_id,
        effective_status=effective_status,
        created_from=created_from,
        created_to=created_to,
    )


def _check_rows(ctx: _RuleContext, rows: list[dict[str, Any]]):
    """Parse + rule-check each raw row independently.
    Returns [(index, TaskImportRow | None, ResolvedSpec | None, errors)]."""
    out = []
    for i, raw in enumerate(rows):
        try:
            parsed = TaskImportRow.model_validate(raw)
        except ValidationError as e:
            out.append((i, None, None, _pydantic_errors(e)))
            continue
        try:
            out.append((i, parsed, ctx.validate(parsed), []))
        except SpecValidationError as e:
            out.append((i, parsed, None, e.errors))
    return out


@router.post("/similar", response_model=list[TaskSimilarResult])
async def similar_tasks(
    payload: TaskSimilarRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.create")),
    _rl=Depends(rate_limit("tasks_similar", limit=120, window_sec=60)),
):
    """Existing live main tasks in the same room with the same or a close
    title, per item (best 3). Read-only; used to warn before creating."""
    # someone who only sees their own tasks (recorders) only matches those
    own_only = None
    if not (current_user.role and current_user.role.name == "super_admin"):
        if "tasks.list_all" not in await _user_permission_codes(db, current_user):
            own_only = current_user.user_id
    out = []
    for i, item in enumerate(payload.items):
        matches = await task_duplicates.find_matches(
            db, item.title, item.room_id, item.exclude_task_id, created_by=own_only)
        out.append(TaskSimilarResult(index=i, matches=[m.as_dict() for m in matches]))
    return out


@router.post("/validate", response_model=TaskValidateResult)
async def validate_tasks(
    payload: TaskValidateRequest,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.create")),
):
    """Dry-run the task rules over up to 500 rows - nothing is written.
    Used for live form feedback and the sheet/AI review tables."""
    ctx = await _RuleContext.load(db)
    results = []
    for i, _parsed, spec, errors in _check_rows(ctx, payload.rows):
        results.append(dict(
            row_index=i,
            valid=spec is not None,
            errors=errors,
            required_skill_ids=spec.required_skill_ids if spec else [],
            key_prefix=ctx.idx.key_prefix(spec.domain_id) if spec else None,
        ))
    valid = sum(1 for r in results if r["valid"])
    return TaskValidateResult(rows=results, valid_count=valid, invalid_count=len(results) - valid)


async def _refuse_ai_duplicates(db: AsyncSession, checked: list) -> list:
    """Bulk rows (AI drafts, sheet rows) may not repeat a task: a row whose
    title is the same as - or 90%+ alike - a live main task in the same room,
    or an earlier row of this batch, becomes an error row."""
    twins = task_duplicates.batch_twins(
        [(spec.title, spec.room_id) if spec else ("", None) for _i, _p, spec, _e in checked]
    )
    live = [(spec.title, spec.room_id) if spec else ("", None) for _i, _p, spec, _e in checked]
    matches = await task_duplicates.find_matches_many(db, live)
    out = []
    for (i, parsed, spec, errs), twin, found in zip(checked, twins, matches):
        if spec is not None:
            if twin and twin["blocked"]:
                what = "Same title as" if twin["exact"] else f"Too close ({round(twin['score'] * 100)}% alike) to"
                errs = [{"field": "title", "message": f"{what} row {twin['index'] + 1} of this batch - change the title."}]
                spec = None
            else:
                blocked = next((m for m in found if m.blocked), None)
                if blocked:
                    errs = [{"field": "title", "message": task_duplicates.block_message(blocked)}]
                    spec = None
        out.append((i, parsed, spec, errs))
    return out


async def _refuse_lookalike(db: AsyncSession, title: str, room_id: Optional[int],
                            exclude_task_id: Optional[int] = None) -> None:
    """Manual create / edit: the same 90% rule - a near-copy of a task in the
    same room is refused (field error on the title)."""
    blocked = next((m for m in await task_duplicates.find_matches(db, title, room_id, exclude_task_id)
                    if m.blocked), None)
    if blocked:
        raise SpecValidationError([{"field": "title", "message": task_duplicates.block_message(blocked)}])


@router.post("/bulk-import", response_model=TaskBulkImportResult, status_code=201)
async def bulk_import_tasks(
    payload: TaskBulkImportRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.bulk_create")),
    _rl=Depends(rate_limit("tasks_bulk_import", limit=20, window_sec=60)),
):
    """Sheet import or reviewed AI drafts. Every row goes through exactly
    the same rules as a manually-created task (task_key always
    auto-generated) and valid rows are auto-approved - no separate review
    step, since an admin is the one running it. Invalid rows are reported
    per index; valid ones are created together in one transaction (or,
    with all_or_nothing, only if every row is valid)."""
    ctx = await _RuleContext.load(db)
    checked = _check_rows(ctx, payload.rows)
    errors = [
        TaskImportRowError(
            row_index=i, error=errs[0]["message"], field=errs[0].get("field"), errors=errs,
        )
        for i, _p, spec, errs in checked if spec is None
    ]
    # AI drafts and sheet rows may never repeat a task (manual create only warns)
    if payload.source in ("ai", "sheet"):
        checked = await _refuse_ai_duplicates(db, checked)
        errors = [
            TaskImportRowError(
                row_index=i, error=errs[0]["message"], field=errs[0].get("field"), errors=errs,
            )
            for i, _p, spec, errs in checked if spec is None
        ]
    valid = [
        (spec, ctx.idx.key_prefix(spec.domain_id), parsed.source_row_id or str(i + 1))
        for i, parsed, spec, _e in checked if spec is not None
    ]
    if not valid or (payload.all_or_nothing and errors):
        return TaskBulkImportResult(created=[], errors=errors, generation_batch_id=None)

    batch_id = uuid4()
    created = await crud.bulk_create(
        db, valid, actor_id=current_user.user_id,
        generation_source=payload.source, batch_id=batch_id,
        source_sheet_name=payload.source_sheet_name,
    )
    note = "Generated with AI" if payload.source == "ai" else "Imported from sheet"
    await comment_crud.create_many(
        db,
        [TaskCommentCreate(task_id=t.task_id, kind="created", body=note) for t in created],
        author_id=current_user.user_id,
    )
    return TaskBulkImportResult(created=created, errors=errors, generation_batch_id=batch_id)


@router.get("/{task_id}", response_model=TaskResponse)
async def get_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.get")),
):
    row = await crud.get_by_id(db, task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return row


@router.get("/{task_id}/manifest")
async def get_task_manifest(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.get")),
):
    """The task as a PRD-style collection manifest (JSON), resolved to
    taxonomy codes - what a lab or sim pipeline consumes."""
    row = await crud.get_by_id(db, task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return build_manifest(row, await taxonomy_crud.get_index(db))


@router.post("", response_model=TaskResponse, status_code=201)
async def create_task(
    payload: TaskCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.create")),
):
    ctx = await _RuleContext.load(db)
    spec = ctx.validate(payload)
    await _refuse_lookalike(db, spec.title, spec.room_id)
    task = await crud.create(
        db, spec, actor_id=current_user.user_id, key_prefix=ctx.idx.key_prefix(spec.domain_id),
    )
    await comment_crud.create(
        db,
        TaskCommentCreate(task_id=task.task_id, kind="created", body=None),
        author_id=current_user.user_id,
    )
    return task


@router.patch("/{task_id}", response_model=TaskResponse)
async def update_task(
    task_id: int,
    payload: TaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.update")),
):
    await _assert_owns_or_privileged(db, task_id, current_user)
    task = await crud.get_raw(db, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    await _assert_not_completed(db, task_id)

    values = payload.model_dump(exclude_unset=True)
    spec_changes = {k: v for k, v in values.items() if k in SPEC_FIELDS}
    plain = {k: v for k, v in values.items() if k not in SPEC_FIELDS}

    spec = None
    if spec_changes:
        ctx = await _RuleContext.load(db)
        merged = _merge_spec(ctx, task, spec_changes)
        spec = ctx.validate(
            merged,
            allow_inactive=referenced_ids(task),
            keep_category_id=task.category_id,
            check_time=merged.estimated_time_minutes != task.estimated_time_minutes,
        )
    if spec is not None and task.replicated_from is None and (
            spec.title != task.title or spec.room_id != task.room_id):
        await _refuse_lookalike(db, spec.title, spec.room_id, exclude_task_id=task_id)
    row = await crud.update_task(db, task_id, current_user.user_id, spec=spec, **plain)
    if row is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return row


@router.delete("/{task_id}", status_code=204)
async def delete_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Single-task delete - only ever succeeds when the task has NO
    replicated copies (see soft_delete). A task with copies must go through
    POST /tasks/bulk-delete with every copy's id included alongside it."""
    task = await crud.get_by_id(db, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")

    is_super_admin = bool(current_user.role and current_user.role.name == "super_admin")
    blocked = await _check_task_deletable(db, task, current_user, is_super_admin)
    if blocked:
        raise HTTPException(status_code=403, detail=blocked.message)

    try:
        await crud.soft_delete(db, task_id, actor_id=current_user.user_id)
    except TaskError as e:
        raise HTTPException(status_code=409, detail=str(e))


@router.post("/bulk-delete", response_model=TaskBulkDeleteResult)
async def bulk_delete_tasks(
    payload: TaskBulkDeleteRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Delete several tasks at once - either an arbitrary multi-select from
    the table, or a task together with all of its replicated copies (the
    caller includes every copy's id in the same request). All-or-nothing:
    if ANY id in the batch can't be deleted (not owned, completed, or a
    task whose replicated copies weren't ALL included), nothing is
    deleted and every blocking id/reason comes back in `blocked` so the UI
    can explain exactly what to fix, rather than leaving a half-deleted
    family behind."""
    task_ids = payload.task_ids
    id_set = set(task_ids)
    is_super_admin = bool(current_user.role and current_user.role.name == "super_admin")
    codes = None if is_super_admin else await _user_permission_codes(db, current_user)

    blocked: list[TaskBulkDeleteBlockedItem] = []
    validated = []

    for task_id in task_ids:
        task = await crud.get_by_id(db, task_id)
        if task is None:
            blocked.append(TaskBulkDeleteBlockedItem(
                task_id=task_id, task_key=f"#{task_id}", reason="not_found",
                message=f"Task #{task_id} was not found.",
            ))
            continue

        item_blocked = await _check_task_deletable(db, task, current_user, is_super_admin, codes)
        if item_blocked:
            blocked.append(item_blocked)
            continue

        # Every replicated copy of a task in this batch must ALSO be in
        # this batch - otherwise this would silently orphan the copies
        # left behind (or, for a lone copy selected without its parent,
        # that's fine - only a PARENT's own copies need to all be included).
        child_ids = await crud.get_child_ids(db, task.task_id)
        missing = [cid for cid in child_ids if cid not in id_set]
        if missing:
            blocked.append(TaskBulkDeleteBlockedItem(
                task_id=task.task_id, task_key=task.task_key, reason="has_other_replications",
                message=(
                    f"{task.task_key} still has {len(missing)} replicated "
                    f"cop{'y' if len(missing) == 1 else 'ies'} not included in this delete."
                ),
            ))
            continue

        validated.append(task)

    if blocked:
        return TaskBulkDeleteResult(deleted_task_ids=[], blocked=blocked)

    deleted_task_ids = []
    for task in validated:
        await crud.soft_delete(db, task.task_id, actor_id=current_user.user_id, deleting_ids=id_set)
        deleted_task_ids.append(task.task_id)
    return TaskBulkDeleteResult(deleted_task_ids=deleted_task_ids, blocked=[])


@router.post("/{task_id}/status", response_model=TaskResponse)
async def change_status(
    task_id: int,
    change: TaskStatusChange,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.change_status")),
):
    existing = await crud.get_by_id(db, task_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    if existing.status == change.status:
        return existing
    updated = await crud.set_status(db, task_id, change.status, actor_id=current_user.user_id)
    await comment_crud.create(
        db,
        TaskCommentCreate(
            task_id=task_id,
            kind="status_change",
            body=change.comment,
            status_from=existing.status,
            status_to=change.status,
        ),
        author_id=current_user.user_id,
    )
    return updated


@router.get("/{task_id}/children", response_model=list[TaskChildSummary])
async def list_task_children(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.get")),
):
    """The replicated-copy list for a parent task - shown only inside the
    parent's detail view ("Show all copies"), never as rows in the main
    Tasks list. Each entry reports whether it currently has an active
    assignment (and to whom)."""
    return await crud.get_children(db, task_id)


@router.get("/{task_id}/family", response_model=TaskFamilyResponse)
async def get_task_family(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("tasks.get")),
):
    """Full replication group for a task - works whether task_id is the
    parent or one of its copies. Lets any assignee in the group see every
    sibling and who currently holds each one."""
    family = await crud.get_family(db, task_id)
    if family is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return family


@router.post("/{task_id}/replicate", response_model=TaskResponse, status_code=201)
async def replicate_task(
    task_id: int,
    payload: TaskReplicateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("tasks.replicate")),
):
    """Create exactly one copy of a ROOT task. Call again for another copy -
    there's no "how many copies" bulk option by design. A copy can never
    itself be the source of another replicate call.

    The copy inherits the parent's full spec; `description` is always new
    and any other spec field in the body overrides the parent's (e.g. a
    different operator profile or lighting for dataset diversity). The
    merged result is held to the same rules as any new task."""
    src = await crud.get_raw(db, task_id)
    if src is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    if src.replicated_from is not None:
        raise HTTPException(status_code=409, detail="Only the original task can be replicated, not one of its copies.")

    ctx = await _RuleContext.load(db)
    from app.schemas.task import REPLICA_LOCKED_FIELDS
    overrides = {k: v for k, v in payload.model_dump(exclude_unset=True).items()
                 if k in SPEC_FIELDS and k not in REPLICA_LOCKED_FIELDS}
    if not (overrides.get("description") or "").strip():
        overrides.pop("description", None)   # keep the original's
    merged = _merge_spec(ctx, src, overrides)
    spec = ctx.validate(
        merged,
        allow_inactive=referenced_ids(src),
        keep_category_id=src.category_id,
        check_time=merged.estimated_time_minutes != src.estimated_time_minutes,
    )
    try:
        clone = await crud.replicate(db, src, spec, current_user.user_id)
    except TaskError as e:
        raise HTTPException(status_code=409, detail=str(e))
    await comment_crud.create(
        db,
        TaskCommentCreate(task_id=clone.task_id, kind="created", body=f"Replicated from {task_id}"),
        author_id=current_user.user_id,
    )
    return clone


@router.get("/{task_id}/comments", response_model=list[TaskCommentResponse])
async def list_task_comments(
    task_id: int,
    skip: int = 0,
    limit: int = 100,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("task_comments.list")),
):
    return await comment_crud.list_for_task(db, task_id, skip=skip, limit=limit)


@router.post("/{task_id}/comments", response_model=TaskCommentResponse, status_code=201)
async def add_task_comment(
    task_id: int,
    payload: TaskCommentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("task_comments.create")),
):
    # path task_id is authoritative
    payload = payload.copy(update={"task_id": task_id})
    return await comment_crud.create(db, payload, author_id=current_user.user_id)
