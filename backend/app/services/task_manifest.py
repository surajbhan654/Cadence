"""
A task as a PRD-EAI-2026-V2 style collection manifest - taxonomy ids
resolved to stable codes, grouped the way the PRD sample groups them
(environment / diversity_parameters / task_specification).
"""

from __future__ import annotations

from typing import Any, Optional

from app.services.taxonomy_index import TaxonomyIndex

_ENVIRONMENT_KINDS = ("lighting", "obstacle_density", "surface_friction")
_DIVERSITY_KEYS = {"gender": "demographic_gender", "handedness": "handedness", "age_group": "age_bracket"}


def _code(idx: TaxonomyIndex, item_id: Optional[int]) -> Optional[str]:
    item = idx.item(item_id) if item_id else None
    return item.code if item else None


def build_manifest(task, idx: TaxonomyIndex) -> dict[str, Any]:
    params: dict[str, int] = getattr(task, "parameters", {}) or {}

    environment: dict[str, Any] = {
        "domain": _code(idx, task.domain_id),
        "room_type": _code(idx, task.room_id),
    }
    for kind in _ENVIRONMENT_KINDS:
        if kind in params:
            environment[kind] = _code(idx, params[kind])
            meta = idx.item(params[kind]).meta if idx.item(params[kind]) else {}
            if kind == "lighting" and meta.get("lux_min") is not None:
                environment["ambient_lighting_lux_range"] = [meta.get("lux_min"), meta.get("lux_max")]

    diversity = {
        out_key: _code(idx, params[kind]) for kind, out_key in _DIVERSITY_KEYS.items() if kind in params
    }

    specs = dict(task.specs or {})
    return {
        "task_manifest_id": task.task_key,
        "title": task.title,
        "category": getattr(task, "category_name", None),
        "priority": task.priority,
        "data_collection_mode": [_code(idx, c) for c in task.collection_type_ids],
        "agent_type": _code(idx, task.agent_type_id),
        "environment": environment,
        "diversity_parameters": diversity,
        "task_specification": {
            "primary_action": task.title,
            "description": task.description,
            "target_objects": [_code(idx, o) for o in task.object_ids],
            "operational_focus": _code(idx, task.operational_focus_id),
            "duration_target_sec": task.estimated_time_minutes * 60,
            "script": task.task_script,
            **specs,
        },
        "required_skills": [_code(idx, s) for s in task.required_skill_ids],
        "generation_source": task.generation_source,
        "generation_batch_id": str(task.generation_batch_id) if task.generation_batch_id else None,
    }
