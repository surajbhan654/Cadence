"""
The single set of rules every task must satisfy, whichever way it was made
(manual form, sheet import, AI generation, replication, edit).

validate_spec() checks a TaskSpec against the taxonomy and returns a
ResolvedSpec ready to persist - or raises SpecValidationError listing EVERY
problem found (not just the first), each tied to the field it's about.

Rules (PRD-EAI-2026-V2 + agreed matrix):
  - every referenced id exists, is the right kind, and is active (an
    inactive value a task already had may be kept - `allow_inactive`)
  - each collection type is allowed for the agent (collection_agent)
  - room belongs to the domain; objects are found in that room; the
    operational focus belongs to the domain
  - parameters: only kinds applicable to this agent / collection types,
    each value of the matching kind
  - estimated time inside the super_admin-configured range
  - required skills = derived from (collection type, agent) + additional
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Optional

from app.core.exceptions import SpecValidationError
from app.schemas.task import TaskSpec
from app.schemas.taxonomy import TaskTimeLimits
from app.services.taxonomy_index import TaxonomyIndex


@dataclass
class ResolvedSpec:
    category_id: int
    agent_type_id: int
    domain_id: int
    room_id: int
    operational_focus_id: int
    collection_type_ids: list[int]
    object_ids: list[int]
    parameters: dict[str, int]
    additional_skill_ids: list[int]
    required_skill_ids: list[int]
    priority: str
    title: str
    description: str
    task_script: Optional[str]
    estimated_time_minutes: int
    specs: dict[str, Any] = field(default_factory=dict)

    def attributes(self) -> list[tuple[str, int]]:
        """(kind, item_id) rows for task_attributes."""
        rows = [("collection_type", i) for i in self.collection_type_ids]
        rows += [("object", i) for i in self.object_ids]
        rows += [("skill", i) for i in self.required_skill_ids]
        rows += [(kind, i) for kind, i in self.parameters.items()]
        return rows

    def columns(self) -> dict[str, Any]:
        """Values for the tasks table itself."""
        return dict(
            category_id=self.category_id,
            agent_type_id=self.agent_type_id,
            domain_id=self.domain_id,
            room_id=self.room_id,
            operational_focus_id=self.operational_focus_id,
            priority=self.priority,
            title=self.title,
            description=self.description,
            task_script=self.task_script,
            estimated_time_minutes=self.estimated_time_minutes,
            specs=self.specs,
        )


class _Errors:
    def __init__(self) -> None:
        self.items: list[dict] = []

    def add(self, field_name: str, message: str) -> None:
        self.items.append({"field": field_name, "message": message})

    def __bool__(self) -> bool:
        return bool(self.items)


def validate_spec(
    spec: TaskSpec,
    idx: TaxonomyIndex,
    time_limits: TaskTimeLimits,
    categories: dict[int, bool],
    allow_inactive: Iterable[int] = (),
    keep_category_id: Optional[int] = None,
    check_time: bool = True,
) -> ResolvedSpec:
    """`categories`: category_id -> is_active. `allow_inactive`: taxonomy
    ids the task already references, and `keep_category_id` its current
    category (so editing a task doesn't fail just because an admin since
    deactivated one of its values). `check_time`: False when
    an edit leaves the estimate unchanged, so narrowing the limits later
    doesn't lock existing tasks."""
    errors = _Errors()
    keep = set(allow_inactive)

    def item_of(item_id: int, kind: str, field_name: str, label: str):
        item = idx.item(item_id)
        if item is None or item.kind != kind:
            errors.add(field_name, f"Unknown {label} (#{item_id}).")
            return None
        if not item.is_active and item_id not in keep:
            errors.add(field_name, f"{item.name} is no longer available as a {label}.")
            return None
        return item

    # Category
    if spec.category_id not in categories:
        errors.add("category_id", f"Unknown category (#{spec.category_id}).")
    elif not categories[spec.category_id] and spec.category_id != keep_category_id:
        errors.add("category_id", "That category is inactive.")

    # Agent + collection types
    agent = item_of(spec.agent_type_id, "agent_type", "agent_type_id", "agent")
    collection_ids = list(dict.fromkeys(spec.collection_type_ids))
    collections = [item_of(c, "collection_type", "collection_type_ids", "collection type") for c in collection_ids]
    if agent:
        for ct in collections:
            if ct and not idx.is_pair_allowed(ct.item_id, agent.item_id):
                errors.add("collection_type_ids", f"{ct.name} collection isn't supported for {agent.name}.")

    # Domain -> room -> objects; domain -> focus
    domain = item_of(spec.domain_id, "domain", "domain_id", "domain")
    room = item_of(spec.room_id, "room", "room_id", "room")
    if domain and room and room.item_id not in idx.child_ids("domain_room", domain.item_id):
        errors.add("room_id", f"{room.name} isn't part of the {domain.name} domain.")

    object_ids = list(dict.fromkeys(spec.object_ids))
    room_objects = idx.child_ids("room_object", room.item_id) if room else set()
    for oid in object_ids:
        obj = item_of(oid, "object", "object_ids", "object")
        if obj and room and oid not in room_objects:
            errors.add("object_ids", f"{obj.name} isn't found in {room.name}.")

    focus = item_of(spec.operational_focus_id, "operational_focus", "operational_focus_id", "operational focus")
    if domain and focus and focus.item_id not in idx.child_ids("domain_focus", domain.item_id):
        errors.add("operational_focus_id", f"{focus.name} isn't an operational focus of {domain.name}.")

    # Parameters
    parameters: dict[str, int] = {}
    applicable = (
        set(idx.applicable_parameter_kinds(agent.item_id, [c.item_id for c in collections if c]))
        if agent else set(idx.parameter_kinds)
    )
    for kind, item_id in spec.parameters.items():
        field_name = f"parameters.{kind}"
        if kind not in idx.parameter_kinds:
            errors.add(field_name, f"'{kind}' is not a task parameter.")
            continue
        label = next((k.label for k in idx.bundle.kinds if k.kind == kind), kind).lower()
        if kind not in applicable:
            errors.add(field_name, f"{label.capitalize()} doesn't apply to {agent.name if agent else 'this agent'} tasks.")
            continue
        if item_of(item_id, kind, field_name, label):
            parameters[kind] = item_id

    # Skills
    additional = list(dict.fromkeys(spec.additional_skill_ids))
    for sid in additional:
        item_of(sid, "skill", "additional_skill_ids", "skill")
    derived = idx.required_skill_ids([c.item_id for c in collections if c], agent.item_id) if agent else set()
    required = sorted(derived | set(additional))

    # Time
    if check_time and not (time_limits.min <= spec.estimated_time_minutes <= time_limits.max):
        errors.add(
            "estimated_time_minutes",
            f"Estimated time must be between {time_limits.min} and {time_limits.max} minutes.",
        )

    if errors:
        raise SpecValidationError(errors.items)

    return ResolvedSpec(
        category_id=spec.category_id,
        agent_type_id=spec.agent_type_id,
        domain_id=spec.domain_id,
        room_id=spec.room_id,
        operational_focus_id=spec.operational_focus_id,
        collection_type_ids=collection_ids,
        object_ids=object_ids,
        parameters=parameters,
        additional_skill_ids=additional,
        required_skill_ids=required,
        priority=spec.priority,
        title=spec.title,
        description=spec.description,
        task_script=spec.task_script,
        estimated_time_minutes=spec.estimated_time_minutes,
        specs=spec.specs,
    )


def spec_dict_from_task(task, idx: TaxonomyIndex) -> dict[str, Any]:
    """The task's current spec as TaskSpec-shaped input, for merging a
    partial update / replication override over it. Required skills are
    split back into derived vs additional so re-validation reproduces them."""
    attrs: dict[str, list[int]] = {}
    for a in task.attributes:
        attrs.setdefault(a.kind, []).append(a.item_id)
    collection_ids = attrs.get("collection_type", [])
    derived = idx.required_skill_ids(collection_ids, task.agent_type_id) if task.agent_type_id else set()
    return dict(
        category_id=task.category_id,
        collection_type_ids=collection_ids,
        agent_type_id=task.agent_type_id,
        domain_id=task.domain_id,
        room_id=task.room_id,
        object_ids=attrs.get("object", []),
        operational_focus_id=task.operational_focus_id,
        parameters={k: v[0] for k, v in attrs.items() if k in idx.parameter_kinds and v},
        additional_skill_ids=[s for s in attrs.get("skill", []) if s not in derived],
        priority=task.priority,
        title=task.title,
        description=task.description,
        task_script=task.task_script,
        estimated_time_minutes=task.estimated_time_minutes,
        specs=task.specs or {},
    )


def referenced_ids(task) -> set[int]:
    """Every taxonomy item id a task currently points at."""
    ids = {a.item_id for a in task.attributes}
    ids |= {i for i in (task.agent_type_id, task.domain_id, task.room_id, task.operational_focus_id) if i}
    return ids
