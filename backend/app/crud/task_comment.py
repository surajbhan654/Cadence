from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.task_comment import TaskComment
from app.schemas.task_comment import TaskCommentCreate


async def list_for_task(
    db: AsyncSession, task_id: int, skip: int = 0, limit: int = 100
) -> list[TaskComment]:
    q = (
        select(TaskComment)
        .where(TaskComment.task_id == task_id)
        .order_by(TaskComment.created_at.asc())
        .offset(skip)
        .limit(limit)
    )
    return list((await db.execute(q)).scalars().all())


async def create(
    db: AsyncSession, payload: TaskCommentCreate, author_id: int
) -> TaskComment:
    row = TaskComment(
        task_id=payload.task_id,
        author_id=author_id,
        kind=payload.kind,
        body=payload.body,
        status_from=payload.status_from,
        status_to=payload.status_to,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row


async def create_many(
    db: AsyncSession, payloads: list[TaskCommentCreate], author_id: int
) -> None:
    """Same as create() for a whole batch (e.g. a 500-row import) in one
    commit instead of one per task."""
    if not payloads:
        return
    db.add_all([
        TaskComment(
            task_id=p.task_id,
            author_id=author_id,
            kind=p.kind,
            body=p.body,
            status_from=p.status_from,
            status_to=p.status_to,
        )
        for p in payloads
    ])
    await db.commit()
