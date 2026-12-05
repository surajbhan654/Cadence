"""
In-memory lookups over the taxonomy bundle - the Python twin of
frontend/src/utils/taxonomy.js. Built once per bundle version (see
crud/taxonomy.get_index) and shared by task validation, AI suggestions and
the diversity engine, so none of them query the taxonomy tables per task.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field

from app.schemas.taxonomy import TaxonomyBundle, TaxonomyItemOut


@dataclass
class TaxonomyIndex:
    bundle: TaxonomyBundle
    by_id: dict[int, TaxonomyItemOut] = field(default_factory=dict)
    by_kind: dict[str, list[TaxonomyItemOut]] = field(default_factory=lambda: defaultdict(list))
    by_code: dict[tuple[str, str], TaxonomyItemOut] = field(default_factory=dict)
    down: dict[tuple[str, int], dict[int, dict]] = field(default_factory=lambda: defaultdict(dict))
    applicability: dict[str, set[int]] = field(default_factory=dict)
    skill_reqs: dict[tuple[int, int], set[int]] = field(default_factory=lambda: defaultdict(set))

    @classmethod
    def build(cls, bundle: TaxonomyBundle) -> "TaxonomyIndex":
        idx = cls(bundle=bundle)
        for item in sorted(bundle.items, key=lambda i: (i.sort_order, i.name)):
            idx.by_id[item.item_id] = item
            idx.by_kind[item.kind].append(item)
            idx.by_code[(item.kind, item.code)] = item
        for link in bundle.links:
            idx.down[(link.relation, link.parent_id)][link.child_id] = link.meta
        idx.applicability = {k: set(v) for k, v in bundle.applicability.items()}
        for r in bundle.skill_requirements:
            idx.skill_reqs[(r.collection_type_id, r.agent_type_id)].add(r.skill_id)
        return idx

    @property
    def version(self) -> str:
        return self.bundle.version

    @property
    def parameter_kinds(self) -> list[str]:
        return [k.kind for k in self.bundle.kinds if k.is_parameter]

    def item(self, item_id: int) -> TaxonomyItemOut | None:
        return self.by_id.get(item_id)

    def code(self, kind: str, code: str) -> TaxonomyItemOut | None:
        return self.by_code.get((kind, code))

    def items(self, kind: str, include_inactive: bool = False) -> list[TaxonomyItemOut]:
        items = self.by_kind.get(kind, [])
        return items if include_inactive else [i for i in items if i.is_active]

    def child_ids(self, relation: str, parent_id: int) -> set[int]:
        return set(self.down.get((relation, parent_id), {}))

    def children(self, relation: str, parent_id: int, include_inactive: bool = False) -> list[TaxonomyItemOut]:
        ids = self.down.get((relation, parent_id), {})
        out = [self.by_id[i] for i in ids if i in self.by_id]
        out = out if include_inactive else [i for i in out if i.is_active]
        return sorted(out, key=lambda i: (i.sort_order, i.name))

    def link_meta(self, relation: str, parent_id: int, child_id: int) -> dict | None:
        return self.down.get((relation, parent_id), {}).get(child_id)

    def is_pair_allowed(self, collection_type_id: int, agent_type_id: int) -> bool:
        return agent_type_id in self.down.get(("collection_agent", collection_type_id), {})

    def applicable_parameter_kinds(self, agent_type_id: int, collection_type_ids: list[int]) -> list[str]:
        out = []
        for kind in self.parameter_kinds:
            targets = self.applicability.get(kind, set())
            if agent_type_id in targets or any(c in targets for c in collection_type_ids):
                out.append(kind)
        return out

    def required_skill_ids(self, collection_type_ids: list[int], agent_type_id: int) -> set[int]:
        ids: set[int] = set()
        for c in collection_type_ids:
            ids |= self.skill_reqs.get((c, agent_type_id), set())
        return ids

    def key_prefix(self, domain_id: int) -> str:
        domain = self.by_id.get(domain_id)
        prefix = (domain.meta or {}).get("key_prefix") if domain else None
        return (prefix or (domain.code[:3] if domain else "GEN")).upper()
