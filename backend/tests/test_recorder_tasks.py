"""Recorders: manual tasks of their own, assigned to themselves; no delete
once assigned; nobody edits a task after QA approved it."""

from tests.helpers import first_category_id, load_tx, spec


async def _setup(client, login):
    admin, rec, qa = await login("admin"), await login("recorder"), await login("qa")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    me = (await client.get("/api/users/me", headers=rec)).json()
    return admin, rec, qa, tx, cat, me


async def test_recorder_creates_manual_only(client, login):
    admin, rec, _qa, tx, cat, _me = await _setup(client, login)
    r = await client.post("/api/tasks", json=spec(tx, cat, title="zz-rec-own-1"), headers=rec)
    assert r.status_code == 201, r.text
    # no AI generation, no bulk import
    assert (await client.post("/api/tasks/ai-generate", headers=rec, json={"count": 1})).status_code == 403
    r = await client.post("/api/tasks/bulk-import", headers=rec,
                          json={"source": "sheet", "rows": [spec(tx, cat, title="zz-rec-sheet")]})
    assert r.status_code == 403
    # no task catalogue for them - only what they created
    assert (await client.get("/api/tasks", headers=rec)).status_code == 403
    mine = (await client.get("/api/tasks/mine", headers=rec)).json()
    admin_me = (await client.get("/api/users/me", headers=admin)).json()
    assert mine and all(t["created_by"] != admin_me["user_id"] for t in mine)
    assert any(t["title"] == "zz-rec-own-1" for t in mine)


async def test_recorder_self_assign_rules(client, login):
    admin, rec, _qa, tx, cat, me = await _setup(client, login)
    admin_me = (await client.get("/api/users/me", headers=admin)).json()
    own = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-rec-own-2"), headers=rec)).json()
    other = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-admin-2"), headers=admin)).json()

    # only to themselves
    r = await client.post("/api/assignments", headers=rec,
                          json={"task_id": own["task_id"], "recorder_id": admin_me["user_id"]})
    assert r.status_code == 403
    # only tasks they created
    r = await client.post("/api/assignments", headers=rec,
                          json={"task_id": other["task_id"], "recorder_id": me["user_id"]})
    assert r.status_code == 403
    r = await client.post("/api/assignments/bulk", headers=rec,
                          json={"task_ids": [own["task_id"], other["task_id"]], "recorder_id": me["user_id"]})
    assert r.status_code == 403
    # own task to themselves: fine
    r = await client.post("/api/assignments", headers=rec,
                          json={"task_id": own["task_id"], "recorder_id": me["user_id"]})
    assert r.status_code == 201, r.text

    # assigned: can't delete, can still edit
    r = await client.delete(f"/api/tasks/{own['task_id']}", headers=rec)
    assert r.status_code == 403 and "assigned" in r.text
    r = await client.patch(f"/api/tasks/{own['task_id']}", headers=rec, json={"description": "updated steps"})
    assert r.status_code == 200, r.text
    # can't edit someone else's task, even one assigned to them
    a = await client.post("/api/assignments", headers=admin,
                          json={"task_id": other["task_id"], "recorder_id": me["user_id"]})
    assert a.status_code == 201
    r = await client.patch(f"/api/tasks/{other['task_id']}", headers=rec, json={"description": "nope"})
    assert r.status_code == 403
    # their unassigned own task can still be deleted
    draft = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-rec-own-3"), headers=rec)).json()
    assert (await client.delete(f"/api/tasks/{draft['task_id']}", headers=rec)).status_code == 204


async def test_completed_task_is_locked_for_everyone(client, login):
    admin, rec, qa, tx, cat, me = await _setup(client, login)
    qa_me = (await client.get("/api/users/me", headers=qa)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-lock-1"), headers=rec)).json()
    a = (await client.post("/api/assignments", headers=rec,
                           json={"task_id": task["task_id"], "recorder_id": me["user_id"]})).json()
    r = await client.post("/api/recordings", headers=rec, json={
        "assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 5, "assigned_qa_id": qa_me["user_id"]})
    assert r.status_code == 201, r.text
    rid = r.json()["recording_log_id"]
    # while with QA it's still editable
    assert (await client.patch(f"/api/tasks/{task['task_id']}", headers=admin,
                               json={"description": "tweak before review"})).status_code == 200
    r = await client.post("/api/qa-feedback", headers=qa, json={
        "recording_log_id": rid, "pass_rate": 95, "feedback_text": "good", "is_rework_required": False,
        "feedback_category": "accuracy"})
    assert r.status_code == 201, r.text
    assert (await client.patch(f"/api/recordings/{rid}", headers=qa, json={"status": "approved"})).status_code == 200

    for h in (admin, rec):
        r = await client.patch(f"/api/tasks/{task['task_id']}", headers=h, json={"description": "after approval"})
        assert r.status_code == 409 and "approved by QA" in r.text
