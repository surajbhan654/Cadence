"""
Change history. record() only adds the row to the caller's session, so it
is written in the same transaction as the change itself: both are saved or
neither is. Nothing is written when nothing actually changed.
"""

from __future__ import annotations

from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit_log import AuditLog
from app.models.user import User


def diff(before: dict, after: dict) -> tuple[dict, dict]:
    """Only the keys whose value changed, as (before, after)."""
    keys = [k for k in after if before.get(k) != after.get(k)]
    return {k: before.get(k) for k in keys}, {k: after.get(k) for k in keys}


async def record(
    db: AsyncSession,
    *,
    area: str,
    action: str,
    target_type: str,
    target_label: str,
    summary: str,
    actor_id: Optional[int],
    before: Any = None,
    after: Any = None,
) -> None:
    if action in ("edited", "updated") and before == after:
        return
    name = None
    if actor_id is not None:
        name = (await db.execute(select(User.name).where(User.user_id == actor_id))).scalar_one_or_none()
    db.add(AuditLog(
        area=area, action=action, target_type=target_type, target_label=target_label[:255],
        summary=summary, before=before, after=after, changed_by=actor_id, changed_by_name=name,
    ))
