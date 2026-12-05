"""
Task taxonomy data access + the cached bundle behind GET /taxonomy.

The whole taxonomy is small (on the order of a hundred items and links)
and read on every task form, generator run and validation, but it only
changes when an admin edits it. So it's loaded once into an in-process
cache and served from memory; every write below calls invalidate().

Like core/rate_limit.py, the cache is per-process - correct for the single
uvicorn process this app runs as. With multiple workers, a write in one
would leave the others stale until restart; move the version to a shared
store (or a DB version counter checked per request) before scaling out.
"""

from __future__ import annotations

import hashlib
import re
from typing import Iterable, Optional

from sqlalchemy import delete, func, or_, select, true, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import BadRequestError, ConflictError, NotFoundError
from app.core.taxonomy import (
    APPLICABILITY_TARGET_KINDS,
    KIND_BY_CODE,
    KINDS,
    RELATION_BY_CODE,
    RELATIONS,
    TASK_TIME_SETTING_KEY,
)
from app.models.taxonomy import (
    AppSetting,
    SkillRequirement,
    TaxonomyApplicability,
    TaxonomyItem,
    TaxonomyLink,
)
from app.services import audit
from app.schemas.taxonomy import (
    KindInfo,
    RelationInfo,
    SetLinksRequest,
    SkillRequirementOut,
    TaskTimeLimits,
    TaxonomyBundle,
    TaxonomyItemCreate,
    TaxonomyItemOut,
    TaxonomyItemUpdate,
    TaxonomyLinkOut,
)

DEFAULT_TASK_TIME = TaskTimeLimits(min=2, max=15)

_cache: Optional[TaxonomyBundle] = None


def invalidate() -> None:
    global _cache
    _cache = None


# ---------------------------------------------------------------------------
# Read
# ---------------------------------------------------------------------------

async def get_task_time_limits(db: AsyncSession) -> TaskTimeLimits:
    row = await db.get(AppSetting, TASK_TIME_SETTING_KEY)
    if row is None:
        return DEFAULT_TASK_TIME
    return TaskTimeLimits(**row.value)


async def _load_bundle(db: AsyncSession) -> TaxonomyBundle:
    items = (
        await db.execute(
            select(TaxonomyItem).order_by(TaxonomyItem.kind, TaxonomyItem.sort_order, TaxonomyItem.name)
        )
    ).scalars().all()

    links = (
        await db.execute(
            select(TaxonomyLink)
            .where(TaxonomyLink.is_active.is_(True))
            .order_by(TaxonomyLink.relation, TaxonomyLink.parent_id, TaxonomyLink.child_id)
        )
    ).scalars().all()

    applicability: dict[str, list[int]] = {k.kind: [] for k in KINDS if k.is_parameter}
    for row in (
        await db.execute(
            select(TaxonomyApplicability)
            .where(TaxonomyApplicability.is_active.is_(True))
            .order_by(TaxonomyApplicability.kind, TaxonomyApplicability.target_id)
        )
    ).scalars():
        applicability.setdefault(row.kind, []).append(row.target_id)

    skill_reqs = (
        await db.execute(
            select(SkillRequirement)
            .where(SkillRequirement.is_active.is_(True))
            .order_by(
                SkillRequirement.collection_type_id,
                SkillRequirement.agent_type_id,
                SkillRequirement.skill_id,
            )
        )
    ).scalars().all()

    bundle = TaxonomyBundle(
        version="",
        kinds=[KindInfo(**k.__dict__) for k in KINDS],
        relations=[RelationInfo(**r.__dict__) for r in RELATIONS],
        items=[TaxonomyItemOut.model_validate(i) for i in items],
        links=[
            TaxonomyLinkOut(relation=l.relation, parent_id=l.parent_id, child_id=l.child_id, meta=l.meta or {})
            for l in links
        ],
        applicability=applicability,
        skill_requirements=[
            SkillRequirementOut(
                collection_type_id=s.collection_type_id,
                agent_type_id=s.agent_type_id,
                skill_id=s.skill_id,
            )
            for s in skill_reqs
        ],
        task_time=await get_task_time_limits(db),
    )
    # Content hash, so the ETag only changes when the data does (not on
    # every cache rebuild).
    bundle.version = hashlib.sha1(bundle.model_dump_json().encode()).hexdigest()[:16]
    return bundle


async def get_bundle(db: AsyncSession) -> TaxonomyBundle:
    global _cache
    if _cache is None:
        _cache = await _load_bundle(db)
    return _cache


_index: Optional["TaxonomyIndex"] = None


async def get_index(db: AsyncSession) -> "TaxonomyIndex":
    """Lookup structure over the current bundle, rebuilt only when the
    bundle version changes."""
    from app.services.taxonomy_index import TaxonomyIndex

    global _index
    bundle = await get_bundle(db)
    if _index is None or _index.version != bundle.version:
        _index = TaxonomyIndex.build(bundle)
    return _index


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
    return slug[:80] or "item"


async def _items_by_id(db: AsyncSession, ids: Iterable[int]) -> dict[int, TaxonomyItem]:
    ids = set(ids)
    if not ids:
        return {}
    rows = (await db.execute(select(TaxonomyItem).where(TaxonomyItem.item_id.in_(ids)))).scalars()
    return {r.item_id: r for r in rows}


FIELD_LABELS = {"name": "name", "code": "code", "description": "description",
                "sort_order": "order", "meta": "details", "is_active": "status"}


def _kind_label(kind: str) -> str:
    k = KIND_BY_CODE.get(kind)
    return k.label if k else kind


def _set_change(before: set[int], after: set[int], names: dict[int, str]) -> Optional[str]:
    """'added A, B; removed C' - None when the set did not change."""
    added = sorted(names.get(i, f"#{i}") for i in after - before)
    removed = sorted(names.get(i, f"#{i}") for i in before - after)
    parts = ([f"added {', '.join(added)}"] if added else []) + ([f"removed {', '.join(removed)}"] if removed else [])
    return "; ".join(parts) or None


async def _names(db: AsyncSession, ids: Iterable[int]) -> dict[int, str]:
    return {i: r.name for i, r in (await _items_by_id(db, ids)).items()}


def _require_kind(items: dict[int, TaxonomyItem], item_id: int, kinds: tuple[str, ...], field: str) -> TaxonomyItem:
    item = items.get(item_id)
    if item is None:
        raise BadRequestError(f"Taxonomy item #{item_id} does not exist.", "taxonomy_item_not_found", field)
    if item.kind not in kinds:
        raise BadRequestError(
            f"'{item.name}' is a {item.kind}, expected {' or '.join(kinds)}.",
            "taxonomy_wrong_kind",
            field,
        )
    return item


# ---------------------------------------------------------------------------
# Items
# ---------------------------------------------------------------------------

async def create_item(db: AsyncSession, payload: TaxonomyItemCreate, actor_id: int) -> TaxonomyItem:
    code = payload.code or _slugify(payload.name)
    exists = (
        await db.execute(
            select(TaxonomyItem.item_id).where(TaxonomyItem.kind == payload.kind, TaxonomyItem.code == code)
        )
    ).scalar_one_or_none()
    if exists is not None:
        raise ConflictError(
            f"A {KIND_BY_CODE[payload.kind].label.lower()} with code '{code}' already exists.",
            "taxonomy_duplicate_code",
            "code",
        )

    sort_order = payload.sort_order
    if sort_order is None:
        current_max = (
            await db.execute(select(func.max(TaxonomyItem.sort_order)).where(TaxonomyItem.kind == payload.kind))
        ).scalar_one()
        sort_order = (current_max or 0) + 10

    row = TaxonomyItem(
        kind=payload.kind,
        code=code,
        name=payload.name,
        description=payload.description,
        sort_order=sort_order,
        meta=payload.meta,
        created_by=actor_id,
        updated_by=actor_id,
    )
    db.add(row)
    await audit.record(
        db, area="taxonomy", action="added", target_type=payload.kind, target_label=payload.name,
        summary=f"Added {_kind_label(payload.kind).lower()} '{payload.name}'", actor_id=actor_id,
        after={"name": payload.name, "code": code, "description": payload.description,
               "sort_order": sort_order, "meta": payload.meta},
    )
    await db.commit()
    await db.refresh(row)
    invalidate()
    return row


async def update_item(
    db: AsyncSession, item_id: int, payload: TaxonomyItemUpdate, actor_id: int
) -> TaxonomyItem:
    row = await db.get(TaxonomyItem, item_id)
    if row is None:
        raise NotFoundError("taxonomy_item")
    values = payload.model_dump(exclude_unset=True)
    old_name = row.name
    snapshot = {k: getattr(row, k) for k in values}
    for key, value in values.items():
        if key in ("name", "description") and isinstance(value, str):
            value = value.strip()
        setattr(row, key, value)
    before, after = audit.diff(snapshot, {k: getattr(row, k) for k in values})
    if not after:
        return row                      # nothing changed: no write, no history row
    row.updated_by = actor_id
    label = _kind_label(row.kind).lower()
    if "is_active" in after:
        action = "restored" if after["is_active"] else "removed"
        summary = f"{action.capitalize()} {label} '{row.name}'"
    else:
        action = "edited"
        summary = f"Edited {label} '{old_name}': " + ", ".join(FIELD_LABELS.get(k, k) for k in after)
    if "name" in after:
        summary += f" (renamed to '{row.name}')" if action == "edited" else f" (was '{old_name}')"
    await audit.record(db, area="taxonomy", action=action, target_type=row.kind, target_label=row.name,
                       summary=summary, before=before, after=after, actor_id=actor_id)
    await db.commit()
    await db.refresh(row)
    invalidate()
    return row


async def delete_item(db: AsyncSession, item_id: int, actor_id: Optional[int] = None) -> None:
    """Permanently delete a taxonomy value and every link/rule pointing at
    it. Refused while any task or recorder still uses it - then it can only
    be switched off (is_active=False), so existing tasks never break."""
    from app.models.task import Task, TaskAttribute
    from app.models.taxonomy import UserSkill

    row = await db.get(TaxonomyItem, item_id)
    if row is None:
        raise NotFoundError("taxonomy_item")
    used_by_tasks = (await db.execute(
        select(func.count()).select_from(
            select(Task.task_id).where(or_(
                Task.agent_type_id == item_id, Task.domain_id == item_id,
                Task.room_id == item_id, Task.operational_focus_id == item_id,
                Task.task_id.in_(select(TaskAttribute.task_id).where(TaskAttribute.item_id == item_id)),
            )).subquery()
        )
    )).scalar_one()
    used_by_users = (await db.execute(
        select(func.count(UserSkill.user_skill_id)).where(UserSkill.skill_id == item_id)
    )).scalar_one()
    if used_by_tasks or used_by_users:
        who = f"{used_by_tasks} task{'s' if used_by_tasks != 1 else ''}" if used_by_tasks else               f"{used_by_users} user{'s' if used_by_users != 1 else ''}"
        raise ConflictError(
            f"{row.name} is used by {who}, so it can't be deleted - keep it removed instead.",
            "taxonomy_item_in_use",
        )

    await db.execute(delete(TaxonomyLink).where(or_(TaxonomyLink.parent_id == item_id, TaxonomyLink.child_id == item_id)))
    await db.execute(delete(TaxonomyApplicability).where(TaxonomyApplicability.target_id == item_id))
    await db.execute(delete(SkillRequirement).where(or_(
        SkillRequirement.collection_type_id == item_id,
        SkillRequirement.agent_type_id == item_id,
        SkillRequirement.skill_id == item_id,
    )))
    await audit.record(
        db, area="taxonomy", action="deleted", target_type=row.kind, target_label=row.name,
        summary=f"Deleted {_kind_label(row.kind).lower()} '{row.name}'", actor_id=actor_id,
        before={"name": row.name, "code": row.code, "description": row.description, "meta": row.meta},
    )
    await db.delete(row)
    await db.commit()
    invalidate()


# ---------------------------------------------------------------------------
# Links / applicability / skill requirements - each "set" call replaces the
# whole active set for its scope: rows not in the new list are deactivated,
# rows in it are inserted or reactivated.
# ---------------------------------------------------------------------------

async def set_links(db: AsyncSession, payload: SetLinksRequest, actor_id: int) -> None:
    rel = RELATION_BY_CODE[payload.relation]
    child_ids = [c.child_id for c in payload.children]
    if len(set(child_ids)) != len(child_ids):
        raise BadRequestError("Each child may only appear once.", "taxonomy_duplicate_child", "children")

    items = await _items_by_id(db, [payload.parent_id, *child_ids])
    _require_kind(items, payload.parent_id, (rel.parent_kind,), "parent_id")
    for cid in child_ids:
        _require_kind(items, cid, (rel.child_kind,), "children")

    old = {cid: meta or {} for cid, meta in (await db.execute(
        select(TaxonomyLink.child_id, TaxonomyLink.meta).where(
            TaxonomyLink.relation == rel.relation, TaxonomyLink.parent_id == payload.parent_id,
            TaxonomyLink.is_active.is_(True)))).all()}
    new = {c.child_id: c.meta or {} for c in payload.children}

    await db.execute(
        update(TaxonomyLink)
        .where(
            TaxonomyLink.relation == rel.relation,
            TaxonomyLink.parent_id == payload.parent_id,
            TaxonomyLink.is_active.is_(True),
            TaxonomyLink.child_id.notin_(child_ids) if child_ids else true(),
        )
        .values(is_active=False, updated_by=actor_id, updated_at=func.now())
    )
    for child in payload.children:
        stmt = pg_insert(TaxonomyLink).values(
            relation=rel.relation,
            parent_id=payload.parent_id,
            child_id=child.child_id,
            meta=child.meta,
            is_active=True,
            created_by=actor_id,
            updated_by=actor_id,
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_taxonomy_links",
            set_=dict(meta=stmt.excluded.meta, is_active=True, updated_by=actor_id, updated_at=func.now()),
        )
        await db.execute(stmt)
    if old != new:
        names = await _names(db, [*old, *new])
        parent = items[payload.parent_id].name
        change = _set_change(set(old), set(new), names)
        retuned = sorted(names.get(i, f"#{i}") for i in set(old) & set(new) if old[i] != new[i])
        if retuned:
            change = "; ".join(filter(None, [change, f"changed details of {', '.join(retuned)}"]))
        await audit.record(
            db, area="taxonomy", action="updated", target_type=rel.relation, target_label=parent,
            summary=f"{rel.label} - {parent}: {change}", actor_id=actor_id,
            before={names.get(i, f"#{i}"): m for i, m in sorted(old.items())},
            after={names.get(i, f"#{i}"): m for i, m in sorted(new.items())},
        )
    await db.commit()
    invalidate()


async def set_applicability(db: AsyncSession, kind: str, target_ids: list[int], actor_id: int) -> None:
    kdef = KIND_BY_CODE.get(kind)
    if kdef is None or not kdef.is_parameter:
        raise BadRequestError(f"'{kind}' is not a parameter kind.", "taxonomy_not_parameter", "kind")
    target_ids = list(dict.fromkeys(target_ids))
    items = await _items_by_id(db, target_ids)
    for tid in target_ids:
        _require_kind(items, tid, APPLICABILITY_TARGET_KINDS, "target_ids")

    old = set((await db.execute(select(TaxonomyApplicability.target_id).where(
        TaxonomyApplicability.kind == kind, TaxonomyApplicability.is_active.is_(True)))).scalars())

    await db.execute(
        update(TaxonomyApplicability)
        .where(
            TaxonomyApplicability.kind == kind,
            TaxonomyApplicability.is_active.is_(True),
            TaxonomyApplicability.target_id.notin_(target_ids) if target_ids else true(),
        )
        .values(is_active=False, updated_by=actor_id, updated_at=func.now())
    )
    for tid in target_ids:
        stmt = pg_insert(TaxonomyApplicability).values(
            kind=kind, target_id=tid, is_active=True, created_by=actor_id, updated_by=actor_id
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_taxonomy_applicability",
            set_=dict(is_active=True, updated_by=actor_id, updated_at=func.now()),
        )
        await db.execute(stmt)
    if old != set(target_ids):
        names = await _names(db, old | set(target_ids))
        await audit.record(
            db, area="taxonomy", action="updated", target_type="applicability", target_label=kdef.label,
            summary=f"{kdef.label} applies to: {_set_change(old, set(target_ids), names)}", actor_id=actor_id,
            before=sorted(names.get(i, f"#{i}") for i in old),
            after=sorted(names.get(i, f"#{i}") for i in target_ids),
        )
    await db.commit()
    invalidate()


async def set_skill_requirements(
    db: AsyncSession, collection_type_id: int, agent_type_id: int, skill_ids: list[int], actor_id: int
) -> None:
    skill_ids = list(dict.fromkeys(skill_ids))
    items = await _items_by_id(db, [collection_type_id, agent_type_id, *skill_ids])
    _require_kind(items, collection_type_id, ("collection_type",), "collection_type_id")
    _require_kind(items, agent_type_id, ("agent_type",), "agent_type_id")
    for sid in skill_ids:
        _require_kind(items, sid, ("skill",), "skill_ids")

    allowed = (
        await db.execute(
            select(TaxonomyLink.link_id).where(
                TaxonomyLink.relation == "collection_agent",
                TaxonomyLink.parent_id == collection_type_id,
                TaxonomyLink.child_id == agent_type_id,
                TaxonomyLink.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if allowed is None and skill_ids:
        raise BadRequestError(
            f"{items[collection_type_id].name} is not allowed for {items[agent_type_id].name}, "
            "so it can't have required skills.",
            "taxonomy_pair_not_allowed",
        )

    old = set((await db.execute(select(SkillRequirement.skill_id).where(
        SkillRequirement.collection_type_id == collection_type_id,
        SkillRequirement.agent_type_id == agent_type_id,
        SkillRequirement.is_active.is_(True)))).scalars())

    await db.execute(
        update(SkillRequirement)
        .where(
            SkillRequirement.collection_type_id == collection_type_id,
            SkillRequirement.agent_type_id == agent_type_id,
            SkillRequirement.is_active.is_(True),
            SkillRequirement.skill_id.notin_(skill_ids) if skill_ids else true(),
        )
        .values(is_active=False, updated_by=actor_id, updated_at=func.now())
    )
    for sid in skill_ids:
        stmt = pg_insert(SkillRequirement).values(
            collection_type_id=collection_type_id,
            agent_type_id=agent_type_id,
            skill_id=sid,
            is_active=True,
            created_by=actor_id,
            updated_by=actor_id,
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_skill_requirements",
            set_=dict(is_active=True, updated_by=actor_id, updated_at=func.now()),
        )
        await db.execute(stmt)
    if old != set(skill_ids):
        names = await _names(db, old | set(skill_ids))
        pair = f"{items[collection_type_id].name} × {items[agent_type_id].name}"
        await audit.record(
            db, area="taxonomy", action="updated", target_type="skill_requirement", target_label=pair,
            summary=f"Required skills for {pair}: {_set_change(old, set(skill_ids), names)}", actor_id=actor_id,
            before=sorted(names.get(i, f"#{i}") for i in old),
            after=sorted(names.get(i, f"#{i}") for i in skill_ids),
        )
    await db.commit()
    invalidate()


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

async def set_task_time_limits(db: AsyncSession, limits: TaskTimeLimits, actor_id: int) -> TaskTimeLimits:
    old = await get_task_time_limits(db)
    if old == limits:
        return limits
    stmt = pg_insert(AppSetting).values(key=TASK_TIME_SETTING_KEY, value=limits.model_dump(), updated_by=actor_id)
    stmt = stmt.on_conflict_do_update(
        index_elements=[AppSetting.key],
        set_=dict(value=stmt.excluded.value, updated_by=actor_id, updated_at=func.now()),
    )
    await db.execute(stmt)
    await audit.record(
        db, area="taxonomy", action="updated", target_type="task_time", target_label="Task time limits",
        summary=f"Task time limits: {old.min}-{old.max} min → {limits.min}-{limits.max} min",
        before=old.model_dump(), after=limits.model_dump(), actor_id=actor_id,
    )
    await db.commit()
    invalidate()
    return limits
