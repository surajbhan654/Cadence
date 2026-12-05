"""Coverage counts for 'AI suggestion' (balanced picks): counts only, the
same permission as Generate with AI, cached briefly."""

from app.services import task_coverage
from tests.helpers import first_category_id, load_tx, spec


async def test_coverage_counts_and_security(client, login):
    admin = await login("admin")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)

    # who may read it
    assert (await client.get("/api/tasks/coverage")).status_code in (401, 403)
    for role in ("qa", "recorder"):
        assert (await client.get("/api/tasks/coverage", headers=await login(role))).status_code == 403

    task_coverage.reset_cache()
    before = (await client.get("/api/tasks/coverage", headers=admin)).json()
    body = spec(tx, cat)
    assert (await client.post("/api/tasks", json=body, headers=admin)).status_code == 201

    # cached: the same answer within the minute
    assert (await client.get("/api/tasks/coverage", headers=admin)).json() == before

    task_coverage.reset_cache()
    after = (await client.get("/api/tasks/coverage", headers=admin)).json()
    room, agent = str(body["room_id"]), str(body["agent_type_id"])
    assert after["total"] == before["total"] + 1
    assert after["items"][room] == before["items"].get(room, 0) + 1
    assert after["items"][agent] == before["items"].get(agent, 0) + 1
    obj = str(body["object_ids"][0])
    assert after["items"][obj] == before["items"].get(obj, 0) + 1
    assert after["categories"][str(cat)] == before["categories"].get(str(cat), 0) + 1

    # numbers only - no task text, keys or people
    assert set(after) == {"items", "categories", "total", "cached_for_seconds"}
    assert all(k.isdigit() and isinstance(v, int) for k, v in after["items"].items())
