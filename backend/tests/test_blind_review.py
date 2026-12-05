"""Blind review: QA never learns who recorded, the recorder never learns who
reviewed - only people with identities.view (admins, super admin) see both."""

from tests.helpers import first_category_id, load_tx, spec


async def test_blind_review(client, login):
    admin, rec, qa = await login("admin"), await login("recorder"), await login("qa")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    rec_me = (await client.get("/api/users/me", headers=rec)).json()
    qa_me = (await client.get("/api/users/me", headers=qa)).json()

    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-blind-1"), headers=admin)).json()
    a = (await client.post("/api/assignments", headers=admin,
                           json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()

    # the recorder can't list reviewers or look up someone else
    assert (await client.get("/api/users/qa-reviewers", headers=rec)).status_code == 403
    assert (await client.get(f"/api/users/{qa_me['user_id']}/summary", headers=rec)).status_code == 404
    assert (await client.get(f"/api/users/{rec_me['user_id']}/summary", headers=rec)).status_code == 200

    # sent without picking anyone -> routed to a QA reviewer automatically
    r = await client.post("/api/recordings", headers=rec, json={
        "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 4})
    assert r.status_code == 201, r.text
    sent = r.json()
    assert sent["assigned_qa_id"] is None and sent["assigned_qa_name"] is None
    assert sent["recorder_name"] == rec_me["name"]  # your own name is fine
    rid = sent["recording_log_id"]

    # admin sees both; point it at qa1 for the rest of the test
    full = (await client.get(f"/api/recordings/{rid}", headers=admin)).json()
    assert full["recorder_name"] == rec_me["name"] and full["assigned_qa_name"]
    if full["assigned_qa_id"] != qa_me["user_id"]:
        await client.patch(f"/api/recordings/{rid}", headers=admin, json={"assigned_qa_id": qa_me["user_id"]})

    # QA: their queue + the task popup never name the recorder
    queue = (await client.get("/api/recordings", params={"reviewer": "me"}, headers=qa)).json()
    mine = next((x for x in queue if x["recording_log_id"] == rid), None)
    if mine:
        assert mine["recorder_name"] is None and mine["assigned_qa_name"] == qa_me["name"]
    t = (await client.get(f"/api/tasks/{task['task_id']}", headers=qa)).json()
    assert t["assigned_recorder_name"] is None and t["assigned_recorder_email"] is None
    assert t["assigned_recorder_id"] is None
    if t["latest_recording"]:
        assert t["latest_recording"]["recorder_name"] is None

    # QA reviews; the recorder sees the feedback but not who gave it
    await client.post("/api/qa-feedback", headers=admin, json={
        "recording_log_id": rid, "pass_rate": 70, "feedback_text": "tighten framing",
        "is_rework_required": True, "feedback_category": "accuracy"})
    await client.patch(f"/api/recordings/{rid}", headers=admin, json={"status": "rework_needed"})
    for path in ("/api/assignments/mine", "/api/recordings/mine"):
        rows = (await client.get(path, headers=rec)).json()
        row = next(x for x in rows if (x.get("recording_log_id") == rid or x.get("recorder_assignment_id") == a["recorder_assignment_id"]))
        assert row["assigned_qa_name"] is None and row["assigned_qa_id"] is None, path
        if row.get("latest_feedback"):
            assert row["latest_feedback"]["qa_user_name"] is None
            assert row["latest_feedback"]["feedback_text"] == "tighten framing"
    t = (await client.get(f"/api/tasks/{task['task_id']}", headers=rec)).json()
    assert t["assigned_recorder_name"] == rec_me["name"]
    assert t["latest_recording"]["assigned_qa_name"] is None

    # admin still sees everything
    t = (await client.get(f"/api/tasks/{task['task_id']}", headers=admin)).json()
    assert t["assigned_recorder_name"] == rec_me["name"] and t["latest_recording"]["assigned_qa_name"]
    assert t["latest_recording"]["latest_feedback"]["qa_user_name"]


async def test_profile_popup_details(client, login):
    admin, rec = await login("admin"), await login("recorder")
    rec_me = (await client.get("/api/users/me", headers=rec)).json()
    full = (await client.get(f"/api/users/{rec_me['user_id']}/summary", headers=admin)).json()
    assert full["labeller_id"] == rec_me["labeller_id"] and full["skill_ids"] is not None and full["is_active"] is True
    own = (await client.get(f"/api/users/{rec_me['user_id']}/summary", headers=rec)).json()
    assert own["name"] == rec_me["name"] and own["labeller_id"] is None   # no users.list -> basic card only


async def test_blind_review_hides_ids_and_follows_the_view(client, login):
    """No ids either (they could be looked up), and an admin working in the
    recorder / QA view gets exactly what that role gets - even via the API."""
    admin, rec, qa = await login("admin"), await login("recorder"), await login("qa")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    rec_me = (await client.get("/api/users/me", headers=rec)).json()
    qa_me = (await client.get("/api/users/me", headers=qa)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-blind-ids"), headers=admin)).json()
    a = (await client.post("/api/assignments", headers=admin,
                           json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()
    r = await client.post("/api/recordings", headers=rec, json={
        "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 4, "assigned_qa_id": qa_me["user_id"]})
    rid = r.json()["recording_log_id"]

    # QA: neither the recorder's name nor their id
    one = (await client.get(f"/api/recordings/{rid}", headers=qa)).json()
    assert one["recorder_id"] is None and one["recorder_name"] is None

    # admin in their own view: everything; in the QA / recorder view: nothing
    full = (await client.get(f"/api/recordings/{rid}", headers=admin)).json()
    assert full["recorder_id"] == rec_me["user_id"] and full["assigned_qa_id"] == qa_me["user_id"]
    as_qa = (await client.get(f"/api/recordings/{rid}", headers={**admin, "X-Orbit-View": "qa"})).json()
    assert as_qa["recorder_id"] is None and as_qa["recorder_name"] is None
    as_rec = (await client.get(f"/api/recordings/{rid}", headers={**admin, "X-Orbit-View": "recorder"})).json()
    assert as_rec["assigned_qa_id"] is None and as_rec["assigned_qa_name"] is None

    # QA feedback attached for the recorder carries no reviewer id or name
    await client.post("/api/qa-feedback", headers=qa, json={
        "recording_log_id": rid, "pass_rate": 40, "feedback_text": "redo", "is_rework_required": True,
        "feedback_category": "accuracy"})
    await client.patch(f"/api/recordings/{rid}", headers=qa, json={"status": "rework_needed"})
    mine = next(x for x in (await client.get("/api/assignments/mine", headers=rec)).json()
                if x["recorder_assignment_id"] == a["recorder_assignment_id"])
    fb = mine["latest_feedback"]
    assert fb and fb["qa_user_id"] is None and fb["qa_user_name"] is None
    assert all(t["assigned_qa_id"] is None for t in mine["attempts"])
