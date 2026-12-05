"""
How many live tasks use each taxonomy value and each category - the input
for "AI suggestion" to prefer what has the fewest tasks (balanced coverage).

Only counts leave this module: no task text, keys or people. Two grouped
queries (indexed columns + task_attributes), cached process-wide for a short
time so repeated clicks don't touch the database at all.
"""

from __future__ import annotations

import time
from typing import Optional

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

CACHE_SECONDS = 60
_cache: dict = {"at": 0.0, "data": None}


def reset_cache() -> None:
    """Test helper / call after bulk changes if exact numbers matter."""
    _cache["at"], _cache["data"] = 0.0, None


async def coverage(db: AsyncSession) -> dict:
    now = time.monotonic()
    if _cache["data"] is not None and now - _cache["at"] < CACHE_SECONDS:
        return _cache["data"]

    # every live task (main tasks and their copies - each copy is recorded too)
    columns = (await db.execute(text("""
        SELECT item_id, count(*) AS n FROM (
            SELECT agent_type_id AS item_id FROM tasks WHERE is_active
            UNION ALL SELECT domain_id FROM tasks WHERE is_active
            UNION ALL SELECT room_id FROM tasks WHERE is_active
            UNION ALL SELECT operational_focus_id FROM tasks WHERE is_active
        ) v
        WHERE item_id IS NOT NULL
        GROUP BY item_id
    """))).all()
    attributes = (await db.execute(text("""
        SELECT a.item_id, count(DISTINCT a.task_id) AS n
        FROM task_attributes a
        JOIN tasks t ON t.task_id = a.task_id AND t.is_active
        WHERE a.kind <> 'skill'
        GROUP BY a.item_id
    """))).all()
    categories = (await db.execute(text("""
        SELECT category_id, count(*) AS n FROM tasks WHERE is_active GROUP BY category_id
    """))).all()
    total: Optional[int] = (await db.execute(text("SELECT count(*) FROM tasks WHERE is_active"))).scalar()

    items: dict[str, int] = {}
    for item_id, n in list(columns) + list(attributes):
        items[str(item_id)] = items.get(str(item_id), 0) + int(n)
    data = {
        "items": items,
        "categories": {str(cid): int(n) for cid, n in categories},
        "total": int(total or 0),
        "cached_for_seconds": CACHE_SECONDS,
    }
    _cache["at"], _cache["data"] = now, data
    return data
