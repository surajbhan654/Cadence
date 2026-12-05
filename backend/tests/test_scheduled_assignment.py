"""A task assigned for a future date is visible but can't be started early."""

from datetime import date, timedelta

from tests.helpers import first_category_id, load_tx, spec


async def test_future_assignment_cannot_start_early(client, login):
    admin, rec = await login("admin"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    me = (await client.get("/api/users/me", headers=rec)).json()

    async def assign(title, day):
        task = (await client.post("/api/tasks", json=spec(tx, cat, title=title), headers=admin)).json()
        r = await client.post("/api/assignments", headers=admin, json={
            "task_id": task["task_id"], "recorder_id": me["user_id"], "assigned_date": day.isoformat(),
        })
        assert r.status_code == 201, r.text
        return r.json()["recorder_assignment_id"]

    later = await assign("zz-scheduled-later", date.today() + timedelta(days=3))

    # it shows up in the recorder's list straight away
    mine = (await client.get("/api/assignments/mine", params={"limit": 200}, headers=rec)).json()
    assert any(a["recorder_assignment_id"] == later for a in mine)

    # but Start is refused before its date
    r = await client.post("/api/recordings/start", headers=rec, json={"assignment_id": later})
    assert r.status_code == 409 and r.json()["error"] == "assignment_not_started_yet", r.text

    # and so is sending it for review without starting
    r = await client.post("/api/recordings", headers=rec, json={"assignment_id": later, "actual_time_minutes": 3})
    assert r.status_code == 409 and r.json()["error"] == "assignment_not_started_yet", r.text

    # a task for today is not held back by the schedule check
    today = await assign("zz-scheduled-today", date.today())
    r = await client.post("/api/recordings/start", headers=rec, json={"assignment_id": today})
    assert r.status_code == 201 or r.json()["error"] == "too_many_in_progress", r.text
