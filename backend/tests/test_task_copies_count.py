"""The Tasks list reports how many replicated copies sit behind its rows."""


async def test_copies_count_header(client, login):
    admin = await login("admin")
    r = await client.get("/api/tasks", params={"limit": 200}, headers=admin)
    assert r.status_code == 200
    rows = r.json()
    assert int(r.headers["x-total-count"]) == len(rows)
    assert int(r.headers["x-copies-count"]) == sum(t["child_count"] for t in rows)

    # follows the filters, and is the same on every page
    r1 = await client.get("/api/tasks", params={"limit": 1, "skip": 1, "search": "zzz-no-such-task"}, headers=admin)
    assert r1.headers["x-copies-count"] == "0" and r1.headers["x-total-count"] == "0"
    r2 = await client.get("/api/tasks", params={"limit": 2, "skip": 2}, headers=admin)
    assert r2.headers["x-copies-count"] == r.headers["x-copies-count"]
