from pydantic import BaseModel, Field, field_validator, model_validator
from datetime import datetime, date, timedelta, timezone
from typing import Optional, Literal, List, Dict

from app.core.identity import hidden
from app.schemas.recording_log import RecordingAttemptSummary, RecordingFeedbackSummary


AssignmentStatus = Literal[
    "assigned",
    "in_progress",
    "submitted",
    "qa_review_pending",
    "completed",
    "rejected",
    "skipped",
    "reassigned",
]


def _not_past(v: Optional[date]) -> Optional[date]:
    # The browser picks "today" in the user's own timezone and the server
    # runs on UTC, so compare against the earliest calendar date anywhere
    # (UTC-12): a date that is already over everywhere is refused.
    if v is not None and v < datetime.now(timezone(timedelta(hours=-12))).date():
        raise ValueError("Assigned date can't be in the past - pick today or a later date.")
    return v


class RecorderAssignmentBase(BaseModel):
    task_id: int = Field(..., ge=1)
    recorder_id: int = Field(..., ge=1)
    # Optional - defaults to the recorder's own profile shift (see
    # crud/recorder_assignment.py). Admins generally don't need to think
    # about this per-assignment; it's here as an override for the rare
    # case a task needs to be worked outside the recorder's usual shift.
    shift_id: Optional[int] = Field(None, ge=1)
    assigned_date: Optional[date] = None


class RecorderAssignmentCreate(RecorderAssignmentBase):
    _date_not_past = field_validator("assigned_date")(_not_past)


class RecorderAssignmentUpdate(BaseModel):
    status: Optional[AssignmentStatus] = None
    completed_at: Optional[datetime] = None
    is_active: Optional[bool] = None


class RecorderAssignmentSkip(BaseModel):
    reason: str = Field(..., min_length=3, max_length=2000)


class RecorderAssignmentReassign(BaseModel):
    new_recorder_id: int = Field(..., ge=1)
    shift_id: Optional[int] = Field(None, ge=1)


class RecorderAssignmentResponse(BaseModel):
    recorder_assignment_id: int
    task_id: int
    # None when the viewer mustn't know who holds it (blind review)
    recorder_id: Optional[int] = None
    assigned_by: int
    assigned_date: date
    shift_id: int
    status: AssignmentStatus
    completed_at: Optional[datetime]
    skipped_reason: Optional[str]
    reassigned_from_id: Optional[int]
    is_active: bool
    created_at: datetime
    updated_at: datetime

    # Denormalized display fields (avoids N+1 lookups on the frontend just
    # to show "who is this assigned to" / "which task is this").
    recorder_name: Optional[str] = None
    recorder_email: Optional[str] = None
    task_key: Optional[str] = None
    task_title: Optional[str] = None
    task_description: Optional[str] = None
    task_agent_type_id: Optional[int] = None
    task_domain_id: Optional[int] = None
    task_room_id: Optional[int] = None

    # From the linked recording session, if one exists (see
    # crud/recorder_assignment.py::_annotate) - None until the recorder
    # hits Start; submitted_at/assigned_qa_*/latest_feedback stay None
    # until they hit Submit / until QA has reviewed.
    started_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    # The recorder-entered length of the actual recording (hh:mm:ss in the
    # UI, stored as total minutes) - None until they submit.
    actual_time_minutes: Optional[int] = None
    assigned_qa_id: Optional[int] = None
    assigned_qa_name: Optional[str] = None
    recorder_comment: Optional[str] = None
    # link to the video in outside storage (Drive, bucket, ...), set on submit
    video_url: Optional[str] = None
    # the recording behind this assignment (None until Start / Submit)
    recording_log_id: Optional[int] = None
    recording_status: Optional[str] = None
    latest_feedback: Optional[RecordingFeedbackSummary] = None
    # earlier attempts QA sent back for rework (from the recording)
    attempts: List[RecordingAttemptSummary] = []

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        # see core/identity.py
        if self.recorder_id is not None and hidden(self.recorder_id):
            self.recorder_id = None
            self.recorder_name = None
            self.recorder_email = None
        if self.assigned_qa_id is not None and hidden(self.assigned_qa_id):
            self.assigned_qa_id = None
            self.assigned_qa_name = None
        return self


class RecorderAssignmentBulkCreate(BaseModel):
    task_ids: List[int] = Field(..., min_length=1, max_length=200)
    recorder_id: int = Field(..., ge=1)
    shift_id: Optional[int] = Field(None, ge=1)
    assigned_date: Optional[date] = None

    _date_not_past = field_validator("assigned_date")(_not_past)


class RecorderAssignmentBulkSkipped(BaseModel):
    task_id: int
    reason: str


class RecorderAssignmentBulkResult(BaseModel):
    created: List[RecorderAssignmentResponse]
    skipped: List[RecorderAssignmentBulkSkipped]


class WorkloadRow(BaseModel):
    """Open work per person, as the Balanced split counts it."""
    user_id: int
    name: str
    role: str
    assigned: int     # given to them, not started
    in_progress: int  # started


class WorkloadPage(BaseModel):
    items: List[WorkloadRow]
    total: int      # people matching the search
    max_open: int   # busiest person's open tasks overall - one bar scale for every page


class RecorderAssignmentPlanRequest(BaseModel):
    """Hand out tasks between people. balanced = whoever has the fewest open
    tasks gets the next one (ties take turns); round_robin = in the order
    given; random = anyone. No recorder_ids = every active recorder."""
    task_ids: List[int] = Field(..., min_length=1, max_length=200)
    recorder_ids: List[int] = Field(default=[], max_length=200)
    method: Literal["balanced", "round_robin", "random"] = "balanced"
    # no recorder_ids: also hand tasks to active admins / QA, not just recorders
    include_admins: bool = False
    include_qa: bool = False

    @field_validator("recorder_ids")
    @classmethod
    def _unique(cls, v: List[int]) -> List[int]:
        if len(set(v)) != len(v):
            raise ValueError("Each person can be picked only once.")
        return v


class RecorderAssignmentPlanItem(BaseModel):
    task_id: int
    recorder_id: int
    task_key: Optional[str] = None
    title: Optional[str] = None


class RecorderAssignmentPlan(BaseModel):
    plan: List[RecorderAssignmentPlanItem]
    skipped: List[RecorderAssignmentBulkSkipped]
    # open tasks (assigned + in progress) each person had before this split
    open_counts: Dict[int, int]
