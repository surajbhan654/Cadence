from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from typing import Optional, Literal

from app.database import get_db
from app.core.deps import get_current_active_user
from app.core.permissions import require_permission, _user_permission_codes  # type: ignore
from app.models.user import User
from app.models.task import Task
from app.models.recorder_assignment import RecorderAssignment
from app.schemas.recording_log import (
    RecordingLogCreate,
    RecordingLogUpdate,
    RecordingLogStart,
    RecordingLogResponse,
)
from app.schemas.recorder_assignment import RecorderAssignmentUpdate
from app.crud import recording_log as crud
from app.crud import recorder_assignment as assignment_crud
from app.crud import qa_routing

router = APIRouter()

# A recorder works on at most this many tasks at once (rework counts - it is
# back in progress). Starting another is refused until one is sent for review.
MAX_IN_PROGRESS = 3


async def _in_progress_count(db: AsyncSession, recorder_id: int) -> int:
    return (await db.execute(
        select(func.count(RecorderAssignment.recorder_assignment_id)).where(
            RecorderAssignment.recorder_id == recorder_id,
            RecorderAssignment.status == "in_progress",
            RecorderAssignment.is_active.is_(True),
            RecorderAssignment.task_id.in_(select(Task.task_id).where(Task.is_active.is_(True))),
        )
    )).scalar_one()


def _assert_assigned_date_reached(assignment: RecorderAssignment) -> None:
    """Scheduled work: a task assigned for a future date can be seen but not
    started before that date. The browser checks the recorder's own "today";
    the server runs on UTC, so it compares against the latest calendar date
    anywhere (UTC+14) - only a date that hasn't begun anywhere is refused."""
    if assignment.assigned_date and assignment.assigned_date > datetime.now(timezone(timedelta(hours=14))).date():
        raise HTTPException(status_code=409, detail="assignment_not_started_yet")


def _is_qa(user: User) -> bool:
    return bool(user.role and user.role.name == "qa")


async def _assert_is_qa_reviewer(db: AsyncSession, qa_id: int) -> None:
    """The recorder-picked reviewer must be an active user holding the QA
    role - mirrors _assert_is_recorder in crud/recorder_assignment.py."""
    user = (
        await db.execute(
            select(User).options(selectinload(User.role)).where(User.user_id == qa_id)
        )
    ).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="qa_reviewer_not_found")
    # A QA user, or anyone allowed to use the QA view (e.g. an admin).
    if not user.role or (user.role.name != "qa"
                         and "qa_mode.use" not in await _user_permission_codes(db, user)):
        raise HTTPException(
            status_code=422,
            detail="Recordings can only be sent to a QA reviewer.",
        )
    if not user.is_active or not user.is_approved:
        raise HTTPException(status_code=422, detail="This QA reviewer's account is not active.")


@router.get("", response_model=list[RecordingLogResponse])
async def list_logs(
    skip: int = 0,
    limit: int = 50,
    recorder_id: Optional[int] = None,
    status: Optional[str] = None,
    exclude_status: Optional[str] = None,
    # "me": only recordings sent to the caller for review (the QA view)
    reviewer: Optional[Literal["me"]] = None,
    is_active: Optional[bool] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("recordings.list")),
):
    # A plain "qa" user only sees recordings routed to them, until granted
    # recordings.list_all (mirrors tasks.list's scope_user_id pattern).
    scope_qa_id = None
    if _is_qa(current_user):
        codes = await _user_permission_codes(db, current_user)
        if "recordings.list_all" not in codes:
            scope_qa_id = current_user.user_id
    if reviewer == "me":
        scope_qa_id = current_user.user_id

    return await crud.list_logs(
        db, skip=skip, limit=limit, recorder_id=recorder_id,
        assigned_qa_id=scope_qa_id, status=status, exclude_status=exclude_status,
        is_active=is_active,
    )


@router.get("/mine", response_model=list[RecordingLogResponse])
async def list_my_logs(
    skip: int = 0,
    limit: int = 50,
    status: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    return await crud.list_logs(
        db, skip=skip, limit=limit, recorder_id=current_user.user_id, status=status, is_active=True
    )


@router.post("/start", response_model=RecordingLogResponse, status_code=201)
async def start_recording(
    payload: RecordingLogStart,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Recorder hits "Start" on My assignments - stamps started_at now and
    moves the assignment to in_progress. One recording session per
    assignment, same as the existing submit-for-review flow."""
    assignment = await assignment_crud.get_by_id(db, payload.assignment_id)
    if assignment is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    if assignment.recorder_id != current_user.user_id:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "recordings.create_any" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:recordings.create_any"
                )
    if await crud.get_by_assignment(db, payload.assignment_id):
        raise HTTPException(status_code=409, detail="recording_already_started")
    _assert_assigned_date_reached(assignment)
    if await _in_progress_count(db, assignment.recorder_id) >= MAX_IN_PROGRESS:
        raise HTTPException(status_code=409, detail="too_many_in_progress")
    row = await crud.start(db, payload.assignment_id, recorder_id=assignment.recorder_id, actor_id=current_user.user_id)
    # Mirrors the "sent for review moves the assignment forward too" pattern
    # below - Start is the recorder's own action, so no extra permission
    # check beyond owning the assignment (already asserted above).
    await assignment_crud.update_assignment(
        db, payload.assignment_id,
        RecorderAssignmentUpdate(status="in_progress"),
        actor_id=current_user.user_id,
    )
    return row


@router.get("/{recording_log_id}", response_model=RecordingLogResponse)
async def get_log(
    recording_log_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    row = await crud.get_by_id(db, recording_log_id)
    if row is None:
        raise HTTPException(status_code=404, detail="recording_not_found")
    is_owner_recorder = row.recorder_id == current_user.user_id
    is_owner_qa = row.assigned_qa_id == current_user.user_id
    if not is_owner_recorder and not is_owner_qa:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "recordings.get" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:recordings.get"
                )
    return row


@router.post("", response_model=RecordingLogResponse, status_code=201)
async def create_log(
    payload: RecordingLogCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    assignment = await assignment_crud.get_by_id(db, payload.assignment_id)
    if assignment is None:
        raise HTTPException(status_code=404, detail="assignment_not_found")
    # Only the assigned recorder can submit a recording for it (super_admin
    # bypass remains via permission code).
    if assignment.recorder_id != current_user.user_id:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "recordings.create_any" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:recordings.create_any"
                )
    existing = await crud.get_by_assignment(db, payload.assignment_id)
    # in_progress = started; rework_needed = QA sent it back, this is the resubmission
    if existing and existing.status not in ("in_progress", "rework_needed"):
        raise HTTPException(status_code=409, detail="recording_already_exists")
    if not existing:
        # sending straight for review without pressing Start counts as starting
        _assert_assigned_date_reached(assignment)

    if payload.assigned_qa_id is not None:
        await _assert_is_qa_reviewer(db, payload.assigned_qa_id)
    elif existing and existing.status == "rework_needed" and existing.assigned_qa_id:
        # a rework goes back to the reviewer who asked for it
        payload = payload.model_copy(update={"assigned_qa_id": existing.assigned_qa_id})
    else:
        # No reviewer picked (recorders never pick one - MyAssignmentsPage
        # "Submit") - routed by the admin's QA Assignment setting.
        reviewer = await qa_routing.pick_reviewer(db)
        if reviewer is None:
            raise HTTPException(status_code=422, detail="no_qa_reviewer_available")
        payload = payload.model_copy(update={"assigned_qa_id": reviewer.user_id})

    if existing:
        # Started via POST /recordings/start earlier - finish that session
        # (stamps ended_at, computes actual_time_minutes) instead of
        # creating a second row for the same assignment.
        row = await crud.complete(
            db, existing.recording_log_id, payload, actor_id=current_user.user_id
        )
    else:
        row = await crud.create(
            db, payload, recorder_id=assignment.recorder_id, actor_id=current_user.user_id
        )
    # Sending for review moves the assignment's own status forward too, so
    # it shows as "Pending review" in My assignments / admin views.
    await assignment_crud.update_assignment(
        db, payload.assignment_id,
        RecorderAssignmentUpdate(status="qa_review_pending"),
        actor_id=current_user.user_id,
    )
    return row


@router.patch("/{recording_log_id}", response_model=RecordingLogResponse)
async def update_log(
    recording_log_id: int,
    payload: RecordingLogUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    existing = await crud.get_by_id(db, recording_log_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="recording_not_found")
    # The video link is set by the recorder when submitting; after that it is
    # locked - only an admin / super_admin may change it (not the recorder,
    # not QA), whatever other permissions they hold.
    # Once approved, the link is final for everyone (admins included).
    changing_video = "video_url" in payload.model_fields_set and payload.video_url != existing.video_url
    if changing_video:
        if existing.status == "approved":
            raise HTTPException(
                status_code=409,
                detail="This recording is approved - its video link can no longer be changed.",
            )
        is_admin = bool(current_user.role and current_user.role.name in ("admin", "super_admin"))
        # the recorder may add the link later if they sent it for review
        # without one - but never change or remove a link once it is there
        owner_adding = (existing.recorder_id == current_user.user_id
                        and not existing.video_url and bool(payload.video_url))
        if not (is_admin or owner_adding):
            raise HTTPException(
                status_code=403,
                detail="Only an admin can change the video link after submission.",
            )
    # an admin fixing only the link needs nothing more than the check above
    video_only = changing_video and payload.model_fields_set <= {"video_url"}
    # Recorder can edit their own pending recording; status changes (approve/
    # reject/rework) require the QA permission.
    is_status_change = payload.status is not None and payload.status != existing.status
    if is_status_change:
        if existing.status == "approved":
            raise HTTPException(
                status_code=409,
                detail="This recording is already approved and its status can no longer be changed.",
            )
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "recordings.review" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:recordings.review"
                )
    elif existing.recorder_id != current_user.user_id and not video_only:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "recordings.update" not in codes:
                raise HTTPException(
                    status_code=403, detail="missing_permission:recordings.update"
                )
    row = await crud.update_log(db, recording_log_id, payload, actor_id=current_user.user_id)
    if is_status_change and payload.status == "rework_needed":
        # keep the attempt that was sent back; the recorder starts a fresh one
        await crud.archive_for_rework(db, recording_log_id)
        await db.commit()
        row = await crud.get_by_id(db, recording_log_id)
    if is_status_change:
        # Approved/rejected/rework-needed all mean QA has acted - reflect
        # that on the assignment too so its own Status column stays in sync.
        assignment_status = {
            "approved": "completed",
            "rejected": "rejected",
            "rework_needed": "in_progress",
            "pending_review": "qa_review_pending",
        }.get(payload.status)
        if assignment_status:
            await assignment_crud.update_assignment(
                db, existing.assignment_id,
                RecorderAssignmentUpdate(status=assignment_status),
                actor_id=current_user.user_id,
            )
    return row
