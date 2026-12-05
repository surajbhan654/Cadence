"""Shared helpers for building valid v2 task specs in tests."""

import uuid


class Tx:
    """Taxonomy lookup by (kind, code) over the GET /api/taxonomy bundle."""

    def __init__(self, bundle: dict):
        self.bundle = bundle
        self._ids = {(i["kind"], i["code"]): i["item_id"] for i in bundle["items"]}

    def __call__(self, kind: str, code: str) -> int:
        return self._ids[(kind, code)]


async def load_tx(client, headers) -> Tx:
    r = await client.get("/api/taxonomy", headers=headers)
    assert r.status_code == 200, r.text
    return Tx(r.json())


async def first_category_id(client, headers) -> int:
    r = await client.get("/api/task-categories", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()[0]["task_category_id"]


def spec(tx: Tx, category_id: int, **over) -> dict:
    """PRD sample TSK-RES-001: Human, Ego + Kinematic, Residential kitchen,
    knife, fine motor skill, male / left-handed / young adult."""
    body = {
        "category_id": category_id,
        "collection_type_ids": [tx("collection_type", "egocentric"), tx("collection_type", "kinematic")],
        "agent_type_id": tx("agent_type", "human"),
        "domain_id": tx("domain", "residential"),
        "room_id": tx("room", "kitchen"),
        "object_ids": [tx("object", "knife")],
        "operational_focus_id": tx("operational_focus", "fine_motor_skill"),
        "parameters": {
            "gender": tx("gender", "male"),
            "handedness": tx("handedness", "left"),
            "age_group": tx("age_group", "young_adult"),
            "lighting": tx("lighting", "day"),
        },
        "priority": "P2",
        # unique per call: near-copies of a task in the same room are refused
        "title": f"Dice {uuid.uuid4().hex[:10]} on the board",
        "description": "Chop a cucumber on a wooden board using a left-dominant grasp.",
        "estimated_time_minutes": 5,
    }
    body.update(over)
    return body
