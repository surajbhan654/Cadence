"""Recorder view for admins: the recorder_mode.use permission (on by default
for admin, only super_admin can change it) and an admin working a task
assigned to them through the recorder endpoints."""

from app.core.permissions import DEFAULT_ROLE_PERMISSIONS
from tests.helpers import first_category_id, load_tx, spec


async def _session_perms(client, headers) -> set[str]:
    r = await client.get("/api/auth/session", headers=headers)
    assert r.status_code == 200, r.text
    return set(r.json()["user"]["permissions"])


async def _role_id(client, headers, name) -> int:
    roles = (await client.get("/api/roles", headers=headers)).json()
    return next(r["role_id"] for r in roles if r["name"] == name)


async def test_recorder_mode_defaults_and_super_admin_control(client, login):
    admin, sa = await login("admin"), await login("super_admin")
    assert "recorder_mode.use" in DEFAULT_ROLE_PERMISSIONS["admin"]
    assert "recorder_mode.use" not in DEFAULT_ROLE_PERMISSIONS["recorder"]   # already a recorder
    assert "recorder_mode.use" in await _session_perms(client, admin)      # on by default

    admin_role = await _role_id(client, sa, "admin")
    codes = [p["code"] for p in (await client.get(f"/api/roles/{admin_role}/permissions", headers=sa)).json()]

    # an admin can't change it on their own role
    r = await client.put(f"/api/roles/{admin_role}/permissions", headers=admin,
                         json={"permission_codes": [c for c in codes if c != "recorder_mode.use"]})
    assert r.status_code == 403

    # super_admin can revoke ...
    r = await client.put(f"/api/roles/{admin_role}/permissions", headers=sa,
                         json={"permission_codes": [c for c in codes if c != "recorder_mode.use"]})
    assert r.status_code == 200, r.text
    assert "recorder_mode.use" not in await _session_perms(client, await login("admin"))
    # ... and grant it back
    r = await client.put(f"/api/roles/{admin_role}/permissions", headers=sa, json={"permission_codes": codes})
    assert r.status_code == 200, r.text
    assert "recorder_mode.use" in await _session_perms(client, await login("admin"))


async def test_admin_can_work_a_task_assigned_to_them(client, login):
    admin = await login("admin")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    me = (await client.get("/api/users/me", headers=admin)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-admin-records"), headers=admin)).json()
    r = await client.post("/api/assignments", headers=admin, json={"task_id": task["task_id"], "recorder_id": me["user_id"]})
    assert r.status_code in (200, 201), r.text

    mine = (await client.get("/api/assignments/mine", headers=admin)).json()
    a = next(x for x in mine if x["task_id"] == task["task_id"])
    r = await client.post("/api/recordings/start", headers=admin, json={"assignment_id": a["recorder_assignment_id"]})
    assert r.status_code == 201, r.text
