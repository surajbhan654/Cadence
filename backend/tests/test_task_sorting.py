"""Tasks list column sorting: priority (one level on top at a time),
category name A-Z / Z-A, and created date (newest first by default)."""

import uuid

from tests.helpers import load_tx, spec


async def test_task_list_sorts(client, login):
    admin = await login("admin")
    tx = await load_tx(client, admin)
    cats = (await client.get("/api/task-categories", headers=admin)).json()[:2]
    assert len(cats) == 2
    tag = f"zzsort{uuid.uuid4().hex[:6]}"

    made = []
    for i, (prio, cat) in enumerate((("P2", cats[0]), ("P0", cats[1]), ("P1", cats[0]), ("P3", cats[1]))):
        r = await client.post("/api/tasks", headers=admin, json=spec(
            tx, cat["task_category_id"], priority=prio, title=f"{tag} {i} {uuid.uuid4().hex[:8]}"))
        assert r.status_code == 201, r.text
        made.append(r.json())

    async def keys(sort=None):
        params = {"search": tag, "limit": 50, **({"sort": sort} if sort else {})}
        r = await client.get("/api/tasks", headers=admin, params=params)
        assert r.status_code == 200, r.text
        return r.json()

    # default: newest first; "oldest" flips it
    assert [t["task_id"] for t in await keys()] == [t["task_id"] for t in reversed(made)]
    assert [t["task_id"] for t in await keys("oldest")] == [t["task_id"] for t in made]

    # priority: the chosen level on top, the rest in order after it
    assert [t["priority"] for t in await keys("priority_p0")] == ["P0", "P1", "P2", "P3"]
    assert [t["priority"] for t in await keys("priority_p2")] == ["P2", "P0", "P1", "P3"]

    # category: by name, both directions
    names = {c["task_category_id"]: c["name"].lower() for c in cats}
    az = [names[t["category_id"]] for t in await keys("category")]
    assert az == sorted(az)
    za = [names[t["category_id"]] for t in await keys("category_desc")]
    assert za == sorted(za, reverse=True)

    # title: A-Z / Z-A, ignoring case
    titles = [t["title"].lower() for t in await keys("title")]
    assert titles == sorted(titles)
    assert [t["title"].lower() for t in await keys("title_desc")] == sorted(titles, reverse=True)

    # key (the task's ID): ascending / descending
    task_keys = [t["task_key"] for t in await keys("key")]
    assert task_keys == sorted(task_keys)
    assert [t["task_key"] for t in await keys("key_desc")] == sorted(task_keys, reverse=True)

    # column filters take several values (any of them)
    async def count(**params):
        r = await client.get("/api/tasks", headers=admin, params={"search": tag, "limit": 50, **params})
        assert r.status_code == 200, r.text
        return len(r.json())
    human, robo = tx("agent_type", "human"), tx("agent_type", "robo_dog")
    assert await count(agent_type_id=[human]) == 4
    assert await count(agent_type_id=[robo]) == 0
    assert await count(agent_type_id=[human, robo]) == 4
    assert await count(effective_status=["draft"]) == 4
    assert await count(effective_status=["assigned", "completed"]) == 0
    assert await count(effective_status=["draft", "assigned"]) == 4
    kitchen = tx("room", "kitchen")
    assert await count(domain_id=[tx("domain", "residential"), tx("domain", "commercial")], room_id=[kitchen]) == 4

    r = await client.get("/api/tasks", headers=admin, params={"sort": "nope"})
    assert r.status_code == 422
