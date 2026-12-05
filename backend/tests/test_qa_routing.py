"""QA Assignment: the admin picks how submitted recordings are sent to QA
(balanced / random / round robin / by person, admins optional), and each
submission follows it."""

import uuid

from tests.helpers import first_category_id, load_tx, spec


async def test_qa_routing_methods(client, login):
    admin, rec, qa = await login("admin"), await login("recorder"), await login("qa")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    rec_me = (await client.get("/api/users/me", headers=rec)).json()
    admin_me = (await client.get("/api/users/me", headers=admin)).json()

    async def submit():
        task = (await client.post("/api/tasks", headers=admin,
                                  json=spec(tx, cat, title=f"zz-route {uuid.uuid4().hex[:8]}"))).json()
        a = (await client.post("/api/assignments", headers=admin,
                               json={"task_id": task["task_id"], "recorder_id": rec_me["user_id"]})).json()
        r = await client.post("/api/recordings", headers=rec,
                              json={"assignment_id": a["recorder_assignment_id"], "actual_time_minutes": 3})
        assert r.status_code == 201, r.text
        # blind review: the recorder isn't told who reviews - read it as admin
        rid = r.json()["recording_log_id"]
        return (await client.get(f"/api/recordings/{rid}", headers=admin)).json()["assigned_qa_id"]

    async def save(**cfg):
        return await client.put("/api/qa-routing", headers=admin, json=cfg)

    # defaults, and only people with the permission see it
    assert (await client.get("/api/qa-routing", headers=admin)).json() == {
        "method": "balanced", "include_admins": False, "reviewer_ids": []}
    assert (await client.get("/api/qa-routing", headers=rec)).status_code == 403
    assert (await client.get("/api/qa-routing", headers=qa)).status_code == 403

    # reviewers: QA only, admins (QA view) only when asked
    qa_only = (await client.get("/api/qa-routing/reviewers", headers=admin)).json()["items"]
    assert {r["role"] for r in qa_only} == {"qa"}
    with_admins = (await client.get("/api/qa-routing/reviewers", params={"include_admins": True}, headers=admin)).json()
    assert admin_me["user_id"] in {r["user_id"] for r in with_admins["items"]}
    qa_ids = sorted(r["user_id"] for r in qa_only)
    assert len(qa_ids) >= 2

    try:
        # by person: only the picked reviewer gets them
        assert (await save(method="by_person", reviewer_ids=[qa_ids[1]])).status_code == 200
        assert [await submit(), await submit()] == [qa_ids[1], qa_ids[1]]

        # by person needs someone, and an admin only when admins are included
        assert (await save(method="by_person", reviewer_ids=[])).status_code == 422
        assert (await save(method="by_person", reviewer_ids=[admin_me["user_id"]])).status_code == 422
        r = await save(method="by_person", include_admins=True, reviewer_ids=[admin_me["user_id"]])
        assert r.status_code == 200, r.text
        assert await submit() == admin_me["user_id"]

        # round robin: each reviewer in turn
        assert (await save(method="round_robin")).status_code == 200
        got = [await submit() for _ in qa_ids]
        assert sorted(got) == qa_ids  # everyone once per round

        # random: always someone from the pool
        assert (await save(method="random")).status_code == 200
        assert await submit() in qa_ids

        # other methods drop a stale by-person list
        assert (await client.get("/api/qa-routing", headers=admin)).json()["reviewer_ids"] == []
    finally:
        await save(method="balanced")
