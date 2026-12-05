"""QA role: Dashboard + QA Feedback by default, recorder view on (admins can
revoke it), and the QA dashboard's own review numbers."""

from app.core.permissions import apply_role_permission_migrations
from tests.helpers import first_category_id, load_tx, spec


async def _session_perms(client, headers) -> set[str]:
    return set((await client.get("/api/auth/session", headers=headers)).json()["user"]["permissions"])


async def test_qa_menu_defaults(client, login):
    perms = await _session_perms(client, await login("qa"))
    assert {"dashboard.view", "qa_feedback.list", "recordings.review", "recorder_mode.use"} <= perms
    assert not perms & {"my_assignments.view", "my_recordings.view", "task_categories.list"}


async def test_admin_can_revoke_qa_recorder_view_and_migration_runs_once(client, login):
    admin = await login("admin")
    qa_role = next(r for r in (await client.get("/api/roles", headers=admin)).json() if r["name"] == "qa")
    codes = [p["code"] for p in (await client.get(f"/api/roles/{qa_role['role_id']}/permissions", headers=admin)).json()]
    without = [c for c in codes if c != "recorder_mode.use"]
    r = await client.put(f"/api/roles/{qa_role['role_id']}/permissions", headers=admin, json={"permission_codes": without})
    assert r.status_code == 200, r.text
    assert "recorder_mode.use" not in await _session_perms(client, await login("qa"))

    # The one-time update never re-applies over an admin's choice.
    await apply_role_permission_migrations()
    assert "recorder_mode.use" not in await _session_perms(client, await login("qa"))

    r = await client.put(f"/api/roles/{qa_role['role_id']}/permissions", headers=admin, json={"permission_codes": codes})
    assert r.status_code == 200, r.text
    assert "recorder_mode.use" in await _session_perms(client, await login("qa"))


async def test_qa_summary_counts_the_reviewers_own_queue(client, login):
    admin, qa, recorder = await login("admin"), await login("qa"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    qa_me = (await client.get("/api/users/me", headers=qa)).json()
    rec_me = (await client.get("/api/users/me", headers=recorder)).json()

    before = (await client.get("/api/dashboard/qa-summary", headers=qa)).json()

    # recorder submits two recordings to this QA
    rec_ids = []
    for title in ("zz-qa-dash-1", "zz-qa-dash-2"):
        task = (await client.post("/api/tasks", json=spec(tx, cat, title=title), headers=admin)).json()
        a = (await client.post("/api/assignments", headers=admin,
                               json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()
        r = await client.post("/api/recordings", headers=recorder, json={
            "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 4, "assigned_qa_id": qa_me["user_id"]})
        assert r.status_code == 201, r.text
        rec_ids.append(r.json()["recording_log_id"])

    mid = (await client.get("/api/dashboard/qa-summary", headers=qa)).json()
    assert mid["awaiting_review"] == before["awaiting_review"] + 2
    assert mid["oldest_waiting_minutes"] is not None

    # QA approves one and sends the other back
    for rid, decision in ((rec_ids[0], "approved"), (rec_ids[1], "rework_needed")):
        r = await client.post("/api/qa-feedback", headers=qa, json={
            "recording_log_id": rid, "pass_rate": 80 if decision == "approved" else 40,
            "feedback_text": "checked", "is_rework_required": decision == "rework_needed",
            "feedback_category": "accuracy"})
        assert r.status_code == 201, r.text
        assert (await client.patch(f"/api/recordings/{rid}", headers=qa, json={"status": decision})).status_code == 200

    after = (await client.get("/api/dashboard/qa-summary", headers=qa)).json()
    assert after["awaiting_review"] == before["awaiting_review"]
    assert after["reviewed_today"] == before["reviewed_today"] + 2
    assert after["reviewed_7d"] == before["reviewed_7d"] + 2
    assert after["approved_30d"] == before["approved_30d"] + 1
    assert after["rework_30d"] == before["rework_30d"] + 1
    assert after["approval_rate_30d"] is not None and after["avg_score_30d"] is not None
    assert after["avg_turnaround_minutes_30d"] is not None

    # reviewers only - a recorder can't read it
    assert (await client.get("/api/dashboard/qa-summary", headers=recorder)).status_code == 403
