from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.taxonomy import (
    KIND_BY_CODE,
    RELATION_BY_CODE,
    TASK_TIME_ABSOLUTE_MAX,
    TASK_TIME_ABSOLUTE_MIN,
)

_CODE_PATTERN = r"^[a-z0-9]+(?:_[a-z0-9]+)*$"


# ---------------------------------------------------------------------------
# Bundle (GET /taxonomy) - everything a task form / generator needs in one
# cached payload.
# ---------------------------------------------------------------------------

class KindInfo(BaseModel):
    kind: str
    label: str
    group: str
    multi: bool
    is_parameter: bool


class RelationInfo(BaseModel):
    relation: str
    parent_kind: str
    child_kind: str
    label: str


class TaxonomyItemOut(BaseModel):
    item_id: int
    kind: str
    code: str
    name: str
    description: str
    sort_order: int
    meta: dict[str, Any]
    is_active: bool

    class Config:
        from_attributes = True


class TaxonomyLinkOut(BaseModel):
    relation: str
    parent_id: int
    child_id: int
    meta: dict[str, Any]


class SkillRequirementOut(BaseModel):
    collection_type_id: int
    agent_type_id: int
    skill_id: int


class TaskTimeLimits(BaseModel):
    min: int = Field(..., ge=TASK_TIME_ABSOLUTE_MIN, le=TASK_TIME_ABSOLUTE_MAX)
    max: int = Field(..., ge=TASK_TIME_ABSOLUTE_MIN, le=TASK_TIME_ABSOLUTE_MAX)

    @model_validator(mode="after")
    def _ordered(self):
        if self.min >= self.max:
            raise ValueError("min must be less than max")
        return self


class TaxonomyBundle(BaseModel):
    version: str
    kinds: list[KindInfo]
    relations: list[RelationInfo]
    items: list[TaxonomyItemOut]
    links: list[TaxonomyLinkOut]
    # parameter kind -> item_ids (agent/collection types) it applies to
    applicability: dict[str, list[int]]
    skill_requirements: list[SkillRequirementOut]
    task_time: TaskTimeLimits


# ---------------------------------------------------------------------------
# Admin writes
# ---------------------------------------------------------------------------

class TaxonomyItemCreate(BaseModel):
    kind: str
    code: Optional[str] = Field(None, max_length=80, pattern=_CODE_PATTERN)
    name: str = Field(..., min_length=1, max_length=120)
    description: str = Field("", max_length=2000)
    sort_order: Optional[int] = Field(None, ge=0, le=100000)
    meta: dict[str, Any] = Field(default_factory=dict)

    @field_validator("kind")
    @classmethod
    def _known_kind(cls, v: str) -> str:
        if v not in KIND_BY_CODE:
            raise ValueError(f"unknown kind '{v}'")
        return v

    @field_validator("name", "description")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()


class TaxonomyItemUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=2000)
    sort_order: Optional[int] = Field(None, ge=0, le=100000)
    meta: Optional[dict[str, Any]] = None
    is_active: Optional[bool] = None


class LinkChild(BaseModel):
    child_id: int = Field(..., ge=1)
    meta: dict[str, Any] = Field(default_factory=dict)


class SetLinksRequest(BaseModel):
    """Replace the full set of active children of one parent for one
    relation (e.g. every room in "Residential")."""
    relation: str
    parent_id: int = Field(..., ge=1)
    children: list[LinkChild] = Field(default_factory=list, max_length=500)

    @field_validator("relation")
    @classmethod
    def _known_relation(cls, v: str) -> str:
        if v not in RELATION_BY_CODE:
            raise ValueError(f"unknown relation '{v}'")
        return v


class SetApplicabilityRequest(BaseModel):
    target_ids: list[int] = Field(default_factory=list, max_length=200)


class SetSkillRequirementsRequest(BaseModel):
    collection_type_id: int = Field(..., ge=1)
    agent_type_id: int = Field(..., ge=1)
    skill_ids: list[int] = Field(default_factory=list, max_length=50)


class AuditEntryOut(BaseModel):
    audit_id: int
    action: str
    target_type: str
    target_label: str
    summary: str
    before: Optional[Any] = None
    after: Optional[Any] = None
    changed_by: Optional[int] = None
    changed_by_name: Optional[str] = None
    changed_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AuditPerson(BaseModel):
    user_id: int
    name: str
