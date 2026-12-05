"""Phase 1: task taxonomy (master data), its admin API and settings."""

import asyncpg

from app.core.migrate import _asyncpg_dsn, run_migrations
from app.core.permissions import sync_default_role_permissions, sync_permissions
from app.crud import taxonomy as taxonomy_crud


async def _bundle(client, headers):
    r = await client.get("/api/taxonomy", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _item(bundle, kind, code):
    return next(i for i in bundle["items"] if i["kind"] == kind and i["code"] == code)


def _children(bundle, relation, parent_id):
    return {l["child_id"] for l in bundle["links"] if l["relation"] == relation and l["parent_id"] == parent_id}


async def test_bundle_seeded_from_prd(client, login):
    b = await _bundle(client, await login("recorder"))  # any signed-in user may read
    by_kind = {}
    for i in b["items"]:
        by_kind.setdefault(i["kind"], set()).add(i["code"])

    # Exactly the client PRD's Module A - nothing extra.
    assert by_kind["collection_type"] == {"egocentric", "kinematic", "human_guided"}
    assert len(by_kind["room"]) == 12
    assert by_kind["agent_type"] == {"human", "robo_dog", "drone", "industrial_arm"}
    assert by_kind["domain"] == {"residential", "commercial", "industrial"}
    assert _item(b, "domain", "residential")["meta"]["key_prefix"] == "RES"
    assert b["task_time"] == {"min": 2, "max": 15}


async def test_collection_agent_matrix(client, login):
    b = await _bundle(client, await login("admin"))
    human = _item(b, "agent_type", "human")["item_id"]
    allowed_for_human = {
        l["parent_id"] for l in b["links"] if l["relation"] == "collection_agent" and l["child_id"] == human
    }
    codes = {i["code"] for i in b["items"] if i["item_id"] in allowed_for_human}
    # Human-Guided is the X for a human agent in the agreed matrix.
    assert codes == {"egocentric", "kinematic"}
    assert sum(1 for l in b["links"] if l["relation"] == "collection_agent") == 11


async def test_many_to_many_object_in_several_domains(client, login):
    b = await _bundle(client, await login("admin"))
    cleaning = _item(b, "object", "cleaning_equipment")["item_id"]
    rooms_with_cleaning = {
        l["parent_id"] for l in b["links"] if l["relation"] == "room_object" and l["child_id"] == cleaning
    }
    domains = {
        l["parent_id"] for l in b["links"]
        if l["relation"] == "domain_room" and l["child_id"] in rooms_with_cleaning
    }
    assert len(domains) >= 2


async def test_applicability_demographics_only_for_humans(client, login):
    b = await _bundle(client, await login("admin"))
    targets = {i["item_id"]: (i["kind"], i["code"]) for i in b["items"]}
    gender = {targets[t] for t in b["applicability"]["gender"]}
    assert gender == {("agent_type", "human"), ("collection_type", "human_guided")}
    friction = {targets[t][1] for t in b["applicability"]["surface_friction"]}
    assert "drone" not in friction


async def test_etag_returns_304_when_unchanged(client, login):
    h = await login("admin")
    r = await client.get("/api/taxonomy", headers=h)
    etag = r.headers["etag"]
    r2 = await client.get("/api/taxonomy", headers={**h, "If-None-Match": etag})
    assert r2.status_code == 304


async def test_manage_requires_permission(client, login):
    h = await login("recorder")
    r = await client.post("/api/taxonomy/items", json={"kind": "room", "name": "Garden"}, headers=h)
    assert r.status_code == 403


async def test_admin_creates_item_and_etag_changes(client, login):
    h = await login("admin")
    before = (await client.get("/api/taxonomy", headers=h)).headers["etag"]

    r = await client.post("/api/taxonomy/items", json={"kind": "room", "name": "Home Office"}, headers=h)
    assert r.status_code == 201, r.text
    assert r.json()["code"] == "home_office"

    after = (await client.get("/api/taxonomy", headers=h)).headers["etag"]
    assert before != after

    dup = await client.post("/api/taxonomy/items", json={"kind": "room", "name": "Home office"}, headers=h)
    assert dup.status_code == 409


async def test_unknown_kind_rejected(client, login):
    h = await login("admin")
    r = await client.post("/api/taxonomy/items", json={"kind": "planet", "name": "Mars"}, headers=h)
    assert r.status_code == 422


async def test_set_links_replaces_set_and_checks_kinds(client, login):
    h = await login("admin")
    b = await _bundle(client, h)
    residential = _item(b, "domain", "residential")["item_id"]
    kitchen = _item(b, "room", "kitchen")["item_id"]
    bedroom = _item(b, "room", "bedroom")["item_id"]
    knife = _item(b, "object", "knife")["item_id"]
    original = _children(b, "domain_room", residential)

    # wrong kind on the child side
    r = await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": residential, "children": [{"child_id": knife}],
    })
    assert r.status_code == 400

    r = await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": residential,
        "children": [{"child_id": kitchen}, {"child_id": bedroom}],
    })
    assert r.status_code == 204
    assert _children(await _bundle(client, h), "domain_room", residential) == {kitchen, bedroom}

    # restore
    r = await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": residential,
        "children": [{"child_id": c} for c in original],
    })
    assert r.status_code == 204
    assert _children(await _bundle(client, h), "domain_room", residential) == original


async def test_seed_does_not_resurrect_admin_removals(client, login):
    h = await login("admin")
    b = await _bundle(client, h)
    commercial = _item(b, "domain", "commercial")["item_id"]
    original = _children(b, "domain_room", commercial)
    keep = sorted(original)[:1]

    await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": commercial, "children": [{"child_id": c} for c in keep],
    })
    await run_migrations()  # what every backend boot does
    taxonomy_crud.invalidate()
    assert _children(await _bundle(client, h), "domain_room", commercial) == set(keep)

    await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": commercial, "children": [{"child_id": c} for c in original],
    })


async def test_applicability_rejects_non_parameter_kind(client, login):
    h = await login("admin")
    r = await client.put("/api/taxonomy/applicability/domain", json={"target_ids": []}, headers=h)
    assert r.status_code == 400


async def test_skill_requirements_only_for_allowed_pairs(client, login):
    h = await login("admin")
    b = await _bundle(client, h)
    hg = _item(b, "collection_type", "human_guided")["item_id"]
    human = _item(b, "agent_type", "human")["item_id"]
    skill = _item(b, "skill", "mocap_wearable")["item_id"]
    r = await client.put("/api/taxonomy/skill-requirements", headers=h, json={
        "collection_type_id": hg, "agent_type_id": human, "skill_ids": [skill],
    })
    assert r.status_code == 400


async def test_task_time_limits_admin_and_super_admin(client, login):
    recorder = await login("recorder")
    r = await client.put("/api/taxonomy/task-time", json={"min": 3, "max": 20}, headers=recorder)
    assert r.status_code == 403

    admin = await login("admin")
    r = await client.put("/api/taxonomy/task-time", json={"min": 5, "max": 5}, headers=admin)
    assert r.status_code == 422  # min must be < max

    r = await client.put("/api/taxonomy/task-time", json={"min": 3, "max": 20}, headers=admin)
    assert r.status_code == 200
    assert (await _bundle(client, admin))["task_time"] == {"min": 3, "max": 20}

    sa = await login("super_admin")
    r = await client.put("/api/taxonomy/task-time", json={"min": 2, "max": 15}, headers=sa)
    assert r.status_code == 200


async def test_new_permission_granted_to_existing_admin_role():
    """A permission shipped after first boot must still reach roles whose
    defaults include it, even though those roles already have permissions."""
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        await conn.execute("""
            DELETE FROM role_permissions WHERE permission_id =
                (SELECT permission_id FROM permissions WHERE code = 'taxonomy.manage');
            DELETE FROM permissions WHERE code = 'taxonomy.manage';
        """)
        new_codes = await sync_permissions()
        assert new_codes == {"taxonomy.manage"}
        await sync_default_role_permissions(new_codes)
        granted = await conn.fetch("""
            SELECT r.name FROM role_permissions rp
            JOIN roles r ON r.role_id = rp.role_id
            JOIN permissions p ON p.permission_id = rp.permission_id
            WHERE p.code = 'taxonomy.manage' AND rp.is_active
        """)
        assert {g["name"] for g in granted} >= {"admin"}
        assert "recorder" not in {g["name"] for g in granted}
    finally:
        await conn.close()


async def test_prd_cleanup_on_an_older_database(client, login):
    """A DB seeded by an earlier build (extra collection types / rooms) is
    brought back to PRD values once: extras switched off, tasks moved to
    the nearest PRD room, and an admin's later re-enable is respected."""
    h = await login("admin")
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        await conn.execute("""
            INSERT INTO taxonomy_items (kind, code, name) VALUES
                ('collection_type', 'synthetic', 'Synthetic'), ('room', 'garden', 'Garden')
            ON CONFLICT (kind, code) DO UPDATE SET is_active = TRUE;
            INSERT INTO taxonomy_links (relation, parent_id, child_id)
            SELECT 'domain_room', d.item_id, r.item_id FROM taxonomy_items d, taxonomy_items r
            WHERE d.kind = 'domain' AND d.code = 'residential' AND r.kind = 'room' AND r.code = 'garden'
            ON CONFLICT DO NOTHING;
            DELETE FROM app_settings WHERE key = 'migration.prd_taxonomy_cleanup';
        """)
        garden = await conn.fetchval("SELECT item_id FROM taxonomy_items WHERE kind='room' AND code='garden'")
        task_id = await conn.fetchval("SELECT task_id FROM tasks WHERE is_active ORDER BY task_id LIMIT 1")
        old_room = await conn.fetchval("SELECT room_id FROM tasks WHERE task_id = $1", task_id)
        await conn.execute("UPDATE tasks SET room_id = $1 WHERE task_id = $2", garden, task_id)

        await run_migrations()
        taxonomy_crud.invalidate()

        active = await conn.fetch(
            "SELECT code, is_active FROM taxonomy_items WHERE code IN ('synthetic', 'garden')")
        assert {r["code"]: r["is_active"] for r in active} == {"synthetic": False, "garden": False}
        garage = await conn.fetchval("SELECT item_id FROM taxonomy_items WHERE kind='room' AND code='garage'")
        assert await conn.fetchval("SELECT room_id FROM tasks WHERE task_id = $1", task_id) == garage
        b = await _bundle(client, h)
        assert garden not in _children(b, "domain_room", _item(b, "domain", "residential")["item_id"])

        # admin re-enables it on purpose -> the cleanup never runs again
        await conn.execute("UPDATE taxonomy_items SET is_active = TRUE WHERE code = 'synthetic'")
        await run_migrations()
        assert await conn.fetchval("SELECT is_active FROM taxonomy_items WHERE code = 'synthetic'") is True
    finally:
        await conn.execute("UPDATE tasks SET room_id = $1 WHERE task_id = $2", old_room, task_id)
        await conn.execute("UPDATE taxonomy_items SET is_active = FALSE WHERE code IN ('synthetic', 'garden')")
        taxonomy_crud.invalidate()
        await conn.close()


async def test_delete_item_only_when_unused(client, login):
    h = await login("admin")
    r = await client.post("/api/taxonomy/items", json={"kind": "room", "name": "Temp Delete Room"}, headers=h)
    room = r.json()["item_id"]
    b = await _bundle(client, h)
    residential = _item(b, "domain", "residential")["item_id"]
    await client.put("/api/taxonomy/links", headers=h, json={
        "relation": "domain_room", "parent_id": residential,
        "children": [{"child_id": c} for c in _children(b, "domain_room", residential) | {room}],
    })

    r = await client.delete(f"/api/taxonomy/items/{room}", headers=h)
    assert r.status_code == 204, r.text
    b = await _bundle(client, h)
    assert room not in {i["item_id"] for i in b["items"]}
    assert room not in _children(b, "domain_room", residential)

    # a value tasks use can't be deleted - only removed
    kitchen = _item(b, "room", "kitchen")["item_id"]
    r = await client.delete(f"/api/taxonomy/items/{kitchen}", headers=h)
    assert r.status_code == 409
    assert "can't be deleted" in r.json()["message"]

    rec = await login("recorder")
    assert (await client.delete(f"/api/taxonomy/items/{kitchen}", headers=rec)).status_code == 403


async def test_prd_purge_deletes_unused_extras_once():
    conn = await asyncpg.connect(_asyncpg_dsn())
    try:
        await conn.execute("""
            INSERT INTO taxonomy_items (kind, code, name, is_active) VALUES
                ('collection_type', 'multi_view', 'Multi-View', FALSE), ('room', 'gym', 'Gym', FALSE)
            ON CONFLICT (kind, code) DO NOTHING;
            DELETE FROM app_settings WHERE key = 'migration.prd_taxonomy_purge';
        """)
        await run_migrations()
        left = await conn.fetchval(
            "SELECT count(*) FROM taxonomy_items WHERE code IN ('multi_view', 'gym')")
        assert left == 0
        assert await conn.fetchval(
            "SELECT count(*) FROM app_settings WHERE key = 'migration.prd_taxonomy_purge'") == 1
    finally:
        taxonomy_crud.invalidate()
        await conn.close()
