"""Shifts: create, edit (incl. rename), active / inactive - never deleted."""


async def test_shift_crud(client, login):
    admin, rec = await login("admin"), await login("recorder")

    r = await client.post("/api/shifts", headers=admin, json={
        "name": "  General   Shift ", "start_time": "10:00:00", "end_time": "19:00:00", "description": "Day staff"})
    assert r.status_code == 201, r.text
    s = r.json()
    assert s["name"] == "General Shift" and s["is_active"] is True

    # names are unique ignoring case
    r = await client.post("/api/shifts", headers=admin, json={
        "name": "general shift", "start_time": "11:00:00", "end_time": "20:00:00", "description": "dup"})
    assert r.status_code == 409 and r.json()["error"] == "shift_name_exists"
    r = await client.patch(f"/api/shifts/{s['shift_id']}", headers=admin, json={"name": "Morning"})
    assert r.status_code == 409

    # edit: rename + times; equal times refused
    r = await client.patch(f"/api/shifts/{s['shift_id']}", headers=admin, json={"name": "Weekend", "end_time": "18:00:00"})
    assert r.status_code == 200 and r.json()["name"] == "Weekend" and r.json()["end_time"] == "18:00:00"
    r = await client.patch(f"/api/shifts/{s['shift_id']}", headers=admin, json={"start_time": "18:00:00"})
    assert r.status_code == 400

    # recorders can't manage shifts
    assert (await client.post("/api/shifts", headers=rec, json={
        "name": "Nope", "start_time": "01:00:00", "end_time": "02:00:00", "description": "x"})).status_code == 403

    # inactive: listed last, can't be given to a new user
    r = await client.patch(f"/api/shifts/{s['shift_id']}", headers=admin, json={"is_active": False})
    assert r.status_code == 200 and r.json()["is_active"] is False
    shifts = (await client.get("/api/shifts", headers=admin)).json()
    assert shifts[-1]["shift_id"] == s["shift_id"]
    roles = (await client.get("/api/roles", headers=admin)).json()
    role_id = next(x["role_id"] for x in roles if x["name"] == "recorder")
    r = await client.post("/api/users", headers=admin, json={
        "email": "shifttest@gmail.com", "name": "Shift Test", "labeller_id": "LBX-SHIFT-1",
        "role_id": role_id, "shift_id": s["shift_id"], "generate_password": True})
    assert r.status_code == 400 and r.json()["error"] == "shift_inactive", r.text

    # back on
    r = await client.patch(f"/api/shifts/{s['shift_id']}", headers=admin, json={"is_active": True})
    assert r.json()["is_active"] is True
