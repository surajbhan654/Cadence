"""QA review is binary: approve or reject with a mandatory comment, no pass
rate - and the admin dashboard counts Completed (sent to QA) / Approved /
Rejected."""

from tests.helpers import first_category_id, load_tx, spec


async def test_review_without_pass_rate_and_dashboard_counts(client, login):
    admin, qa, recorder = await login("admin"), await login("qa"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    qa_me = (await client.get("/api/users/me", headers=qa)).json()
    rec_me = (await client.get("/api/users/me", headers=recorder)).json()

    before = (await client.get("/api/dashboard/summary", headers=admin)).json()

    rec_ids = []
    for title in ("zz-binary-1", "zz-binary-2"):
        task = (await client.post("/api/tasks", json=spec(tx, cat, title=title), headers=admin)).json()
        a = (await client.post("/api/assignments", headers=admin,
                               json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()
        r = await client.post("/api/recordings", headers=recorder, json={
            "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 4, "assigned_qa_id": qa_me["user_id"]})
        assert r.status_code == 201, r.text
        rec_ids.append(r.json()["recording_log_id"])

    sent = (await client.get("/api/dashboard/summary", headers=admin)).json()
    assert sent["awaiting_qa"] == before["awaiting_qa"] + 2  # "Completed"

    # a comment is mandatory
    r = await client.post("/api/qa-feedback", headers=qa, json={
        "recording_log_id": rec_ids[0], "feedback_text": "", "feedback_category": "accuracy"})
    assert r.status_code == 422

    # approve one, reject the other - no pass rate anywhere
    for rid, decision in ((rec_ids[0], "approved"), (rec_ids[1], "rejected")):
        r = await client.post("/api/qa-feedback", headers=qa, json={
            "recording_log_id": rid, "feedback_text": f"{decision}: checked against the task",
            "feedback_category": "accuracy"})
        assert r.status_code == 201, r.text
        assert r.json()["pass_rate"] is None
        assert (await client.patch(f"/api/recordings/{rid}", headers=qa, json={"status": decision})).status_code == 200

    after = (await client.get("/api/dashboard/summary", headers=admin)).json()
    assert after["awaiting_qa"] == before["awaiting_qa"]
    assert after["completed"] == before["completed"] + 1   # "Approved"
    assert after["rejected"] == before["rejected"] + 1     # "Rejected"

    # the recording reads back with its comment and no score
    rec = (await client.get(f"/api/recordings/{rec_ids[1]}", headers=admin)).json()
    assert rec["status"] == "rejected"
    assert rec["latest_feedback"]["pass_rate"] is None
    assert rec["latest_feedback"]["feedback_text"].startswith("rejected")
