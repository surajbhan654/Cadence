"""Creating a user with optional skills and employee ID."""


async def _ids(client, admin):
    roles = (await client.get("/api/roles", headers=admin)).json()
    shifts = (await client.get("/api/shifts", headers=admin)).json()
    role_id = next(r["role_id"] for r in roles if r["name"] == "recorder")
    return role_id, shifts[0]["shift_id"]


async def test_create_user_with_skills_and_emp_id(client, login):
    admin = await login("admin")
    role_id, shift_id = await _ids(client, admin)
    skills = [i["item_id"] for i in (await client.get("/api/taxonomy", headers=admin)).json()["items"]
              if i["kind"] == "skill" and i["is_active"]][:2]
    base = {"role_id": role_id, "shift_id": shift_id, "generate_password": True}

    r = await client.post("/api/users", headers=admin, json={
        **base, "email": "newrec1@gmail.com", "name": "New Rec", "labeller_id": "LBX-NEW-1",
        "emp_id": " GL-10001 ", "skill_ids": skills})
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["emp_id"] == "GL-10001" and sorted(u["skill_ids"]) == sorted(skills)

    # optional: blank / missing is fine
    r = await client.post("/api/users", headers=admin, json={
        **base, "email": "newrec2@gmail.com", "name": "New Rec 2", "labeller_id": "LBX-NEW-2", "emp_id": ""})
    assert r.status_code == 201, r.text
    u2 = r.json()
    assert u2["emp_id"] is None and u2["skill_ids"] == []

    # unique (case-insensitive) on create and update
    r = await client.post("/api/users", headers=admin, json={
        **base, "email": "newrec3@gmail.com", "name": "New Rec 3", "labeller_id": "LBX-NEW-3", "emp_id": "gl-10001"})
    assert r.status_code == 409 and r.json()["error"] == "emp_id_already_registered", r.text
    r = await client.patch(f"/api/users/{u2['user_id']}", headers=admin, json={"emp_id": "GL-10001"})
    assert r.status_code == 409, r.text

    # bad skill ids refuse the whole create
    r = await client.post("/api/users", headers=admin, json={
        **base, "email": "newrec4@gmail.com", "name": "New Rec 4", "labeller_id": "LBX-NEW-4", "skill_ids": [999999]})
    assert r.status_code == 400 and r.json()["error"] == "unknown_skills", r.text

    # edit sets / clears it
    r = await client.patch(f"/api/users/{u2['user_id']}", headers=admin, json={"emp_id": "GL-20002"})
    assert r.json()["emp_id"] == "GL-20002"
    r = await client.patch(f"/api/users/{u2['user_id']}", headers=admin, json={"emp_id": ""})
    assert r.status_code == 200 and r.json()["emp_id"] is None


async def test_session_carries_emp_id(client, login):
    admin = await login("admin")
    me = (await client.get("/api/users/me", headers=admin)).json()
    await client.patch(f"/api/users/{me['user_id']}", headers=admin, json={"emp_id": "GL-ADMIN-1"})
    await login("admin")  # session follows the latest login's cookie
    s = (await client.get("/api/auth/session")).json()["user"]
    assert s["emp_id"] == "GL-ADMIN-1" and s["labeller_id"] == me["labeller_id"]
    await client.patch(f"/api/users/{me['user_id']}", headers=admin, json={"emp_id": ""})
