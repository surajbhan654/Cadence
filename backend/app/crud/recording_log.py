from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update, func
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Optional

from app.models.recording_log import RecordingLog
from app.models.recorder_assignment import RecorderAssignment
from app.models.task import Task
from app.models.qa_feedback import QAFeedback
from app.models.recording_attempt import RecordingAttempt
from app.models.user import User
from app.models.role import Role
from app.schemas.recording_log import RecordingLogCreate, RecordingLogUpdate


async def _annotate(rows: list[RecordingLog], db: AsyncSession) -> None:
    """Attach the computed, non-column fields RecordingLogResponse expects:
    task/estimated-time (via the assignment), recorder/assigned-QA names,
    and the latest QA feedback (if any). Batched into a couple of grouped
    queries rather than N+1 per row."""
    if not rows:
        return

    assignment_ids = [r.assignment_id for r in rows]
    assignment_rows = (await db.execute(
        select(RecorderAssignment.recorder_assignment_id, Task.task_id, Task.task_key, Task.title, Task.estimated_time_minutes,
               Task.agent_type_id, Task.domain_id, Task.room_id)
        .join(Task, Task.task_id == RecorderAssignment.task_id)
        .where(RecorderAssignment.recorder_assignment_id.in_(assignment_ids))
    )).all()
    task_by_assignment = {
        aid: {"task_id": tid, "task_key": key, "task_title": title, "estimated_time_minutes": mins,
              "task_agent_type_id": agent, "task_domain_id": domain, "task_room_id": room}
        for aid, tid, key, title, mins, agent, domain, room in assignment_rows
    }

    recording_ids = [r.recording_log_id for r in rows]
    feedback_rows = (await db.execute(
        select(QAFeedback)
        .where(QAFeedback.recording_log_id.in_(recording_ids), QAFeedback.is_active.is_(True))
        .order_by(QAFeedback.created_at.desc())
    )).scalars().all()
    feedbacks_by_recording: dict[int, list[QAFeedback]] = {}   # newest first
    for f in feedback_rows:
        feedbacks_by_recording.setdefault(f.recording_log_id, []).append(f)

    # Earlier attempts (sent back for rework), each with the feedback it got.
    attempt_rows = list((await db.execute(
        select(RecordingAttempt)
        .where(RecordingAttempt.recording_log_id.in_(recording_ids))
        .order_by(RecordingAttempt.recording_log_id, RecordingAttempt.attempt_no)
    )).scalars().all())
    feedback_by_id = {f.qa_feedback_id: f for f in feedback_rows}
    attempts_by_recording: dict[int, list[RecordingAttempt]] = {}
    for a in attempt_rows:
        a.feedback = feedback_by_id.get(a.qa_feedback_id)
        attempts_by_recording.setdefault(a.recording_log_id, []).append(a)

    # recorder, assigned reviewer, and whoever actually wrote the feedback
    # (an admin may review a recording that was routed to someone else)
    user_ids = ({r.recorder_id for r in rows} | {r.assigned_qa_id for r in rows if r.assigned_qa_id}
                | {f.qa_user_id for f in feedback_rows}
                | {a.assigned_qa_id for a in attempt_rows if a.assigned_qa_id})
    name_by_id: dict[int, str] = {}
    if user_ids:
        name_rows = (await db.execute(
            select(User.user_id, User.name).where(User.user_id.in_(user_ids))
        )).all()
        name_by_id = {uid: name for uid, name in name_rows}
    for f in feedback_rows:
        f.qa_user_name = name_by_id.get(f.qa_user_id)
    for a in attempt_rows:
        a.assigned_qa_name = name_by_id.get(a.assigned_qa_id) if a.assigned_qa_id else None

    for r in rows:
        task_info = task_by_assignment.get(r.assignment_id, {})
        r.task_id = task_info.get("task_id")
        r.task_key = task_info.get("task_key")
        r.task_title = task_info.get("task_title")
        r.estimated_time_minutes = task_info.get("estimated_time_minutes")
        r.task_agent_type_id = task_info.get("task_agent_type_id")
        r.task_domain_id = task_info.get("task_domain_id")
        r.task_room_id = task_info.get("task_room_id")
        r.recorder_name = name_by_id.get(r.recorder_id)
        r.assigned_qa_name = name_by_id.get(r.assigned_qa_id) if r.assigned_qa_id else None
        _split_attempts(r, attempts_by_recording.get(r.recording_log_id, []),
                        feedbacks_by_recording.get(r.recording_log_id, []), name_by_id)


def _split_attempts(r, kept, feedbacks, name_by_id) -> None:
    """Which feedback belongs to the attempt on screen, and which to earlier
    attempts. Waiting for review (or being recorded) means the live attempt
    has no feedback yet - anything older is history: either a kept attempt
    (recording_attempts) or, for reworks from before attempts were kept, a
    plain earlier review shown as its own attempt."""
    archived = {a.qa_feedback_id for a in kept}
    decided = r.status in ("approved", "rejected", "rework_needed")
    loose = [f for f in feedbacks if f.qa_feedback_id not in archived]   # newest first
    current = loose[0] if decided and loose else None
    older = [f for f in loose if f is not current]
    items = [SimpleNamespace(
        started_at=a.started_at, ended_at=a.ended_at, actual_time_minutes=a.actual_time_minutes,
        comment=a.comment, assigned_qa_id=a.assigned_qa_id, assigned_qa_name=getattr(a, "assigned_qa_name", None),
        outcome=a.outcome, feedback=a.feedback, _when=a.ended_at or a.created_at) for a in kept]
    items += [SimpleNamespace(
        started_at=None, ended_at=None, actual_time_minutes=None, comment=None,
        assigned_qa_id=f.qa_user_id, assigned_qa_name=name_by_id.get(f.qa_user_id),
        outcome="rework_needed" if f.is_rework_required else "reviewed", feedback=f,
        _when=f.created_at) for f in older]
    items.sort(key=lambda x: x._when)
    for i, x in enumerate(items, 1):
        x.attempt_no = i
    r.attempts = items
    # while it's being reworked the recorder still sees what to fix
    if current is None and r.status == "rework_needed" and kept and kept[-1].feedback is not None:
        current = kept[-1].feedback
    r.latest_feedback = current


async def get_by_id(db: AsyncSession, recording_log_id: int) -> Optional[RecordingLog]:
    res = await db.execute(
        select(RecordingLog).where(RecordingLog.recording_log_id == recording_log_id)
    )
    row = res.scalar_one_or_none()
    if row is not None:
        await _annotate([row], db)
    return row


async def get_by_assignment(db: AsyncSession, assignment_id: int) -> Optional[RecordingLog]:
    res = await db.execute(
        select(RecordingLog).where(RecordingLog.assignment_id == assignment_id)
    )
    return res.scalar_one_or_none()


async def list_logs(
    db: AsyncSession,
    skip: int = 0,
    limit: int = 50,
    recorder_id: Optional[int] = None,
    assigned_qa_id: Optional[int] = None,
    status: Optional[str] = None,
    exclude_status: Optional[str] = None,
    is_active: Optional[bool] = None,
) -> list[RecordingLog]:
    q = select(RecordingLog)
    if recorder_id is not None:
        q = q.where(RecordingLog.recorder_id == recorder_id)
    if assigned_qa_id is not None:
        q = q.where(RecordingLog.assigned_qa_id == assigned_qa_id)
    if status is not None:
        q = q.where(RecordingLog.status == status)
    if exclude_status is not None:
        q = q.where(RecordingLog.status != exclude_status)
    # Defaults to active-only, same reasoning as crud/task.py::list_tasks.
    q = q.where(RecordingLog.is_active == (is_active if is_active is not None else True))
    # Recordings of a deleted task aren't shown anywhere.
    q = q.where(RecordingLog.assignment_id.in_(
        select(RecorderAssignment.recorder_assignment_id)
        .join(Task, Task.task_id == RecorderAssignment.task_id)
        .where(Task.is_active.is_(True))
    ))
    q = q.order_by(RecordingLog.recorded_at.desc()).offset(skip).limit(limit)
    rows = list((await db.execute(q)).scalars().all())
    await _annotate(rows, db)
    return rows


async def archive_for_rework(db: AsyncSession, recording_log_id: int) -> None:
    """QA sent this back: copy the finished attempt (with the feedback it got)
    into recording_attempts, then restart the live row - new timer, no
    duration / comment yet - for the resubmission. Not committed here."""
    row = await get_by_id(db, recording_log_id)
    if row is None:
        return
    n = (await db.execute(
        select(func.count()).select_from(RecordingAttempt)
        .where(RecordingAttempt.recording_log_id == recording_log_id)
    )).scalar_one()
    fb = (await db.execute(
        select(QAFeedback.qa_feedback_id)
        .where(QAFeedback.recording_log_id == recording_log_id, QAFeedback.is_active.is_(True))
        .order_by(QAFeedback.created_at.desc()).limit(1)
    )).scalar_one_or_none()
    db.add(RecordingAttempt(
        recording_log_id=recording_log_id, attempt_no=n + 1,
        started_at=row.started_at, ended_at=row.ended_at,
        actual_time_minutes=row.actual_time_minutes, comment=row.comment,
        assigned_qa_id=row.assigned_qa_id, outcome="rework_needed", qa_feedback_id=fb,
    ))
    await db.execute(
        update(RecordingLog).where(RecordingLog.recording_log_id == recording_log_id)
        .values(started_at=datetime.now(timezone.utc), ended_at=None,
                actual_time_minutes=None, comment=None, video_url=None)
    )


async def start(
    db: AsyncSession, assignment_id: int, recorder_id: int, actor_id: int
) -> RecordingLog:
    """Begin timing a recording session - stamps started_at now; everything
    else (actual_time_minutes, assigned_qa_id, status='pending_review') is
    filled in later by `complete()` when the recorder submits for review."""
    row = RecordingLog(
        assignment_id=assignment_id,
        recorder_id=recorder_id,
        status="in_progress",
        started_at=datetime.now(timezone.utc),
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return await get_by_id(db, row.recording_log_id)


async def complete(
    db: AsyncSession, recording_log_id: int, payload: RecordingLogCreate, actor_id: int
) -> RecordingLog:
    """Finish a session that was started via `start()` - stamps ended_at,
    and computes actual_time_minutes from the real elapsed time unless the
    caller explicitly overrides it."""
    existing = await get_by_id(db, recording_log_id)
    ended_at = datetime.now(timezone.utc)
    computed_minutes = payload.actual_time_minutes
    if computed_minutes is None and existing and existing.started_at:
        elapsed = ended_at - existing.started_at
        computed_minutes = max(0, round(elapsed.total_seconds() / 60))
    await db.execute(
        update(RecordingLog)
        .where(RecordingLog.recording_log_id == recording_log_id)
        .values(
            ended_at=ended_at,
            actual_time_minutes=computed_minutes,
            comment=payload.comment,
            video_url=payload.video_url,
            assigned_qa_id=payload.assigned_qa_id,
            status="pending_review",
            updated_by=actor_id,
        )
    )
    await db.commit()
    return await get_by_id(db, recording_log_id)


async def create(
    db: AsyncSession, payload: RecordingLogCreate, recorder_id: int, actor_id: int
) -> RecordingLog:
    """Submit a recording that never went through Start (manual total-time
    entry) - kept for back-compat with any caller that skips the timer."""
    row = RecordingLog(
        assignment_id=payload.assignment_id,
        actual_time_minutes=payload.actual_time_minutes,
        comment=payload.comment,
        video_url=payload.video_url,
        assigned_qa_id=payload.assigned_qa_id,
        recorder_id=recorder_id,
        status="pending_review",
        ended_at=datetime.now(timezone.utc),  # submitted now
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return await get_by_id(db, row.recording_log_id)


async def update_log(
    db: AsyncSession, recording_log_id: int, payload: RecordingLogUpdate, actor_id: int
) -> Optional[RecordingLog]:
    values = payload.dict(exclude_unset=True)
    if values:
        values["updated_by"] = actor_id
        await db.execute(
            update(RecordingLog)
            .where(RecordingLog.recording_log_id == recording_log_id)
            .values(**values)
        )
        await db.commit()
    return await get_by_id(db, recording_log_id)
