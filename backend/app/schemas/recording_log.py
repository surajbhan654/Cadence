from pydantic import BaseModel, Field, model_validator
from datetime import datetime
from typing import Optional, Literal

from app.core.identity import hidden


RecordingStatus = Literal["in_progress", "pending_review", "approved", "rejected", "rework_needed"]
FeedbackCategory = Literal["accuracy", "completeness", "speed", "guidelines"]


class RecordingLogStart(BaseModel):
    """Body for POST /recordings/start - just says which assignment the
    recorder is beginning work on; started_at is stamped server-side."""
    assignment_id: int = Field(..., ge=1)


class RecordingLogBase(BaseModel):
    assignment_id: int = Field(..., ge=1)
    # Optional now - if the recording was started via POST /recordings/start,
    # actual_time_minutes is computed from started_at/ended_at instead of
    # being typed by hand. Still accepted for a manual/legacy submission that
    # never went through Start.
    actual_time_minutes: Optional[int] = Field(None, ge=0)
    comment: Optional[str] = Field(None, max_length=4000)
    # where the video was uploaded (Drive, storage bucket, ...). Optional.
    video_url: Optional[str] = Field(None, max_length=2000, pattern=r"^https?://\S+$")


class RecordingLogCreate(RecordingLogBase):
    # Optional - if omitted, the API auto-picks a random active QA user
    # (see api/recording_logs.py::create_log). Still accepted so a caller
    # that wants to route to a specific reviewer can.
    assigned_qa_id: Optional[int] = Field(None, ge=1)


class RecordingLogUpdate(BaseModel):
    status: Optional[RecordingStatus] = None
    actual_time_minutes: Optional[int] = Field(None, ge=0)
    comment: Optional[str] = Field(None, max_length=4000)
    is_active: Optional[bool] = None
    # Locked once submitted: only an admin / super_admin may change it
    # (see api/recording_logs.py::update_log). null clears it.
    video_url: Optional[str] = Field(None, max_length=2000, pattern=r"^https?://\S+$")


class RecordingFeedbackSummary(BaseModel):
    """The latest QA feedback attached to a recording - nested onto
    RecordingLogResponse so the recorder can see it without a second
    round-trip (see MyRecordingsPage)."""
    qa_feedback_id: int
    qa_user_id: Optional[int] = None
    qa_user_name: Optional[str] = None
    pass_rate: Optional[int] = None  # retired; only older reviews have one
    feedback_text: str
    is_rework_required: bool
    feedback_category: FeedbackCategory
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        # a recorder doesn't see which QA reviewed them (core/identity.py)
        if self.qa_user_id is not None and hidden(self.qa_user_id):
            self.qa_user_id = None
            self.qa_user_name = None
        return self


class RecordingAttemptSummary(BaseModel):
    """An earlier attempt QA sent back for rework (see recording_attempts)."""
    attempt_no: int
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None
    actual_time_minutes: Optional[int] = None
    comment: Optional[str] = None
    assigned_qa_id: Optional[int] = None
    assigned_qa_name: Optional[str] = None
    outcome: str
    feedback: Optional[RecordingFeedbackSummary] = None

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        if self.assigned_qa_id is not None and hidden(self.assigned_qa_id):
            self.assigned_qa_id = None
            self.assigned_qa_name = None
        return self


class RecordingLogResponse(BaseModel):
    recording_log_id: int
    assignment_id: int
    # None when the viewer mustn't know who recorded it (blind review)
    recorder_id: Optional[int] = None
    assigned_qa_id: Optional[int] = None
    status: RecordingStatus
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None
    actual_time_minutes: Optional[int] = None
    comment: Optional[str]
    video_url: Optional[str] = None
    recorded_at: datetime
    is_active: bool
    created_at: datetime
    updated_at: datetime

    # Denormalized display fields (avoids N+1 lookups on the frontend).
    task_id: Optional[int] = None
    task_key: Optional[str] = None
    task_title: Optional[str] = None
    task_agent_type_id: Optional[int] = None
    task_domain_id: Optional[int] = None
    task_room_id: Optional[int] = None
    estimated_time_minutes: Optional[int] = None
    recorder_name: Optional[str] = None
    assigned_qa_name: Optional[str] = None
    latest_feedback: Optional[RecordingFeedbackSummary] = None
    # Earlier attempts sent back for rework, oldest first - the current
    # attempt is this record itself (attempt number len(attempts) + 1).
    attempts: list[RecordingAttemptSummary] = []

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        # QA doesn't see who recorded it; the recorder doesn't see who reviews it
        if self.recorder_id is not None and hidden(self.recorder_id):
            self.recorder_id = None
            self.recorder_name = None
        if self.assigned_qa_id is not None and hidden(self.assigned_qa_id):
            self.assigned_qa_id = None
            self.assigned_qa_name = None
        return self
