"""Task Taxonomy change history: one row per real change, read-only."""

import uuid

import asyncpg
import pytest

from app.core.migrate import _asyncpg_dsn


async def _total(client, h, **params) -> int:
    r = await client.get("/api/taxonomy/history", headers=h, params={"limit": 1, **params})
    assert r.status_code == 200, r.text
    return int(r.headers["x-total-count"])


async def _latest(client, h):
    r = await client.get("/api/taxonomy/history", headers=h, params={"limit": 1})
    return r.json()[0]


async def _item(client, h, kind, code):
    b = (await client.get("/api/taxonomy", headers=h)).json()
    return next(i for i in b["items"] if i["kind"] == kind and i["code"] == code)


async def test_every_change_writes_one_row_and_no_ops_write_none(client, login):
    h = await login("admin")
    name = f"Attic {uuid.uuid4().hex[:6]}"
    n = await _total(client, h)

    # added
    r = await client.post("/api/taxonomy/items", headers=h, json={"kind": "room", "name": name})
    assert r.status_code == 201, r.text
    item = r.json()
    assert await _total(client, h) == n + 1
    e = await _latest(client, h)
    assert e["action"] == "added" and e["target_type"] == "room" and e["target_label"] == name
    assert e["changed_by_name"] and e["after"]["name"] == name and e["before"] is None

    # edited - only the changed field is kept
    r = await client.patch(f"/api/taxonomy/items/{item['item_id']}", headers=h,
                           json={"name": name, "description": "Top floor"})
    assert r.status_code == 200
    e = await _latest(client, h)
    assert e["action"] == "edited" and e["before"] == {"description": ""} and e["after"] == {"description": "Top floor"}
    assert await _total(client, h) == n + 2

    # saving the same values again: nothing logged
    await client.patch(f"/api/taxonomy/items/{item['item_id']}", headers=h, json={"description": "Top floor"})
    assert await _total(client, h) == n + 2

    # removed / restored
    await client.patch(f"/api/taxonomy/items/{item['item_id']}", headers=h, json={"is_active": False})
    assert (await _latest(client, h))["action"] == "removed"
    await client.patch(f"/api/taxonomy/items/{item['item_id']}", headers=h, json={"is_active": True})
    assert (await _latest(client, h))["action"] == "restored"

    # links: added / removed child names in the summary; same set again is a no-op
    domain = await _item(client, h, "domain", "residential")
    b = (await client.get("/api/taxonomy", headers=h)).json()
    rooms = [l["child_id"] for l in b["links"] if l["relation"] == "domain_room" and l["parent_id"] == domain["item_id"]]
    body = {"relation": "domain_room", "parent_id": domain["item_id"],
            "children": [{"child_id": c} for c in rooms + [item["item_id"]]]}
    assert (await client.put("/api/taxonomy/links", headers=h, json=body)).status_code == 204
    e = await _latest(client, h)
    assert e["target_type"] == "domain_room" and f"added {name}" in e["summary"]
    before = await _total(client, h)
    await client.put("/api/taxonomy/links", headers=h, json=body)
    assert await _total(client, h) == before
    await client.put("/api/taxonomy/links", headers=h, json={**body, "children": [{"child_id": c} for c in rooms]})
    assert f"removed {name}" in (await _latest(client, h))["summary"]

    # task time limits
    await client.put("/api/taxonomy/task-time", headers=h, json={"min": 3, "max": 15})
    e = await _latest(client, h)
    assert e["target_type"] == "task_time" and e["before"] == {"min": 2, "max": 15} and e["after"] == {"min": 3, "max": 15}
    before = await _total(client, h)
    await client.put("/api/taxonomy/task-time", headers=h, json={"min": 3, "max": 15})
    assert await _total(client, h) == before
    await client.put("/api/taxonomy/task-time", headers=h, json={"min": 2, "max": 15})

    # deleted (unused value)
    assert (await client.delete(f"/api/taxonomy/items/{item['item_id']}", headers=h)).status_code == 204
    e = await _latest(client, h)
    assert e["action"] == "deleted" and e["before"]["name"] == name

    # categories
    cname = f"Cat {uuid.uuid4().hex[:6]}"
    r = await client.post("/api/task-categories", headers=h, json={"name": cname, "description": "d"})
    assert r.status_code == 201, r.text
    assert (await _latest(client, h))["target_type"] == "category"
    before = await _total(client, h)
    await client.patch(f"/api/task-categories/{r.json()['task_category_id']}", headers=h, json={"description": "d"})
    assert await _total(client, h) == before

    # filters
    assert await _total(client, h, action="deleted", target_type="room") >= 1
    me = (await client.get("/api/taxonomy/history/people", headers=h)).json()
    assert me and await _total(client, h, changed_by=me[0]["user_id"]) >= 1


async def test_failed_change_writes_nothing(client, login):
    h = await login("admin")
    n = await _total(client, h)
    r = await client.post("/api/taxonomy/items", headers=h, json={"kind": "room", "name": "Kitchen"})
    assert r.status_code == 409
    assert await _total(client, h) == n


async def test_history_needs_taxonomy_manage(client, login):
    assert (await client.get("/api/taxonomy/history")).status_code in (401, 403)
    for role in ("recorder", "qa"):
        h = await login(role)
        assert (await client.get("/api/taxonomy/history", headers=h)).status_code == 403
        assert (await client.get("/api/taxonomy/history/people", headers=h)).status_code == 403
    h = await login("admin")
    assert (await client.get("/api/taxonomy/history", headers=h, params={"action": "hacked"})).status_code == 422
    assert (await client.get("/api/taxonomy/history", headers=h, params={"limit": 1000})).status_code == 422


async def test_history_is_append_only():
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        await conn.execute("""INSERT INTO audit_log (area, action, target_type, target_label, summary)
                              VALUES ('test', 'added', 'room', 'x', 'x')""")
        with pytest.raises(asyncpg.RaiseError):
            await conn.execute("UPDATE audit_log SET summary = 'changed' WHERE area = 'test'")
        with pytest.raises(asyncpg.RaiseError):
            await conn.execute("DELETE FROM audit_log WHERE area = 'test'")
    finally:
        await conn.close()
