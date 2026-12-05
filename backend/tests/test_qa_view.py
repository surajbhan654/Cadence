"""QA view for admins: qa_mode.use lets an admin be picked as a reviewer and
review what's sent to them, without the QA screens joining their own menu."""

from tests.helpers import first_category_id, load_tx, spec


async def _session_perms(client, headers) -> set[str]:
    return set((await client.get("/api/auth/session", headers=headers)).json()["user"]["permissions"])


async def _send_to(client, admin, rec, tx, cat, qa_id, title):
    me = (await client.get("/api/users/me", headers=rec)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title=title), headers=admin)).json()
    a = (await client.post("/api/assignments", headers=admin,
                           json={"task_id": task["task_id"], "recorder_id": me["user_id"]})).json()
    return await client.post("/api/recordings", headers=rec, json={
        "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 3, "assigned_qa_id": qa_id})


async def test_admin_reviews_in_qa_view(client, login):
    admin, rec, sa = await login("admin"), await login("recorder"), await login("super_admin")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    admin_me = (await client.get("/api/users/me", headers=admin)).json()

    # The session lists exactly what is ticked for the role - implied codes
    # (what qa_mode.use lets them do) never reach the admin's own menu.
    role = next(x for x in (await client.get("/api/roles", headers=sa)).json() if x["name"] == "admin")
    ticked = {p["code"] for p in (await client.get(f"/api/roles/{role['role_id']}/permissions", headers=sa)).json()}
    admin = await login("admin")   # the session follows the last sign-in (cookie)
    perms = await _session_perms(client, admin)
    assert "qa_mode.use" in perms and perms == ticked

    reviewers = (await client.get("/api/users/qa-reviewers", headers=sa)).json()
    assert admin_me["user_id"] in {u["user_id"] for u in reviewers}

    r = await _send_to(client, admin, rec, tx, cat, admin_me["user_id"], "zz-qa-view-1")
    assert r.status_code == 201, r.text
    rid = r.json()["recording_log_id"]

    mine = (await client.get("/api/recordings", params={"reviewer": "me", "status": "pending_review"}, headers=admin)).json()
    assert rid in {x["recording_log_id"] for x in mine}
    assert all(x["assigned_qa_id"] == admin_me["user_id"] for x in mine)

    r = await client.post("/api/qa-feedback", headers=admin, json={
        "recording_log_id": rid, "pass_rate": 88, "feedback_text": "fine", "is_rework_required": False,
        "feedback_category": "accuracy"})
    assert r.status_code == 201, r.text
    assert (await client.patch(f"/api/recordings/{rid}", headers=admin, json={"status": "approved"})).status_code == 200
    summary = (await client.get("/api/dashboard/qa-summary", headers=admin)).json()
    assert summary["reviewed_today"] >= 1

    # super admin revokes it -> admin can no longer be picked or review
    codes = [p["code"] for p in (await client.get(f"/api/roles/{role['role_id']}/permissions", headers=sa)).json()]
    try:
        assert (await client.put(f"/api/roles/{role['role_id']}/permissions", headers=sa,
                                 json={"permission_codes": [c for c in codes if c != "qa_mode.use"]})).status_code == 200
        admin = await login("admin")
        reviewers = (await client.get("/api/users/qa-reviewers", headers=sa)).json()
        assert admin_me["user_id"] not in {u["user_id"] for u in reviewers}
        r = await _send_to(client, admin, rec, tx, cat, admin_me["user_id"], "zz-qa-view-2")
        assert r.status_code == 422, r.text
        assert (await client.post("/api/qa-feedback", headers=admin, json={
            "recording_log_id": rid, "pass_rate": 50, "feedback_text": "again", "is_rework_required": False,
            "feedback_category": "accuracy"})).status_code == 403
    finally:
        await client.put(f"/api/roles/{role['role_id']}/permissions", headers=sa, json={"permission_codes": codes})
