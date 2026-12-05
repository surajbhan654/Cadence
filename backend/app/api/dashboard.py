import time

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.config import settings
from app.database import get_db
from app.core.permissions import require_permission
from app.models.user import User
from app.models.task import Task
from app.models.taxonomy import TaxonomyItem
from app.models.recorder_assignment import RecorderAssignment
from app.models.recording_log import RecordingLog
from app.schemas.dashboard import CountBy, DashboardSummary, QaDashboardSummary
from app.models.qa_feedback import QAFeedback
from datetime import datetime, timedelta, timezone

router = APIRouter()

# The summary is org-wide (identical for every admin) and several screens
# poll it, so it's computed at most once per TTL per process instead of
# running ~10 COUNT queries per request. 0 in tests, where a count has to
# be exact right after a write. (Per-process, like the taxonomy cache.)
_SUMMARY_TTL_SEC = 0 if settings.ENVIRONMENT == "test" else 5
_summary_cache: dict = {"at": 0.0, "value": None}


def invalidate_summary_cache() -> None:
    """Called after every successful write request (see main.py), so the
    cache only ever saves repeat reads - it never serves a stale count
    after a change."""
    _summary_cache["value"] = None

# Same definition as the Tasks page's "Total": live (not deleted) main tasks.
_LIVE_ROOT = (Task.is_active.is_(True), Task.replicated_from.is_(None))
# Work counts only for live assignments on live tasks.
_LIVE_WORK = (
    RecorderAssignment.is_active.is_(True),
    RecorderAssignment.task_id.in_(select(Task.task_id).where(Task.is_active.is_(True))),
)


async def _count_assignments(db: AsyncSession, *statuses: str) -> int:
    return (await db.execute(
        select(func.count(RecorderAssignment.recorder_assignment_id))
        .where(RecorderAssignment.status.in_(statuses), *_LIVE_WORK)
    )).scalar_one()


async def _breakdown(db: AsyncSession, column) -> list[CountBy]:
    """Live main tasks grouped by one taxonomy column, largest first."""
    rows = (await db.execute(
        select(TaxonomyItem.item_id, TaxonomyItem.code, func.count(Task.task_id))
        .join(Task, column == TaxonomyItem.item_id)
        .where(*_LIVE_ROOT)
        .group_by(TaxonomyItem.item_id, TaxonomyItem.code)
        .order_by(func.count(Task.task_id).desc(), TaxonomyItem.code)
    )).all()
    return [CountBy(key=code, item_id=item_id, count=n) for item_id, code, n in rows]


@router.get("/qa-summary", response_model=QaDashboardSummary)
async def get_qa_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("recordings.review")),
):
    """The signed-in reviewer's own queue and review stats - recordings
    routed to them (assigned_qa_id) and the feedback they gave."""
    me = current_user.user_id
    now = datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_ago, month_ago = now - timedelta(days=7), now - timedelta(days=30)
    mine = (RecordingLog.assigned_qa_id == me, RecordingLog.is_active.is_(True),
            RecordingLog.assignment_id.in_(select(RecorderAssignment.recorder_assignment_id).where(*_LIVE_WORK)))

    waiting, oldest = (await db.execute(
        select(func.count(RecordingLog.recording_log_id),
               func.min(func.coalesce(RecordingLog.ended_at, RecordingLog.created_at)))
        .where(RecordingLog.status == "pending_review", *mine)
    )).one()

    # Only reviews of live work - a deleted task's recordings drop out, same as the queue above.
    live_recordings = select(RecordingLog.recording_log_id).where(
        RecordingLog.is_active.is_(True),
        RecordingLog.assignment_id.in_(select(RecorderAssignment.recorder_assignment_id).where(*_LIVE_WORK)),
    )
    my_feedback = (QAFeedback.qa_user_id == me, QAFeedback.is_active.is_(True),
                   QAFeedback.recording_log_id.in_(live_recordings))
    reviewed_today = (await db.execute(
        select(func.count(func.distinct(QAFeedback.recording_log_id))).where(*my_feedback, QAFeedback.created_at >= day_start)
    )).scalar_one()
    reviewed_7d = (await db.execute(
        select(func.count(func.distinct(QAFeedback.recording_log_id))).where(*my_feedback, QAFeedback.created_at >= week_ago)
    )).scalar_one()

    decided = dict((await db.execute(
        select(RecordingLog.status, func.count(RecordingLog.recording_log_id))
        .where(*mine, RecordingLog.status.in_(["approved", "rework_needed", "rejected"]),
               RecordingLog.updated_at >= month_ago)
        .group_by(RecordingLog.status)
    )).all())
    approved, rework, rejected = decided.get("approved", 0), decided.get("rework_needed", 0), decided.get("rejected", 0)
    total = approved + rework + rejected

    avg_score, avg_turn = (await db.execute(
        select(func.avg(QAFeedback.pass_rate),
               func.avg(func.extract("epoch", QAFeedback.created_at - RecordingLog.ended_at)))
        .join(RecordingLog, RecordingLog.recording_log_id == QAFeedback.recording_log_id)
        .where(*my_feedback, QAFeedback.created_at >= month_ago)
    )).one()

    return QaDashboardSummary(
        awaiting_review=waiting,
        oldest_waiting_minutes=int((now - oldest).total_seconds() // 60) if oldest else None,
        reviewed_today=reviewed_today,
        reviewed_7d=reviewed_7d,
        approved_30d=approved, rework_30d=rework, rejected_30d=rejected,
        approval_rate_30d=round(approved * 100 / total) if total else None,
        avg_score_30d=round(float(avg_score)) if avg_score is not None else None,
        avg_turnaround_minutes_30d=max(0, round(float(avg_turn) / 60)) if avg_turn is not None else None,
    )


@router.get("/summary", response_model=DashboardSummary)
async def get_dashboard_summary(
    db: AsyncSession = Depends(get_db),
    # assignments.list is admin/super_admin only by default (see
    # DEFAULT_ROLE_PERMISSIONS) - recorder/QA dashboards stay scoped to
    # their own work via /assignments/mine and /recordings/mine instead.
    _: User = Depends(require_permission("assignments.list")),
):
    """Org-wide counts across every user, for the admin/super_admin
    dashboard: workflow KPIs plus catalogue breakdowns."""
    now = time.monotonic()
    if _summary_cache["value"] is not None and now - _summary_cache["at"] < _SUMMARY_TTL_SEC:
        return _summary_cache["value"]
    value = await _compute_summary(db)
    _summary_cache.update(at=now, value=value)
    return value


async def _compute_summary(db: AsyncSession) -> DashboardSummary:
    total_tasks = (await db.execute(select(func.count(Task.task_id)).where(*_LIVE_ROOT))).scalar_one()
    total_copies = (await db.execute(
        select(func.count(Task.task_id)).where(Task.is_active.is_(True), Task.replicated_from.is_not(None))
    )).scalar_one()

    rework_needed = (await db.execute(
        select(func.count(RecordingLog.recording_log_id))
        .join(RecorderAssignment, RecorderAssignment.recorder_assignment_id == RecordingLog.assignment_id)
        .where(RecordingLog.status == "rework_needed", RecordingLog.is_active.is_(True), *_LIVE_WORK)
    )).scalar_one()

    source_rows = (await db.execute(
        select(Task.generation_source, func.count(Task.task_id))
        .where(*_LIVE_ROOT)
        .group_by(Task.generation_source)
    )).all()
    by_source_map = {src: n for src, n in source_rows}

    return DashboardSummary(
        total_tasks=total_tasks,
        total_copies=total_copies,
        open_assignments=await _count_assignments(db, "assigned", "in_progress"),
        awaiting_qa=await _count_assignments(db, "submitted", "qa_review_pending"),
        completed=await _count_assignments(db, "completed"),
        rejected=await _count_assignments(db, "rejected"),
        rework_needed=rework_needed,
        by_domain=await _breakdown(db, Task.domain_id),
        by_agent=await _breakdown(db, Task.agent_type_id),
        # Always all three, in a fixed order, so the chart never reshuffles.
        by_source=[CountBy(key=k, count=by_source_map.get(k, 0)) for k in ("manual", "sheet", "ai")],
    )
