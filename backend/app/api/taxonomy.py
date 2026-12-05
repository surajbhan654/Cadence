from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_current_active_user
from app.core.permissions import require_permission
from app.crud import taxonomy as crud
from app.database import get_db
from app.models.audit_log import AuditLog
from app.models.user import User
from app.schemas.taxonomy import (
    AuditEntryOut,
    AuditPerson,
    SetApplicabilityRequest,
    SetLinksRequest,
    SetSkillRequirementsRequest,
    TaskTimeLimits,
    TaxonomyBundle,
    TaxonomyItemCreate,
    TaxonomyItemOut,
    TaxonomyItemUpdate,
)

router = APIRouter()

MANAGE = "taxonomy.manage"


@router.get("", response_model=TaxonomyBundle)
async def get_taxonomy(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_active_user),
):
    """Everything a task form, sheet template or generator needs, in one
    payload. Any signed-in user may read it (recorders can create tasks
    too). Served from an in-process cache with an ETag, so a client that
    already has the current version gets an empty 304."""
    bundle = await crud.get_bundle(db)
    etag = f'"{bundle.version}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    response.headers.update(headers)
    return bundle


@router.post("/items", response_model=TaxonomyItemOut, status_code=201)
async def create_item(
    payload: TaxonomyItemCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    return await crud.create_item(db, payload, actor_id=user.user_id)


@router.patch("/items/{item_id}", response_model=TaxonomyItemOut)
async def update_item(
    item_id: int,
    payload: TaxonomyItemUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    return await crud.update_item(db, item_id, payload, actor_id=user.user_id)


@router.delete("/items/{item_id}", status_code=204)
async def delete_item(
    item_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    """Permanently delete an unused value (409 if any task / user uses it -
    then it can only be switched off)."""
    await crud.delete_item(db, item_id, actor_id=user.user_id)


@router.put("/links", status_code=204)
async def set_links(
    payload: SetLinksRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    await crud.set_links(db, payload, actor_id=user.user_id)


@router.put("/applicability/{kind}", status_code=204)
async def set_applicability(
    kind: str,
    payload: SetApplicabilityRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    await crud.set_applicability(db, kind, payload.target_ids, actor_id=user.user_id)


@router.put("/skill-requirements", status_code=204)
async def set_skill_requirements(
    payload: SetSkillRequirementsRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    await crud.set_skill_requirements(
        db, payload.collection_type_id, payload.agent_type_id, payload.skill_ids, actor_id=user.user_id
    )


@router.put("/task-time", response_model=TaskTimeLimits)
async def set_task_time(
    payload: TaskTimeLimits,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(require_permission(MANAGE)),
):
    """Estimated-time bounds for every task. Same permission as the rest of
    the taxonomy (admins and super admins)."""
    return await crud.set_task_time_limits(db, payload, actor_id=user.user_id)


# ---------------------------------------------------------------------------
# History - read only. Rows are written by the crud layer in the same
# transaction as each change; the table itself refuses UPDATE / DELETE.
# ---------------------------------------------------------------------------

HISTORY_ACTIONS = Literal["added", "edited", "removed", "restored", "deleted", "updated"]


@router.get("/history", response_model=list[AuditEntryOut])
async def taxonomy_history(
    response: Response,
    action: Optional[HISTORY_ACTIONS] = None,
    target_type: Optional[str] = Query(None, max_length=60),
    changed_by: Optional[int] = Query(None, ge=1),
    since: Optional[datetime] = None,
    until: Optional[datetime] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission(MANAGE)),
):
    """Every Task Taxonomy change, newest first: who, what, when and the
    before / after values. Total match count in X-Total-Count."""
    conds = [AuditLog.area == "taxonomy"]
    if action:
        conds.append(AuditLog.action == action)
    if target_type:
        conds.append(AuditLog.target_type == target_type)
    if changed_by:
        conds.append(AuditLog.changed_by == changed_by)
    if since:
        conds.append(AuditLog.changed_at >= since)
    if until:
        conds.append(AuditLog.changed_at < until)
    total = (await db.execute(select(func.count()).select_from(AuditLog).where(*conds))).scalar_one()
    rows = (await db.execute(
        select(AuditLog).where(*conds).order_by(AuditLog.audit_id.desc())  # write order
        .offset(skip).limit(limit)
    )).scalars().all()
    response.headers["X-Total-Count"] = str(total)
    return rows


@router.get("/history/people", response_model=list[AuditPerson])
async def taxonomy_history_people(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission(MANAGE)),
):
    """Who has changed the taxonomy (for the History filter)."""
    rows = (await db.execute(
        select(AuditLog.changed_by, func.max(AuditLog.changed_by_name))
        .where(AuditLog.area == "taxonomy", AuditLog.changed_by.isnot(None))
        .group_by(AuditLog.changed_by)
    )).all()
    return sorted((AuditPerson(user_id=uid, name=name or f"User #{uid}") for uid, name in rows),
                  key=lambda p: p.name.lower())
