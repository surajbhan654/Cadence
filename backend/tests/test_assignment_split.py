"""Splitting many tasks between several people: balanced / round robin / random."""

from tests.helpers import first_category_id, load_tx, spec


async def test_split_plan(client, login):
    admin, rec = await login("admin"), await login("recorder")
    tx, cat = await load_tx(client, admin), await first_category_id(client, admin)
    a = (await client.get("/api/users/me", headers=rec)).json()["user_id"]
    b = (await client.get("/api/users/me", headers=admin)).json()["user_id"]
    people = [a, b]

    tasks = []
    for i in range(6):
        t = (await client.post("/api/tasks", json=spec(tx, cat, title=f"zz-split-{i}"), headers=admin)).json()
        tasks.append(t["task_id"])

    async def plan(method, ids=people, headers=admin):
        return await client.post("/api/assignments/plan", headers=headers,
                                 json={"task_ids": tasks, "recorder_ids": ids, "method": method})

    # round robin follows the order people were picked in
    r = await plan("round_robin")
    assert r.status_code == 200, r.text
    rr = r.json()["plan"]
    assert [p["task_id"] for p in rr] == tasks
    assert [p["recorder_id"] for p in rr] == [people[i % 2] for i in range(6)]

    # balanced: whoever has fewer open tasks gets at least as many as the other
    body = (await plan("balanced")).json()
    gets = {pid: sum(1 for p in body["plan"] if p["recorder_id"] == pid) for pid in people}
    assert sum(gets.values()) == 6
    open_now = {int(k): v for k, v in body["open_counts"].items()}
    lighter, heavier = sorted(people, key=lambda pid: open_now[pid])
    assert gets[lighter] >= gets[heavier]
    final = {pid: open_now[pid] + gets[pid] for pid in people}
    assert abs(final[a] - final[b]) <= max(1, abs(open_now[a] - open_now[b]) - 6)

    # random still hands every task to one of the picked people
    rnd = (await plan("random")).json()["plan"]
    assert len(rnd) == 6 and {p["recorder_id"] for p in rnd} <= set(people)

    # a plan saves nothing
    mine = (await client.get("/api/assignments", params={"limit": 200, "recorder_id": a}, headers=admin)).json()
    assert not any(x["task_id"] in tasks for x in mine)

    # tasks already assigned are skipped
    r = await client.post("/api/assignments", headers=admin, json={"task_id": tasks[0], "recorder_id": a})
    assert r.status_code == 201, r.text
    body = (await plan("balanced")).json()
    assert [s["task_id"] for s in body["skipped"]] == [tasks[0]]
    assert len(body["plan"]) == 5

    # every planned task is named for the preview
    assert all(p["task_key"] and p["title"] for p in body["plan"])

    # one person gets them all
    one = (await plan("balanced", ids=[a])).json()["plan"]
    assert {p["recorder_id"] for p in one} == {a}

    # no people given = spread over every active recorder
    r = await client.post("/api/assignments/plan", headers=admin, json={"task_ids": tasks, "method": "round_robin"})
    assert r.status_code == 200, r.text
    every = r.json()
    assert len(every["plan"]) == 5
    assert str(a) in every["open_counts"]  # recorder1 is in the pool
    assert str(b) not in every["open_counts"]  # the admin is not

    # the "Admins" box: the admin joins the pool
    r = await client.post("/api/assignments/plan", headers=admin,
                          json={"task_ids": tasks, "method": "round_robin", "include_admins": True})
    assert r.status_code == 200, r.text
    assert str(a) in r.json()["open_counts"] and str(b) in r.json()["open_counts"]

    # workload: recorders only by default; admins and QA each by their own box
    async def roles(**params):
        page = (await client.get("/api/assignments/workload", params={"limit": 50, **params}, headers=admin)).json()
        return {w["role"] for w in page["items"]}
    assert await roles() == {"recorder"}
    assert await roles(include_admins=True) == {"recorder", "admin"}
    assert await roles(include_qa=True) == {"recorder", "qa"}
    all_roles = {"limit": 50, "include_admins": True, "include_qa": True}
    page = (await client.get("/api/assignments/workload", params=all_roles, headers=admin)).json()
    wl = page["items"]
    assert page["total"] == len(wl) and {"admin", "recorder"} <= {w["role"] for w in wl}
    totals = [w["assigned"] + w["in_progress"] for w in wl]
    assert totals == sorted(totals) and page["max_open"] == max(totals)
    mine = next(w for w in wl if w["user_id"] == a)
    assert mine["assigned"] + mine["in_progress"] == every["open_counts"][str(a)]
    # paging + search
    first = (await client.get("/api/assignments/workload", params={**all_roles, "limit": 2}, headers=admin)).json()
    assert [w["user_id"] for w in first["items"]] == [w["user_id"] for w in wl[:2]]
    found = (await client.get("/api/assignments/workload", params={"search": "recorder one"}, headers=admin)).json()
    assert found["total"] >= 1 and all("recorder one" in w["name"].lower() for w in found["items"])
    assert (await client.get("/api/assignments/workload", headers=rec)).status_code == 403

    # each person once, and the assign permission
    assert (await plan("balanced", ids=[a, a])).status_code == 422
    assert (await plan("balanced", headers=rec)).status_code == 403
