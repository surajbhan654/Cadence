"""
How a submitted recording picks its QA reviewer - set by an admin on the
QA Assignment page (qa_routing.manage), stored in app_settings.

  balanced     whoever has the fewest recordings waiting; ties at random (default)
  random       anyone in the pool
  round_robin  each reviewer in turn (the last one picked is remembered)
  by_person    only the reviewers the admin picked, least busy first

The pool is every active QA user, plus admins who may use the QA view when
`include_admins` is on. A rework never comes here - it goes back to the
reviewer who asked for it (api/recording_logs.py).
"""

from __future__ import annotations

import random
from typing import Literal, Optional

from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.permission import Permission, RolePermission
from app.models.recording_log import RecordingLog
from app.models.role import Role
from app.models.taxonomy import AppSetting
from app.models.user import User

SETTING_KEY = "qa.routing"


class QaRouting(BaseModel):
    method: Literal["balanced", "random", "round_robin", "by_person"] = "balanced"
    include_admins: bool = False
    reviewer_ids: list[int] = Field(default_factory=list, max_length=200)  # by_person


async def get_settings(db: AsyncSession) -> QaRouting:
    row = await db.get(AppSetting, SETTING_KEY)
    if row is None:
        return QaRouting()
    return QaRouting(**{k: v for k, v in row.value.items() if k in QaRouting.model_fields})


async def _store(db: AsyncSession, value: dict, actor_id: Optional[int]) -> None:
    stmt = pg_insert(AppSetting).values(key=SETTING_KEY, value=value, updated_by=actor_id)
    stmt = stmt.on_conflict_do_update(
        index_elements=[AppSetting.key],
        set_=dict(value=stmt.excluded.value, updated_by=actor_id, updated_at=func.now()),
    )
    await db.execute(stmt)


async def save_settings(db: AsyncSession, cfg: QaRouting, actor_id: int) -> QaRouting:
    row = await db.get(AppSetting, SETTING_KEY)
    last = (row.value or {}).get("last_id") if row else None  # keep the round-robin turn
    await _store(db, {**cfg.model_dump(), "last_id": last}, actor_id)
    await db.commit()
    return cfg


def _waiting():
    """Recordings waiting for each reviewer (correlated to User)."""
    return (
        select(func.count(RecordingLog.recording_log_id))
        .where(RecordingLog.assigned_qa_id == User.user_id,
               RecordingLog.status == "pending_review", RecordingLog.is_active.is_(True))
        .correlate(User)
        .scalar_subquery()
    )


async def _admin_reviewer_role_ids(db: AsyncSession) -> list[int]:
    """Admin roles that may use the QA view (qa_mode.use) - only those can review."""
    return list((await db.execute(
        select(Role.role_id)
        .join(RolePermission, RolePermission.role_id == Role.role_id)
        .join(Permission, Permission.permission_id == RolePermission.permission_id)
        .where(Role.name.in_(["admin", "super_admin"]), Permission.code == "qa_mode.use",
               RolePermission.is_active.is_(True), Permission.is_active.is_(True))
    )).scalars().all())


async def _pool_filter(db: AsyncSession, include_admins: bool):
    qa_role = select(Role.role_id).where(Role.name == "qa").scalar_subquery()
    if not include_admins:
        return User.role_id == qa_role
    return User.role_id.in_([*(await _admin_reviewer_role_ids(db)), qa_role])


async def reviewers(db: AsyncSession, include_admins: bool) -> list[dict]:
    """Everyone who can be sent reviews, with what's waiting for them -
    least busy first (the QA Assignment page's people list and workload)."""
    rows = (await db.execute(
        select(User.user_id, User.name, Role.name, _waiting().label("waiting"))
        .join(Role, Role.role_id == User.role_id)
        .where(await _pool_filter(db, include_admins), User.is_active.is_(True), User.is_approved.is_(True))
    )).all()
    out = [{"user_id": uid, "name": name, "role": str(getattr(role, "value", role)), "waiting": waiting}
           for uid, name, role, waiting in rows]
    out.sort(key=lambda r: (r["waiting"], r["name"].lower()))
    return out


async def pick_reviewer(db: AsyncSession) -> Optional[User]:
    """The reviewer for a new submission, by the saved setting."""
    cfg = await get_settings(db)
    conds = [await _pool_filter(db, cfg.include_admins), User.is_active.is_(True), User.is_approved.is_(True)]
    if cfg.method == "by_person":
        picked = list((await db.execute(
            select(User.user_id).where(User.user_id.in_(cfg.reviewer_ids or [-1]), *conds)
        )).scalars().all())
        # none of the picked people can review any more -> everyone in the pool
        if picked:
            conds.append(User.user_id.in_(picked))

    base = select(User).join(Role, Role.role_id == User.role_id).where(*conds)
    if cfg.method == "random":
        people = list((await db.execute(base)).scalars().all())
        return random.choice(people) if people else None
    if cfg.method == "round_robin":
        people = list((await db.execute(base.order_by(User.user_id))).scalars().all())
        if not people:
            return None
        row = await db.get(AppSetting, SETTING_KEY)
        last = (row.value or {}).get("last_id") if row else None
        nxt = next((u for u in people if last is not None and u.user_id > last), people[0])
        await _store(db, {**cfg.model_dump(), "last_id": nxt.user_id}, row.updated_by if row else None)
        return nxt
    # balanced (and by_person): fewest waiting, ties at random
    return (await db.execute(base.order_by(_waiting().asc(), func.random()).limit(1))).scalar_one_or_none()
