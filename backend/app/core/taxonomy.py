"""
Registry of task-taxonomy kinds and relations (PRD-EAI-2026-V2).

The DB stores every taxonomy value in one generic table (taxonomy_items,
keyed by `kind`) and every many-to-many relationship in taxonomy_links
(keyed by `relation`). This module is the single place that says which
kinds/relations exist and what shape they have - mirrored by the CHECK
constraints in sql/alter.sql.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class KindDef:
    kind: str
    label: str
    group: str            # "core" | "environment" | "diversity" | "skill"
    # Whether a task may hold several values of this kind at once.
    multi: bool = False
    # Parameter kinds are optional per task and gated by
    # taxonomy_applicability (e.g. gender only for human operators).
    is_parameter: bool = False


KINDS: tuple[KindDef, ...] = (
    KindDef("collection_type",  "Collection type",      "core", multi=True),
    KindDef("agent_type",       "Agent / hardware",     "core"),
    KindDef("domain",           "Domain",               "core"),
    KindDef("room",             "Room / sub-environment","core"),
    KindDef("object",           "Interaction object",   "core", multi=True),
    KindDef("operational_focus","Operational focus",    "core"),
    KindDef("skill",            "Operator skill",       "skill", multi=True),
    KindDef("gender",           "Gender",               "diversity", is_parameter=True),
    KindDef("handedness",       "Handedness",           "diversity", is_parameter=True),
    KindDef("age_group",        "Age group",            "diversity", is_parameter=True),
    KindDef("lighting",         "Lighting",             "environment", is_parameter=True),
    KindDef("obstacle_density", "Obstacle density",     "environment", is_parameter=True),
    KindDef("surface_friction", "Surface friction",     "environment", is_parameter=True),
)

KIND_BY_CODE: dict[str, KindDef] = {k.kind: k for k in KINDS}
PARAMETER_KINDS: tuple[str, ...] = tuple(k.kind for k in KINDS if k.is_parameter)


@dataclass(frozen=True)
class RelationDef:
    relation: str
    parent_kind: str
    child_kind: str
    label: str


RELATIONS: tuple[RelationDef, ...] = (
    RelationDef("collection_agent", "collection_type", "agent_type", "Allowed agents per collection type"),
    RelationDef("domain_room",      "domain",          "room",       "Rooms in a domain"),
    RelationDef("room_object",      "room",            "object",     "Objects found in a room"),
    RelationDef("domain_focus",     "domain",          "operational_focus", "Operational focus per domain"),
    RelationDef("object_focus",     "object",          "operational_focus", "Operational focus suggested by an object"),
)

RELATION_BY_CODE: dict[str, RelationDef] = {r.relation: r for r in RELATIONS}

# Applicability targets: a parameter kind can be switched on per agent type
# or per collection type.
APPLICABILITY_TARGET_KINDS = ("agent_type", "collection_type")

TASK_TIME_SETTING_KEY = "task.estimated_time_minutes"
# Hard outer bounds on what even a super_admin may configure.
TASK_TIME_ABSOLUTE_MIN = 1
TASK_TIME_ABSOLUTE_MAX = 480
