"""Phase 2: task v2 spec - rules, keys, attributes, import, list, manifest,
replication and the legacy migration."""

import asyncio

import asyncpg

from app.core.migrate import _asyncpg_dsn
from tests.helpers import first_category_id, load_tx, spec


async def _ctx(client, login, role="admin"):
    h = await login(role)
    return h, await load_tx(client, h), await first_category_id(client, h)


def _fields(resp) -> set[str]:
    return {e["field"] for e in resp.json().get("errors", [])}


# --------------------------------------------------------------------- rules

async def test_every_rule_violation_reported_at_once(client, login):
    h, tx, cat = await _ctx(client, login)
    bad = spec(
        tx, cat,
        collection_type_ids=[tx("collection_type", "human_guided")],   # X for human
        room_id=tx("room", "warehouse"),                                # not residential
        object_ids=[tx("object", "pallet")],                            # not in warehouse? (it is) -> room error dominates
        operational_focus_id=tx("operational_focus", "safety_protocols"),  # industrial focus
        estimated_time_minutes=30,                                      # > 15
    )
    r = await client.post("/api/tasks", json=bad, headers=h)
    assert r.status_code == 422, r.text
    body = r.json()
    assert body["error"] == "task_spec_invalid"
    assert {"collection_type_ids", "room_id", "operational_focus_id", "estimated_time_minutes"} <= _fields(r)


async def test_object_must_be_in_room(client, login):
    h, tx, cat = await _ctx(client, login)
    r = await client.post("/api/tasks", json=spec(tx, cat, object_ids=[tx("object", "pallet")]), headers=h)
    assert r.status_code == 422
    assert _fields(r) == {"object_ids"}
    assert "Pallet isn't found in Kitchen" in r.json()["message"]


async def test_demographics_rejected_for_drone(client, login):
    h, tx, cat = await _ctx(client, login)
    drone = spec(
        tx, cat,
        agent_type_id=tx("agent_type", "drone"),
        collection_type_ids=[tx("collection_type", "egocentric")],
        parameters={"gender": tx("gender", "female"), "surface_friction": tx("surface_friction", "low")},
    )
    r = await client.post("/api/tasks", json=drone, headers=h)
    assert r.status_code == 422
    assert _fields(r) == {"parameters.gender", "parameters.surface_friction"}


async def test_demographics_allowed_for_human_guided_operator(client, login):
    h, tx, cat = await _ctx(client, login)
    body = spec(
        tx, cat,
        agent_type_id=tx("agent_type", "robo_dog"),
        collection_type_ids=[tx("collection_type", "human_guided")],
        parameters={"gender": tx("gender", "female"), "handedness": tx("handedness", "right")},
    )
    r = await client.post("/api/tasks", json=body, headers=h)
    assert r.status_code == 201, r.text
    skills = set(r.json()["required_skill_ids"])
    assert skills == {tx("skill", "robo_dog_teleoperation"), tx("skill", "vr_haptic_controller")}


async def test_wrong_kind_and_unknown_parameter(client, login):
    h, tx, cat = await _ctx(client, login)
    r = await client.post("/api/tasks", json=spec(
        tx, cat, parameters={"gender": tx("handedness", "left"), "mood": 1},
    ), headers=h)
    assert r.status_code == 422
    assert _fields(r) == {"parameters.gender", "parameters.mood"}


async def test_required_skills_derived_plus_additional(client, login):
    h, tx, cat = await _ctx(client, login)
    extra = tx("skill", "vr_haptic_controller")
    r = await client.post("/api/tasks", json=spec(tx, cat, additional_skill_ids=[extra]), headers=h)
    assert r.status_code == 201, r.text
    assert set(r.json()["required_skill_ids"]) == {tx("skill", "mocap_wearable"), extra}


async def test_time_limits_follow_setting(client, login):
    h, tx, cat = await _ctx(client, login)
    r = await client.post("/api/tasks", json=spec(tx, cat, estimated_time_minutes=20), headers=h)
    assert r.status_code == 422 and _fields(r) == {"estimated_time_minutes"}

    sa = await login("super_admin")
    await client.put("/api/taxonomy/task-time", json={"min": 2, "max": 30}, headers=sa)
    try:
        r = await client.post("/api/tasks", json=spec(tx, cat, estimated_time_minutes=20), headers=h)
        assert r.status_code == 201, r.text
    finally:
        await client.put("/api/taxonomy/task-time", json={"min": 2, "max": 15}, headers=sa)

    # Narrowing the limits later doesn't lock an existing task's other edits.
    r = await client.patch(f"/api/tasks/{r.json()['task_id']}", json={"title": "Renamed"}, headers=h)
    assert r.status_code == 200, r.text


async def test_inactive_value_blocks_new_tasks_but_not_edits(client, login):
    h, tx, cat = await _ctx(client, login)
    task = (await client.post("/api/tasks", json=spec(tx, cat), headers=h)).json()
    knife = tx("object", "knife")
    await client.patch(f"/api/taxonomy/items/{knife}", json={"is_active": False}, headers=h)
    try:
        r = await client.post("/api/tasks", json=spec(tx, cat), headers=h)
        assert r.status_code == 422 and _fields(r) == {"object_ids"}
        r = await client.patch(f"/api/tasks/{task['task_id']}", json={"title": "Still editable"}, headers=h)
        assert r.status_code == 200, r.text
    finally:
        await client.patch(f"/api/taxonomy/items/{knife}", json={"is_active": True}, headers=h)


# ---------------------------------------------------------------------- keys

async def test_keys_are_per_domain_and_unique_under_concurrency(client, login):
    h, tx, cat = await _ctx(client, login)
    industrial = spec(
        tx, cat,
        collection_type_ids=[tx("collection_type", "egocentric")],
        domain_id=tx("domain", "industrial"),
        room_id=tx("room", "warehouse"),
        object_ids=[tx("object", "pallet")],
        operational_focus_id=tx("operational_focus", "heavy_material_handling"),
    )
    results = await asyncio.gather(*[client.post("/api/tasks", json=industrial, headers=h) for _ in range(8)])
    assert all(r.status_code == 201 for r in results), [r.text for r in results]
    keys = [r.json()["task_key"] for r in results]
    assert len(set(keys)) == 8
    assert all(k.startswith("TSK-IND-") for k in keys)


# -------------------------------------------------------------- import/validate

async def test_validate_is_a_dry_run(client, login):
    h, tx, cat = await _ctx(client, login)
    before = (await client.get("/api/tasks", params={"limit": 1}, headers=h)).headers["x-total-count"]
    r = await client.post("/api/tasks/validate", headers=h, json={"rows": [
        spec(tx, cat),
        spec(tx, cat, room_id=tx("room", "warehouse")),
        {"title": "no spec at all"},
    ]})
    assert r.status_code == 200, r.text
    rows = r.json()["rows"]
    assert [x["valid"] for x in rows] == [True, False, False]
    assert rows[0]["key_prefix"] == "RES"
    assert "agent_type_id" in {e["field"] for e in rows[2]["errors"]}
    after = (await client.get("/api/tasks", params={"limit": 1}, headers=h)).headers["x-total-count"]
    assert before == after


async def test_bulk_import_partial_and_all_or_nothing(client, login):
    h, tx, cat = await _ctx(client, login)
    rows = [spec(tx, cat, title="Imported A"), {"broken": True}, spec(tx, cat, title="Imported B")]

    r = await client.post("/api/tasks/bulk-import", headers=h, json={"rows": rows, "all_or_nothing": True})
    assert r.status_code == 201 and r.json()["created"] == []
    assert [e["row_index"] for e in r.json()["errors"]] == [1]

    r = await client.post("/api/tasks/bulk-import", headers=h, json={
        "rows": rows, "source": "ai",
    })
    body = r.json()
    assert [t["title"] for t in body["created"]] == ["Imported A", "Imported B"]
    assert {t["generation_source"] for t in body["created"]} == {"ai"}
    assert {t["generation_batch_id"] for t in body["created"]} == {body["generation_batch_id"]}
    assert {t["status"] for t in body["created"]} == {"approved"}


# -------------------------------------------------------------------- listing

async def test_list_filters_total_and_paging(client, login):
    h, tx, cat = await _ctx(client, login)
    female = tx("gender", "female")
    tag = "zz-list-filter"
    for i in range(3):
        await client.post("/api/tasks", headers=h, json=spec(
            tx, cat, title=f"{tag} {i}",
            parameters={"gender": female, "handedness": tx("handedness", "right")},
        ))
    params = {"search": tag, "item_ids": [female], "domain_id": tx("domain", "residential"), "limit": 2, "sort": "oldest"}
    r = await client.get("/api/tasks", params=params, headers=h)
    assert r.status_code == 200, r.text
    assert r.headers["x-total-count"] == "3"
    assert [t["title"] for t in r.json()] == [f"{tag} 0", f"{tag} 1"]
    r = await client.get("/api/tasks", params={**params, "skip": 2}, headers=h)
    assert [t["title"] for t in r.json()] == [f"{tag} 2"]

    r = await client.get("/api/tasks", params={"search": tag, "item_ids": [tx("gender", "male")]}, headers=h)
    assert r.headers["x-total-count"] == "0"


async def test_list_rejects_oversized_page(client, login):
    h = await login("admin")
    r = await client.get("/api/tasks", params={"limit": 5000}, headers=h)
    assert r.status_code == 422


# ---------------------------------------------------------- manifest / copies

async def test_manifest_matches_prd_shape(client, login):
    h, tx, cat = await _ctx(client, login)
    task = (await client.post("/api/tasks", json=spec(tx, cat, specs={"tool_used": "chef_knife_8inch"}), headers=h)).json()
    r = await client.get(f"/api/tasks/{task['task_id']}/manifest", headers=h)
    assert r.status_code == 200
    m = r.json()
    assert m["task_manifest_id"] == task["task_key"]
    assert m["data_collection_mode"] == ["egocentric", "kinematic"]
    assert m["agent_type"] == "human"
    assert m["environment"]["domain"] == "residential" and m["environment"]["room_type"] == "kitchen"
    assert m["diversity_parameters"] == {"demographic_gender": "male", "handedness": "left", "age_bracket": "young_adult"}
    assert m["task_specification"]["target_objects"] == ["knife"]
    assert m["task_specification"]["duration_target_sec"] == 300
    assert m["task_specification"]["tool_used"] == "chef_knife_8inch"


async def test_replicate_with_diversity_override(client, login):
    h, tx, cat = await _ctx(client, login)
    parent = (await client.post("/api/tasks", json=spec(tx, cat), headers=h)).json()
    r = await client.post(f"/api/tasks/{parent['task_id']}/replicate", headers=h, json={
        "description": "Same task, right-handed senior operator.",
        "parameters": {"gender": tx("gender", "female"), "handedness": tx("handedness", "right"),
                       "age_group": tx("age_group", "senior")},
    })
    assert r.status_code == 201, r.text
    copy = r.json()
    assert copy["task_key"] == f"{parent['task_key']}-C01"
    assert copy["parameters"]["handedness"] == tx("handedness", "right")
    assert copy["room_id"] == parent["room_id"]

    bad = await client.post(f"/api/tasks/{parent['task_id']}/replicate", headers=h, json={
        "description": "x", "room_id": tx("room", "warehouse"),
    })
    assert bad.status_code == 422 and "room_id" in _fields(bad)


# --------------------------------------------------------------------- legacy

async def test_legacy_tasks_migrated(client, login):
    """A task written before v2 (office/outdoor environment, no taxonomy
    spec) is mapped by the backfill that runs on every boot."""
    from app.core.migrate import run_migrations

    h, tx, _cat = await _ctx(client, login)
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        await conn.execute("""
            INSERT INTO tasks (task_key, category_id, environment, priority, task_type, title,
                               description, estimated_time_minutes, status, created_by, updated_by)
            SELECT 'TASK-LEG', task_category_id, 'office', 'P2', 'general', 'Wipe down office desks',
                   'Clean all desks.', 5, 'approved', 1, 1
            FROM task_categories WHERE name = 'cleaning'
            ON CONFLICT (task_key) DO NOTHING
        """)
    finally:
        await conn.close()
    await run_migrations()

    r = await client.get("/api/tasks", params={"search": "TASK-LEG"}, headers=h)
    migrated = r.json()[0]
    assert "is_legacy" not in migrated  # no "needs review" concept is exposed
    assert migrated["agent_type_id"] == tx("agent_type", "human")
    assert migrated["collection_type_ids"] == [tx("collection_type", "egocentric")]
    assert migrated["domain_id"] and migrated["room_id"]
    assert migrated["required_skill_ids"] == [tx("skill", "mocap_wearable")]

    # Migration leaves the task complete - its domain's operational focus is
    # filled in - so it can be edited like any other task straight away.
    domain_focus = {
        l["child_id"] for l in tx.bundle["links"]
        if l["relation"] == "domain_focus" and l["parent_id"] == migrated["domain_id"]
    }
    assert migrated["operational_focus_id"] in domain_focus
    r = await client.patch(f"/api/tasks/{migrated['task_id']}", json={"title": "Wipe desks"}, headers=h)
    assert r.status_code == 200, r.text


async def test_legacy_migration_is_idempotent():
    """Re-running alter.sql's backfill (every boot does) must not duplicate
    attribute rows or re-flag completed tasks."""
    from app.core.migrate import run_migrations

    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        before = await conn.fetchval("SELECT count(*) FROM task_attributes")
        await run_migrations()
        after = await conn.fetchval("SELECT count(*) FROM task_attributes")
        assert before == after
    finally:
        await conn.close()


# ---------------------------------------------------------------- dashboard

async def test_dashboard_total_matches_task_list(client, login):
    h = await login("admin")
    listed = (await client.get("/api/tasks", params={"limit": 1}, headers=h)).headers["x-total-count"]
    summary = (await client.get("/api/dashboard/summary", headers=h)).json()
    assert str(summary["total_tasks"]) == listed


async def test_demo_tasks_are_v2_and_seeded_once(client, login):
    """demo_tasks.sql: PRD-style demo tasks in the current format, valid
    under the task rules, never duplicated by later boots."""
    from app.core.migrate import run_migrations

    h, tx, _cat = await _ctx(client, login)
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        count = "SELECT count(*) FROM tasks WHERE specs ? 'demo_code'"
        before = await conn.fetchval(count)
        assert before == 12
        await run_migrations()
        assert await conn.fetchval(count) == before
        # no pre-v2 demo rows on a fresh install
        assert await conn.fetchval("SELECT count(*) FROM tasks WHERE task_key LIKE 'TASK-00%'") == 0
        ids = [r["task_id"] for r in await conn.fetch("SELECT task_id FROM tasks WHERE specs ? 'demo_code'")]
    finally:
        await conn.close()

    rows = []
    for tid in ids:
        t = (await client.get(f"/api/tasks/{tid}", headers=h)).json()
        assert t["task_key"].startswith(("TSK-RES-", "TSK-COM-", "TSK-IND-"))
        rows.append({k: t[k] for k in (
            "category_id", "collection_type_ids", "agent_type_id", "domain_id", "room_id", "object_ids",
            "operational_focus_id", "parameters", "priority", "title", "description", "estimated_time_minutes",
        )})
    r = await client.post("/api/tasks/validate", json={"rows": rows}, headers=h)
    assert r.json()["invalid_count"] == 0, r.json()


async def test_dashboard_breakdowns_add_up_and_demo_activity(client, login):
    h = await login("admin")
    s = (await client.get("/api/dashboard/summary", headers=h)).json()
    for key in ("by_domain", "by_agent", "by_source"):
        assert sum(r["count"] for r in s[key]) == s["total_tasks"], key
    assert [r["key"] for r in s["by_source"]] == ["manual", "sheet", "ai"]
    # demo activity: one task in each workflow state
    assert s["open_assignments"] >= 3       # 2 assigned + 1 in progress + 1 rework (back in progress)
    assert s["awaiting_qa"] >= 1
    assert s["completed"] >= 1
    assert s["rework_needed"] >= 1
    rows = (await client.get("/api/assignments", headers=h)).json()
    assert all(r["task_agent_type_id"] and r["task_domain_id"] for r in rows)


async def test_deleting_a_task_closes_its_open_work(client, login):
    admin = await login("admin")
    tx = await load_tx(client, admin)
    cat = await first_category_id(client, admin)
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-close-work"), headers=admin)).json()
    users = (await client.get("/api/users", params={"role": "recorder", "limit": 5}, headers=admin)).json()
    r = await client.post("/api/assignments", headers=admin, json={
        "task_id": task["task_id"], "recorder_id": users[0]["user_id"],
    })
    assert r.status_code in (200, 201), r.text
    before = (await client.get("/api/dashboard/summary", headers=admin)).json()["open_assignments"]

    assert (await client.delete(f"/api/tasks/{task['task_id']}", headers=admin)).status_code == 204
    after = (await client.get("/api/dashboard/summary", headers=admin)).json()["open_assignments"]
    assert after == before - 1
    listed = (await client.get("/api/assignments", params={"task_id": task["task_id"]}, headers=admin)).json()
    assert listed == []


async def test_selection_matches_list_across_pages(client, login):
    """GET /tasks/selection = every task the list would show under the same
    filters (all pages), with assignment state and unassigned copies."""
    h, tx, cat = await _ctx(client, login)
    tag = "zz-selectall"
    a = (await client.post("/api/tasks", json=spec(tx, cat, title=f"{tag} a"), headers=h)).json()
    b = (await client.post("/api/tasks", json=spec(tx, cat, title=f"{tag} b"), headers=h)).json()
    c1 = (await client.post(f"/api/tasks/{a['task_id']}/replicate", headers=h, json={"description": "copy 1"})).json()
    c2 = (await client.post(f"/api/tasks/{a['task_id']}/replicate", headers=h, json={"description": "copy 2"})).json()
    recorder = (await client.get("/api/users", params={"role": "recorder", "limit": 1}, headers=h)).json()[0]
    for tid in (b["task_id"], c2["task_id"]):
        r = await client.post("/api/assignments", headers=h, json={"task_id": tid, "recorder_id": recorder["user_id"]})
        assert r.status_code in (200, 201), r.text

    sel = (await client.get("/api/tasks/selection", params={"search": tag}, headers=h)).json()
    by_id = {i["task_id"]: i for i in sel["items"]}
    assert set(by_id) == {a["task_id"], b["task_id"]}          # roots only, copies never listed as rows
    assert by_id[a["task_id"]]["is_assigned"] is False
    assert by_id[b["task_id"]]["is_assigned"] is True
    assert by_id[a["task_id"]]["copy_count"] == 2
    assert by_id[a["task_id"]]["unassigned_copy_ids"] == [c1["task_id"]]   # the assigned copy is left out

    # Same set as the list under the same filters, however it's paged.
    page = await client.get("/api/tasks", params={"search": tag, "limit": 1}, headers=h)
    assert int(page.headers["x-total-count"]) == len(sel["items"])
    un = (await client.get("/api/tasks/selection", params={"search": tag, "effective_status": "draft"}, headers=h)).json()
    assert [i["task_id"] for i in un["items"]] == [a["task_id"]]

    # Needs the list permission like the list itself.
    assert (await client.get("/api/tasks/selection")).status_code in (401, 403)


async def test_replicate_locks_task_identity(client, login):
    """A copy is the same task under other conditions: title, category,
    priority, setup, domain and focus can't be changed; description is optional."""
    h, tx, cat = await _ctx(client, login)
    parent = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-lock-parent", priority="P1"), headers=h)).json()
    other_cat = next(c["task_category_id"] for c in (await client.get("/api/task-categories", params={"limit": 200}, headers=h)).json()
                     if c["task_category_id"] != parent["category_id"])
    r = await client.post(f"/api/tasks/{parent['task_id']}/replicate", headers=h, json={
        "title": "renamed", "category_id": other_cat, "priority": "P3",
        "domain_id": tx("domain", "industrial"),
        "parameters": {"handedness": tx("handedness", "left")},
    })
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["title"] == parent["title"] and c["category_id"] == parent["category_id"]
    assert c["priority"] == parent["priority"] and c["domain_id"] == parent["domain_id"]
    assert c["operational_focus_id"] == parent["operational_focus_id"]
    assert c["description"] == parent["description"]          # empty -> original's
    assert c["parameters"]["handedness"] == tx("handedness", "left")
    assert c["task_key"].startswith(parent["task_key"])
