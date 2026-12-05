"""A recorder can have at most 3 tasks in progress at once."""

from app.api.recording_logs import MAX_IN_PROGRESS
from tests.helpers import first_category_id, load_tx, spec


async def test_recorder_in_progress_limit(client, login):
    admin, rec = await login("admin"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    me = (await client.get("/api/users/me", headers=rec)).json()

    def in_progress(rows):
        return [a for a in rows if a["status"] == "in_progress"]

    current = len(in_progress((await client.get("/api/assignments/mine", params={"limit": 200}, headers=rec)).json()))
    # enough fresh tasks to fill up to the limit and try one more
    need = max(0, MAX_IN_PROGRESS - current) + 1
    assignments = []
    for i in range(need):
        task = (await client.post("/api/tasks", json=spec(tx, cat, title=f"zz-limit-{i}"), headers=admin)).json()
        a = (await client.post("/api/assignments", headers=admin,
                               json={"task_id": task["task_id"], "recorder_id": me["user_id"]})).json()
        assignments.append(a["recorder_assignment_id"])

    for aid in assignments[:-1]:
        r = await client.post("/api/recordings/start", headers=rec, json={"assignment_id": aid})
        assert r.status_code == 201, r.text

    # the next one is refused while MAX_IN_PROGRESS are open
    r = await client.post("/api/recordings/start", headers=rec, json={"assignment_id": assignments[-1]})
    assert r.status_code == 409 and r.json()["error"] == "too_many_in_progress", r.text

    # sending one for review frees a slot
    r = await client.post("/api/recordings", headers=rec, json={"assignment_id": assignments[0], "actual_time_minutes": 3})
    assert r.status_code == 201, r.text
    if current < MAX_IN_PROGRESS:
        r = await client.post("/api/recordings/start", headers=rec, json={"assignment_id": assignments[-1]})
        assert r.status_code == 201, r.text
