"""Tasks can't be assigned to a past date - only today or later."""

from datetime import date, timedelta

from tests.helpers import first_category_id, load_tx, spec


async def test_assigned_date_not_in_past(client, login):
    admin, rec = await login("admin"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    me = (await client.get("/api/users/me", headers=rec)).json()
    task = (await client.post("/api/tasks", json=spec(tx, cat, title="zz-assign-date"), headers=admin)).json()
    past = (date.today() - timedelta(days=2)).isoformat()

    r = await client.post("/api/assignments", headers=admin,
                          json={"task_id": task["task_id"], "recorder_id": me["user_id"], "assigned_date": past})
    assert r.status_code == 422, r.text
    assert "past" in r.text

    r = await client.post("/api/assignments/bulk", headers=admin,
                          json={"task_ids": [task["task_id"]], "recorder_id": me["user_id"], "assigned_date": past})
    assert r.status_code == 422, r.text

    # tomorrow is fine
    future = (date.today() + timedelta(days=1)).isoformat()
    r = await client.post("/api/assignments", headers=admin,
                          json={"task_id": task["task_id"], "recorder_id": me["user_id"], "assigned_date": future})
    assert r.status_code == 201, r.text
    assert r.json()["assigned_date"] == future
