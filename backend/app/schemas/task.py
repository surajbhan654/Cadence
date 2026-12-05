import json
from pydantic import BaseModel, Field, field_validator, model_validator
from datetime import datetime, date
from typing import Any, Optional, Literal, List
from uuid import UUID

from app.core.identity import hidden
from app.schemas.recording_log import RecordingLogResponse


TaskStatus = Literal["draft", "approved", "rejected", "archived"]
TaskPriority = Literal["P0", "P1", "P2", "P3"]
GenerationSource = Literal["manual", "sheet", "ai"]
ReplicationStatus = Literal["not_assigned", "partially_assigned", "assigned"]
# Single, live-workflow status shown as the task's "Status" everywhere in
# the UI - derived from the task's own active assignment (see
# crud/task.py::_annotate), not a separate field anyone sets by hand:
#   draft          - no active assignment yet
#   assigned       - has a recorder, work not started
#   in_progress    - recorder is actively working it
#   pending_review - recorder submitted, waiting on QA
#   completed      - QA approved
#   rejected       - QA rejected
EffectiveStatus = Literal[
    "draft", "assigned", "in_progress", "pending_review", "completed", "rejected"
]

# Hard ceilings only - the real estimated-time range is the super_admin
# setting (app_settings task.estimated_time_minutes), checked by
# services/task_rules.py so the limit is never baked into a schema.
_ABS_MIN_MINUTES, _ABS_MAX_MINUTES = 1, 480
_MAX_SPECS_BYTES = 4096


def _check_specs(v: dict[str, Any]) -> dict[str, Any]:
    if len(json.dumps(v, default=str)) > _MAX_SPECS_BYTES:
        raise ValueError(f"specs must be under {_MAX_SPECS_BYTES} bytes")
    return v


# ---------------------------------------------------------------------------
# Task spec (PRD-EAI-2026-V2) - the one shape manual create, sheet import,
# AI generation and replication all produce, and all validated by the same
# services/task_rules.validate_spec(). task_key is never client-supplied.
# ---------------------------------------------------------------------------

class TaskSpec(BaseModel):
    category_id: int = Field(..., ge=1)

    collection_type_ids: List[int] = Field(..., min_length=1, max_length=10)
    agent_type_id: int = Field(..., ge=1)
    domain_id: int = Field(..., ge=1)
    room_id: int = Field(..., ge=1)
    object_ids: List[int] = Field(default_factory=list, max_length=20)
    operational_focus_id: int = Field(..., ge=1)
    # Diversity / environment parameter values, {kind: item_id}, e.g.
    # {"gender": 57, "lighting": 64}. Only kinds applicable to the chosen
    # agent/collection types are allowed; any omitted one means "any".
    parameters: dict[str, int] = Field(default_factory=dict)
    # Required skills are derived from collection types x agent; these are
    # extra ones the author adds on top for this specific task.
    additional_skill_ids: List[int] = Field(default_factory=list, max_length=20)

    priority: TaskPriority = "P2"
    title: str = Field(..., min_length=1, max_length=500)
    description: str = Field(..., min_length=1, max_length=10000)
    task_script: Optional[str] = Field(None, max_length=20000)
    estimated_time_minutes: int = Field(..., ge=_ABS_MIN_MINUTES, le=_ABS_MAX_MINUTES)
    # Free-form manifest extras (tool_used, target lux, ...).
    specs: dict[str, Any] = Field(default_factory=dict)

    @field_validator("specs")
    @classmethod
    def _specs_size(cls, v: dict[str, Any]) -> dict[str, Any]:
        return _check_specs(v)

    @field_validator("title", "description")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be blank")
        return v


class TaskCreate(TaskSpec):
    pass


class TaskUpdate(BaseModel):
    """Partial update. Any spec field present is merged over the task's
    current spec and the result re-validated as a whole."""
    category_id: Optional[int] = Field(None, ge=1)
    collection_type_ids: Optional[List[int]] = Field(None, min_length=1, max_length=10)
    agent_type_id: Optional[int] = Field(None, ge=1)
    domain_id: Optional[int] = Field(None, ge=1)
    room_id: Optional[int] = Field(None, ge=1)
    object_ids: Optional[List[int]] = Field(None, max_length=20)
    operational_focus_id: Optional[int] = Field(None, ge=1)
    parameters: Optional[dict[str, int]] = None
    additional_skill_ids: Optional[List[int]] = Field(None, max_length=20)
    priority: Optional[TaskPriority] = None
    title: Optional[str] = Field(None, min_length=1, max_length=500)
    description: Optional[str] = Field(None, min_length=1, max_length=10000)
    task_script: Optional[str] = Field(None, max_length=20000)
    estimated_time_minutes: Optional[int] = Field(None, ge=_ABS_MIN_MINUTES, le=_ABS_MAX_MINUTES)
    specs: Optional[dict[str, Any]] = None
    status: Optional[TaskStatus] = None
    is_active: Optional[bool] = None

    @field_validator("specs")
    @classmethod
    def _specs_size(cls, v):
        return _check_specs(v) if v is not None else v


SPEC_FIELDS = tuple(TaskSpec.model_fields)


class TaskStatusChange(BaseModel):
    status: TaskStatus
    comment: Optional[str] = Field(None, max_length=4000)


class TaskResponse(BaseModel):
    task_id: int
    task_key: str
    category_id: int
    # Denormalized so read-only viewers (TaskQuickView, opened from a task
    # key on the Dashboard/My assignments/QA feedback) can show a category
    # name without needing the separate task_categories.list permission -
    # see crud/task.py::_annotate.
    category_name: Optional[str] = None

    # v2 spec. Taxonomy ids resolve to names via GET /taxonomy (cached
    # client-side). Nullable only on legacy rows.
    agent_type_id: Optional[int] = None
    domain_id: Optional[int] = None
    room_id: Optional[int] = None
    operational_focus_id: Optional[int] = None
    collection_type_ids: List[int] = []
    object_ids: List[int] = []
    parameters: dict[str, int] = {}
    # Full set the recorder needs: derived from collection types x agent,
    # plus any additional ones - snapshotted when the task was saved.
    required_skill_ids: List[int] = []
    generation_source: GenerationSource = "manual"
    generation_batch_id: Optional[UUID] = None
    specs: dict[str, Any] = {}

    priority: TaskPriority
    title: str
    description: str
    task_script: Optional[str] = None
    estimated_time_minutes: int
    source_sheet_name: Optional[str] = None
    source_row_id: Optional[str] = None

    status: TaskStatus
    replicated_from: Optional[int]
    is_active: bool
    created_by: int
    created_by_name: Optional[str] = None
    updated_by: Optional[int] = None
    updated_by_name: Optional[str] = None
    # Whether THIS specific row (parent or a copy - every task is
    # independently assignable) currently has an active assignment.
    is_assigned: bool = False
    assigned_recorder_name: Optional[str] = None
    assigned_recorder_email: Optional[str] = None
    assigned_recorder_id: Optional[int] = None
    # recorder_assignments.assigned_date for the active assignment, if any.
    assigned_date: Optional[date] = None
    # Total minutes the recorder actually spent, from recording_logs -
    # None until they submit (whether not started yet, or still in
    # progress); see crud/task.py::_annotate.
    actual_time_minutes: Optional[int] = None
    # When the recorder hit Submit (recording_logs.ended_at) - None until then.
    submitted_at: Optional[datetime] = None
    # The recorder's submission comment + QA's review feedback, if any -
    # same shape POST/GET /recordings already returns, just nested here so
    # a task detail popup can show both without a second fetch.
    latest_recording: Optional[RecordingLogResponse] = None
    # The single status shown in the UI - see EffectiveStatus above.
    effective_status: EffectiveStatus = "draft"
    # Only meaningful for a task that has replicated copies (child_count > 0):
    #   not_assigned        - none of the copies are assigned to anyone
    #   partially_assigned  - some copies assigned, some not
    #   assigned            - every copy is assigned
    replication_status: Optional[ReplicationStatus] = None
    child_count: int = 0
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        # who holds the task is hidden from QA / other recorders (core/identity.py);
        # latest_recording hides its own names the same way
        if self.assigned_recorder_id is not None and hidden(self.assigned_recorder_id):
            self.assigned_recorder_id = None
            self.assigned_recorder_name = None
            self.assigned_recorder_email = None
        return self


# ---------------------------------------------------------------------------
# Bulk import (sheet upload or reviewed AI drafts). Every row is held to
# exactly the same validation as a manually-created task.
# ---------------------------------------------------------------------------

class TaskImportRow(TaskSpec):
    source_row_id: Optional[str] = Field(None, max_length=100)


class TaskBulkImportRequest(BaseModel):
    source: Literal["sheet", "ai"] = "sheet"
    source_sheet_name: Optional[str] = Field(None, max_length=255)
    # Raw dicts, parsed per row (as TaskImportRow) by the endpoint, so one
    # malformed row is reported against its own index instead of failing
    # the whole request with a generic 422.
    rows: List[dict[str, Any]] = Field(..., min_length=1, max_length=500)
    # True: nothing is created unless every row is valid.
    all_or_nothing: bool = False


class TaskValidateRequest(BaseModel):
    """Dry run of the task rules - for live form feedback and the sheet /
    AI review screens. Nothing is written."""
    rows: List[dict[str, Any]] = Field(..., min_length=1, max_length=500)


class TaskValidateRowResult(BaseModel):
    row_index: int
    valid: bool
    errors: List[dict] = []
    required_skill_ids: List[int] = []
    # The key prefix this row's task would get (TSK-<prefix>-###).
    key_prefix: Optional[str] = None


class TaskValidateResult(BaseModel):
    rows: List[TaskValidateRowResult]
    valid_count: int
    invalid_count: int


class TaskImportRowError(BaseModel):
    row_index: int  # 0-based index into the submitted `rows` array
    error: str
    field: Optional[str] = None
    # Every problem in the row, not just the first.
    errors: List[dict] = []


class TaskBulkImportResult(BaseModel):
    created: List[TaskResponse]
    errors: List[TaskImportRowError]
    generation_batch_id: Optional[UUID] = None


# ---------------------------------------------------------------------------
# Replication - exactly one copy per call, only ever from a root task. The
# copy inherits the parent's whole spec; `description` is always written
# fresh, and any other spec field can be overridden (typically a different
# operator profile or environment condition for dataset diversity).
# ---------------------------------------------------------------------------

class TaskReplicateRequest(TaskUpdate):
    # optional: left empty, the copy keeps the original's description
    description: Optional[str] = Field(None, max_length=10000)


# A copy is the same task under different conditions: these always come
# from the original (the key prefix depends on the domain, too).
REPLICA_LOCKED_FIELDS = (
    "title", "category_id", "priority", "agent_type_id", "collection_type_ids",
    "domain_id", "operational_focus_id", "additional_skill_ids",
)


class TaskSelectionItem(BaseModel):
    task_id: int
    task_key: str
    is_assigned: bool
    copy_count: int
    unassigned_copy_ids: list[int]


class TaskSelectionResult(BaseModel):
    """Every task matching the list filters, for "select all" across pages."""
    items: list[TaskSelectionItem]
    truncated: bool = False  # more matched than the cap; only the first ones are here


class TaskChildSummary(BaseModel):
    """Lightweight shape for the "replicated tasks" list under a parent -
    just enough to render it without a second full fetch."""
    task_id: int
    task_key: str
    title: str
    room_id: Optional[int] = None
    parameters: dict[str, int] = {}
    effective_status: EffectiveStatus = "draft"
    is_assigned: bool
    assigned_recorder_id: Optional[int] = None
    assigned_recorder_name: Optional[str] = None

    class Config:
        from_attributes = True

    @model_validator(mode="after")
    def _blind_review(self):
        if hidden(self.assigned_recorder_id):
            self.assigned_recorder_id = None
            self.assigned_recorder_name = None
        return self


# ---------------------------------------------------------------------------
# Bulk delete - covers both "delete these N selected rows" AND "delete this
# task together with its replicated copies" (the caller just includes every
# copy's task_id alongside the parent's). All-or-nothing: if ANY id in the
# batch can't be deleted, NOTHING is deleted and every blocking id/reason is
# reported back so the UI can explain exactly what to fix.
# ---------------------------------------------------------------------------

class TaskBulkDeleteRequest(BaseModel):
    task_ids: List[int] = Field(..., min_length=1, max_length=200)


class TaskBulkDeleteBlockedItem(BaseModel):
    task_id: int
    task_key: str
    reason: Literal[
        "not_found", "in_progress", "pending_review", "completed", "qa_reviewed",
        "not_owner", "missing_permission", "assigned", "has_other_replications",
    ]
    message: str


class TaskBulkDeleteResult(BaseModel):
    deleted_task_ids: List[int]
    blocked: List[TaskBulkDeleteBlockedItem] = []


class TaskFamilyResponse(BaseModel):
    """The full replication group for a task - resolved to the root parent
    regardless of whether the requested task_id was itself the parent or
    one of its copies, so every assignee in the group can see everyone
    else's copy and who holds it."""
    parent: TaskResponse
    parent_is_assigned: bool
    parent_assigned_recorder_name: Optional[str] = None
    children: List[TaskChildSummary]

    @model_validator(mode="after")
    def _blind_review(self):
        # parent already blanked its own recorder id if it's hidden
        if hidden(self.parent.assigned_recorder_id):
            self.parent_assigned_recorder_name = None
        return self


# ---------------------------------------------------------------------------
# Duplicate / look-alike check (services/task_duplicates.py) - same title, or
# a close one, already used by a live main task in the same room.
# ---------------------------------------------------------------------------

class TaskSimilarItem(BaseModel):
    title: str = Field(..., min_length=1, max_length=500)
    room_id: int = Field(..., ge=1)
    # editing: don't match the task against itself
    exclude_task_id: Optional[int] = Field(None, ge=1)


class TaskSimilarRequest(BaseModel):
    items: List[TaskSimilarItem] = Field(..., min_length=1, max_length=20)


class TaskSimilarMatch(BaseModel):
    task_id: int
    task_key: str
    title: str
    score: float
    exact: bool
    blocked: bool = False      # >= 90% alike (or the same title): can't be created
    level: str = "medium"      # blocked | high (75-89%) | medium (50-74%)


class TaskSimilarResult(BaseModel):
    index: int
    matches: List[TaskSimilarMatch] = []
