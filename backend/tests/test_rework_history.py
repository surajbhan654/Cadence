"""Rework keeps the earlier attempt: QA sends it back, the recorder records
again (new duration, new comment), QA reviews again - and every earlier
attempt with its feedback stays visible."""

from tests.helpers import first_category_id, load_tx, spec


async def _review(client, headers, rid, decision, text, rework):
    r = await client.post("/api/qa-feedback", headers=headers, json={
        "recording_log_id": rid, "pass_rate": 40 if rework else 92, "feedback_text": text,
        "is_rework_required": rework, "feedback_category": "accuracy"})
    assert r.status_code == 201, r.text
    r = await client.patch(f"/api/recordings/{rid}", headers=headers, json={"status": decision})
    assert r.status_code == 200, r.text
    return r.json()


async def test_rework_keeps_history(client, login):
    admin, rec, qa = await login("admin"), await login("recorder"), await login("qa")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    rec_me = (await client.get("/api/users/me", headers=rec)).json()
    qa_me = (await client.get("/api/users/me", headers=qa)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-rework-1"), headers=admin)).json()
    a = (await client.post("/api/assignments", headers=admin,
                           json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()
    aid = a["recorder_assignment_id"]

    # attempt 1
    r = await client.post("/api/recordings", headers=rec, json={
        "assignment_id": aid, "actual_time_minutes": 7, "comment": "first take", "assigned_qa_id": qa_me["user_id"]})
    assert r.status_code == 201, r.text
    rid = r.json()["recording_log_id"]
    after = await _review(client, qa, rid, "rework_needed", "lighting too dark", True)

    # sent back: one attempt kept, the live one starts over
    assert after["status"] == "rework_needed"
    assert after["actual_time_minutes"] is None and after["comment"] is None and after["started_at"]
    assert [x["attempt_no"] for x in after["attempts"]] == [1]
    first = after["attempts"][0]
    assert first["actual_time_minutes"] == 7 and first["comment"] == "first take"
    assert first["outcome"] == "rework_needed" and first["feedback"]["feedback_text"] == "lighting too dark"
    # while reworking, the recorder still sees what to fix
    mine = next(x for x in (await client.get("/api/assignments/mine", headers=rec)).json()
                if x["recorder_assignment_id"] == aid)
    assert mine["status"] == "in_progress" and mine["latest_feedback"]["feedback_text"] == "lighting too dark"
    assert len(mine["attempts"]) == 1

    # attempt 2: resubmitting is allowed and goes back to the same reviewer
    r = await client.post("/api/recordings", headers=rec, json={
        "assignment_id": aid, "actual_time_minutes": 9, "comment": "relit the scene"})
    assert r.status_code == 201, r.text
    again = (await client.get(f"/api/recordings/{rid}", headers=admin)).json()
    assert again["status"] == "pending_review" and again["assigned_qa_id"] == qa_me["user_id"]
    assert again["actual_time_minutes"] == 9 and again["comment"] == "relit the scene"
    assert again["latest_feedback"] is None          # the old feedback belongs to attempt 1
    assert len(again["attempts"]) == 1

    # approved - history still there on the task popup
    await _review(client, qa, rid, "approved", "good now", False)
    t = (await client.get(f"/api/tasks/{task['task_id']}", headers=admin)).json()
    lr = t["latest_recording"]
    assert lr["status"] == "approved" and lr["latest_feedback"]["feedback_text"] == "good now"
    assert lr["attempts"][0]["feedback"]["feedback_text"] == "lighting too dark"
    assert lr["attempts"][0]["assigned_qa_name"] == qa_me["name"]   # admin sees names

    # blind review applies to history too
    hist = (await client.get("/api/recordings/mine", headers=rec)).json()
    h = next(x for x in hist if x["recording_log_id"] == rid)
    assert h["attempts"][0]["assigned_qa_name"] is None
    assert h["attempts"][0]["feedback"]["qa_user_name"] is None
