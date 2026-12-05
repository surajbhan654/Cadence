"""Behaviour of the task API that must survive every rework (auth, CRUD,
delete rules, list scoping). Update deliberately when a behaviour is meant
to change, never just to make a test pass."""

from tests.helpers import first_category_id, load_tx, spec


async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200


async def test_tasks_require_auth(client):
    r = await client.get("/api/tasks")
    assert r.status_code in (401, 403)


async def test_admin_create_get_list_task(client, login):
    h = await login("admin")
    tx = await load_tx(client, h)
    cat = await first_category_id(client, h)

    r = await client.post("/api/tasks", json=spec(tx, cat), headers=h)
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["task_key"].startswith("TSK-RES-")
    assert task["effective_status"] == "draft"
    assert task["generation_source"] == "manual"

    r = await client.get(f"/api/tasks/{task['task_id']}", headers=h)
    assert r.status_code == 200
    assert r.json()["title"].startswith("Dice ")

    r = await client.get("/api/tasks", params={"search": task["task_key"]}, headers=h)
    assert r.status_code == 200
    assert [t["task_id"] for t in r.json()] == [task["task_id"]]
    assert r.headers["x-total-count"] == "1"


async def test_qa_cannot_create_task(client, login):
    h = await login("qa")
    r = await client.post("/api/tasks", json={"title": "x"}, headers=h)
    assert r.status_code == 403


async def test_delete_own_draft_task(client, login):
    h = await login("admin")
    tx = await load_tx(client, h)
    cat = await first_category_id(client, h)
    task = (await client.post("/api/tasks", json=spec(tx, cat), headers=h)).json()
    r = await client.delete(f"/api/tasks/{task['task_id']}", headers=h)
    assert r.status_code == 204
    r = await client.get("/api/tasks", params={"search": task["task_key"]}, headers=h)
    assert r.json() == []


async def test_status_change_and_patch_plain_fields(client, login):
    h = await login("admin")
    tx = await load_tx(client, h)
    cat = await first_category_id(client, h)
    task = (await client.post("/api/tasks", json=spec(tx, cat), headers=h)).json()
    r = await client.post(f"/api/tasks/{task['task_id']}/status", json={"status": "approved"}, headers=h)
    assert r.status_code == 200 and r.json()["status"] == "approved"
    r = await client.patch(f"/api/tasks/{task['task_id']}", json={"priority": "P0"}, headers=h)
    assert r.status_code == 200 and r.json()["priority"] == "P0"


# ---- AI generate endpoint: must be protected (Phase 0 security fix) ----

async def test_ai_generate_requires_auth(client):
    r = await client.post("/api/tasks/ai-generate", json={"category_id": 1, "count": 1})
    assert r.status_code in (401, 403)


async def test_ai_generate_requires_create_permission(client, login):
    h = await login("qa")
    r = await client.post("/api/tasks/ai-generate", json={"category_id": 1, "count": 1}, headers=h)
    assert r.status_code == 403
