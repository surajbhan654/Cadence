"""QA Assignment page: how submitted recordings are sent to QA reviewers
(crud/qa_routing.py), and each reviewer's waiting workload."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_permission
from app.crud import qa_routing as crud
from app.crud.qa_routing import QaRouting
from app.database import get_db
from app.models.user import User

router = APIRouter()


class ReviewerRow(BaseModel):
    user_id: int
    name: str
    role: str
    waiting: int  # recordings sent to them, not reviewed yet


class ReviewerPage(BaseModel):
    items: list[ReviewerRow]
    total: int
    max_waiting: int  # one bar scale for every page


@router.get("", response_model=QaRouting)
async def get_routing(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("qa_routing.manage")),
):
    return await crud.get_settings(db)


@router.put("", response_model=QaRouting)
async def save_routing(
    payload: QaRouting,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("qa_routing.manage")),
):
    if payload.method == "by_person":
        if not payload.reviewer_ids:
            raise HTTPException(status_code=422, detail="Pick at least one reviewer.")
        allowed = {r["user_id"] for r in await crud.reviewers(db, payload.include_admins)}
        if any(rid not in allowed for rid in payload.reviewer_ids):
            raise HTTPException(status_code=422, detail="Some of the picked people can't review recordings.")
        payload = payload.model_copy(update={"reviewer_ids": list(dict.fromkeys(payload.reviewer_ids))})
    else:
        payload = payload.model_copy(update={"reviewer_ids": []})
    return await crud.save_settings(db, payload, actor_id=current_user.user_id)


@router.get("/reviewers", response_model=ReviewerPage)
async def list_reviewers(
    include_admins: bool = False,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    search: Optional[str] = Query(None, max_length=100),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("qa_routing.manage")),
):
    """Everyone who can be sent reviews, least busy first - for picking
    reviewers (By person) and the workload view."""
    rows = await crud.reviewers(db, include_admins)
    max_waiting = max((r["waiting"] for r in rows), default=0)
    if search and search.strip():
        q = search.strip().lower()
        rows = [r for r in rows if q in r["name"].lower()]
    return ReviewerPage(items=rows[skip:skip + limit], total=len(rows), max_waiting=max_waiting)
