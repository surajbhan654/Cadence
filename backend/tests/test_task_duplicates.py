"""Duplicate / look-alike task check: same or close title in the same room."""

import uuid

from app.api import ai_generate
from app.services import task_duplicates as dup
from tests.helpers import first_category_id, load_tx, spec


def test_normalize_and_similarity():
    assert dup.normalize("  Chop herbs, with a KNIFE!! ") == "chop herbs with a knife"
    assert dup.similarity("Chop herbs with a knife", "chop herbs with a knife") == 1.0
    assert dup.similarity("Chop herbs with a knife", "Chop fresh herbs with knife") >= dup.NEAR_THRESHOLD
    assert dup.similarity("Chop herbs with a knife", "Fold laundry on the bed") < dup.NEAR_THRESHOLD
    twins = dup.batch_twins([("Sweep the floor", 1), ("sweep the floor!", 1), ("Sweep the floor", 2)])
    assert twins[0] is None and twins[1]["index"] == 0 and twins[1]["exact"] and twins[2] is None


async def _make_task(client, admin, title):
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    body = spec(tx, cat, title=title)
    r = await client.post("/api/tasks", json=body, headers=admin)
    assert r.status_code == 201, r.text
    return r.json(), body


async def test_similar_endpoint_finds_exact_and_near(client, login):
    admin = await login("admin")
    word = uuid.uuid4().hex[:8]
    task, body = await _make_task(client, admin, f"Polish {word} brass handles carefully")
    room = body["room_id"]
    items = [
        {"title": f"polish {word} brass handles, carefully!", "room_id": room},       # exact
        {"title": f"Polish {word} brass door handles carefully", "room_id": room},    # near
        {"title": "Totally unrelated thing to do", "room_id": room},
        {"title": f"Polish {word} brass handles carefully", "room_id": room, "exclude_task_id": task["task_id"]},
    ]
    r = await client.post("/api/tasks/similar", headers=admin, json={"items": items})
    assert r.status_code == 200, r.text
    res = r.json()
    assert res[0]["matches"][0]["task_key"] == task["task_key"] and res[0]["matches"][0]["exact"]
    assert res[1]["matches"] and not res[1]["matches"][0]["exact"]
    assert not any(m["task_key"] == task["task_key"] for m in res[2]["matches"])
    assert not any(m["task_key"] == task["task_key"] for m in res[3]["matches"])


async def test_similar_endpoint_security(client, login):
    r = await client.post("/api/tasks/similar", json={"items": [{"title": "x", "room_id": 1}]})
    assert r.status_code in (401, 403)
    h = await login("qa")
    r = await client.post("/api/tasks/similar", headers=h, json={"items": [{"title": "x", "room_id": 1}]})
    assert r.status_code == 403
    admin = await login("admin")
    # SQL-looking / wildcard input is just text (bound parameters)
    r = await client.post("/api/tasks/similar", headers=admin, json={"items": [
        {"title": "'; DROP TABLE tasks; -- %_%", "room_id": 1}]})
    assert r.status_code == 200
    for bad in ({"items": []}, {"items": [{"title": "", "room_id": 1}]},
                {"items": [{"title": "x" * 501, "room_id": 1}]},
                {"items": [{"title": "x", "room_id": 1}] * 21}):
        r = await client.post("/api/tasks/similar", headers=admin, json=bad)
        assert r.status_code == 422


async def test_ai_import_refuses_exact_duplicates(client, login):
    admin = await login("admin")
    word = uuid.uuid4().hex[:8]
    task, body = await _make_task(client, admin, f"Stack {word} plates neatly")
    dup_row = {**body, "title": f"stack {word} plates, neatly"}
    r = await client.post("/api/tasks/bulk-import", headers=admin,
                          json={"source": "ai", "rows": [dup_row], "all_or_nothing": True})
    assert r.status_code == 201
    out = r.json()
    assert not out["created"] and task["task_key"] in out["errors"][0]["error"]

    # two identical rows in one AI batch
    fresh = {**body, "title": f"Water {word} plants by the window"}
    r = await client.post("/api/tasks/bulk-import", headers=admin,
                          json={"source": "ai", "rows": [fresh, fresh], "all_or_nothing": True})
    out = r.json()
    assert not out["created"] and out["errors"][0]["row_index"] == 1


async def test_every_path_refuses_repeats(client, login):
    """The same title in the same room is refused by manual create and by
    sheet rows alike (one rule for every path)."""
    admin = await login("admin")
    word = uuid.uuid4().hex[:8]
    _task, body = await _make_task(client, admin, f"Fold {word} towels")
    r = await client.post("/api/tasks", json=body, headers=admin)
    assert r.status_code == 422 and "already has this title" in r.text
    r = await client.post("/api/tasks/bulk-import", headers=admin, json={"source": "sheet", "rows": [body]})
    assert r.status_code == 201 and not r.json()["created"] and r.json()["errors"]


async def test_ai_drafts_flag_lookalikes_and_regenerate(client, login, monkeypatch):
    admin = await login("admin")
    word = uuid.uuid4().hex[:8]
    task, body = await _make_task(client, admin, f"Dust {word} shelves")
    seen = {}

    async def fake_gemini(prompt, schema):
        seen["prompt"] = prompt
        cat = schema["items"]["properties"]["category"]["enum"][0]
        n = prompt.count('"agent"')
        return [{"title": f"dust {word} shelves!", "description": "d", "category": cat,
                 "estimated_time_minutes": 5}] * n, 1, 1

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    setup = {k: body[k] for k in ("agent_type_id", "collection_type_ids", "domain_id", "room_id",
                                  "object_ids", "operational_focus_id", "parameters")}
    r = await client.post("/api/tasks/ai-generate", headers=admin,
                          json={"count": 2, "setup": setup, "avoid_titles": ["Other draft title"]})
    assert r.status_code == 200, r.text
    d1, d2 = r.json()["drafts"]
    assert d1["room_id"] == body["room_id"]
    assert d1["similar"][0]["task_key"] == task["task_key"] and d1["similar"][0]["exact"]
    assert d1["same_as_draft"] is None and d2["same_as_draft"] == 1
    assert "Other draft title" in seen["prompt"]

    # a tampered setup is held to the task rules
    bad = {**setup, "room_id": 999999}
    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 1, "setup": bad})
    assert r.status_code == 422


async def test_similar_for_recorder_only_matches_own_tasks(client, login):
    admin, rec = await login("admin"), await login("recorder")
    word = uuid.uuid4().hex[:8]
    task, body = await _make_task(client, admin, f"Rinse {word} cups")
    r = await client.post("/api/tasks/similar", headers=rec,
                          json={"items": [{"title": f"Rinse {word} cups", "room_id": body["room_id"]}]})
    assert r.status_code == 200
    assert r.json()[0]["matches"] == []          # admin's task stays invisible to the recorder


async def test_ninety_percent_rule_on_every_path(client, login):
    """>= 90% alike (or the same title) in the same room is refused by manual
    create, edit, sheet and AI; below that it's allowed and graded."""
    admin = await login("admin")
    w = uuid.uuid4().hex[:8]
    base_title = f"Polish the brass door handles {w} carefully"
    near = f"Polish brass door handles {w} carefully"          # one word dropped
    mid = f"Polish brass handles {w}"                          # clearly related
    assert dup.similarity(base_title, near) >= dup.BLOCK_THRESHOLD
    assert dup.NEAR_THRESHOLD <= dup.similarity(base_title, mid) < dup.BLOCK_THRESHOLD

    base, body = await _make_task(client, admin, base_title)

    # manual create: 90%+ refused on the title field, lower allowed
    r = await client.post("/api/tasks", headers=admin, json={**body, "title": near})
    assert r.status_code == 422 and "Too close to" in r.text and base["task_key"] in r.text
    r = await client.post("/api/tasks", headers=admin, json={**body, "title": mid})
    assert r.status_code == 201, r.text
    mid_task = r.json()

    # the check endpoint grades it
    res = (await client.post("/api/tasks/similar", headers=admin,
                             json={"items": [{"title": near, "room_id": body["room_id"]}]})).json()[0]
    assert res["matches"][0]["blocked"] and res["matches"][0]["level"] == "blocked"

    # edit: renaming a task into a near-copy is refused; other edits are fine
    r = await client.patch(f"/api/tasks/{mid_task['task_id']}", headers=admin, json={"title": near})
    assert r.status_code == 422 and "Too close to" in r.text
    r = await client.patch(f"/api/tasks/{mid_task['task_id']}", headers=admin, json={"description": "new steps"})
    assert r.status_code == 200, r.text

    # sheet and AI bulk rows: refused too
    for source in ("sheet", "ai"):
        r = await client.post("/api/tasks/bulk-import", headers=admin,
                              json={"source": source, "rows": [{**body, "title": near}]})
        assert not r.json()["created"] and "Too close to" in r.json()["errors"][0]["error"], source

    # two rows of one batch that are near-copies of each other
    a, b = f"Stack {w} cups in the cupboard", f"Stack {w} cups in the cupboards"
    assert dup.similarity(a, b) >= dup.BLOCK_THRESHOLD
    r = await client.post("/api/tasks/bulk-import", headers=admin, json={
        "source": "sheet", "rows": [{**body, "title": a}, {**body, "title": b}], "all_or_nothing": True})
    assert not r.json()["created"] and r.json()["errors"][0]["row_index"] == 1
