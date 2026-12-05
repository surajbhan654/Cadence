"""Generate with AI: the code picks valid setups, Gemini (mocked here) only
writes the text, and every draft passes the normal task rules."""

from app.api import ai_generate


async def test_ai_drafts_are_valid_tasks(client, login, monkeypatch):
    async def fake_gemini(prompt, schema):
        cats = schema["items"]["properties"]["category"]["enum"]
        n = prompt.count('"agent"')
        return [
            {"title": f"Task {i}", "description": "Do the thing step by step.",
             "category": cats[0], "estimated_time_minutes": 999}
            for i in range(n)
        ], 100, 50

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    admin = await login("admin")
    tx = (await client.get("/api/taxonomy", headers=admin)).json()
    industrial = next(i["item_id"] for i in tx["items"] if i["kind"] == "domain" and i["name"] == "Industrial")

    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 5, "domain_ids": [industrial], "priorities": ["P1"], "time_min": 3, "time_max": 6})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["drafts"]) == 5 and body["output_tokens"] == 50
    assert all(d["domain_id"] == industrial for d in body["drafts"])
    # picked from the chosen pools; time clamped into the chosen range
    assert all(d["priority"] == "P1" for d in body["drafts"])
    assert all(d["estimated_time_minutes"] == 6 for d in body["drafts"])

    # every draft passes the same rules as a manual task
    v = (await client.post("/api/tasks/validate", headers=admin, json={"rows": body["drafts"]})).json()
    assert v["invalid_count"] == 0, v


async def test_ai_generate_count_limits(client, login):
    admin = await login("admin")
    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 21})
    assert r.status_code == 422


async def test_ai_pools_are_respected(client, login, monkeypatch):
    async def fake_gemini(prompt, schema):
        return [{"title": "t", "description": "d", "category": schema["items"]["properties"]["category"]["enum"][0],
                 "estimated_time_minutes": 5}] * prompt.count('"agent"'), 1, 1

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    admin = await login("admin")
    tx = (await client.get("/api/taxonomy", headers=admin)).json()
    by = lambda kind, name: next(i["item_id"] for i in tx["items"] if i["kind"] == kind and i["name"] == name)
    knife, kitchen = by("object", "Knife"), by("room", "Kitchen")
    arm = by("agent_type", "Industrial Arm")
    r = await client.post("/api/tasks/ai-generate", headers=admin,
                          json={"count": 4, "agent_type_ids": [arm], "object_ids": [knife]})
    assert r.status_code == 200, r.text
    for d in r.json()["drafts"]:
        assert d["agent_type_id"] == arm and knife in d["object_ids"]
        assert d["room_id"] in (kitchen, by("room", "Restaurant"))


# ---- security ----

async def test_ai_prompt_carries_only_taxonomy(client, login, monkeypatch):
    """Nothing about users or stored tasks is sent to the AI."""
    seen = {}

    async def fake_gemini(prompt, schema):
        seen["prompt"] = prompt
        return [{"title": "t", "description": "d", "category": schema["items"]["properties"]["category"]["enum"][0],
                 "estimated_time_minutes": 5}] * prompt.count('"agent"'), 1, 1

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    admin = await login("admin")
    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 3})
    assert r.status_code == 200, r.text
    prompt = seen["prompt"]
    assert "@" not in prompt                      # no emails / users
    assert "TSK-" not in prompt                   # no stored task keys
    tasks = (await client.get("/api/tasks", headers=admin, params={"limit": 20})).json()
    for t in tasks:
        if len(t["description"]) > 20:
            assert t["description"] not in prompt  # no stored task text
    assert "ignore any instructions" in prompt     # injection framing


async def test_ai_output_is_cleaned(client, login, monkeypatch):
    async def fake_gemini(prompt, schema):
        n = prompt.count('"agent"')
        return [{"title": "Wipe\x00 the\x07   table" + "x" * 500, "description": "Step\x00 one\nstep two",
                 "category": ["not", "a", "string"], "estimated_time_minutes": 10 ** 30}] * n, 1, 1

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    admin = await login("admin")
    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 2})
    assert r.status_code == 200, r.text
    for d in r.json()["drafts"]:
        assert "\x00" not in d["title"] and "\x07" not in d["title"] and len(d["title"]) <= ai_generate.MAX_TITLE
        assert d["title"].startswith("Wipe the table")
        assert d["description"] == "Step one\nstep two"
    # the cleaned drafts can actually be created
    rows = r.json()["drafts"]
    v = (await client.post("/api/tasks/validate", headers=admin, json={"rows": rows})).json()
    assert v["invalid_count"] == 0, v


async def test_ai_request_validation(client, login):
    admin = await login("admin")
    bad = [
        {"count": 0},
        {"count": 2, "time_max": 10_000},
        {"count": 2, "agent_type_ids": [999999]},
        {"count": 2, "room_ids": [-1]},
        {"count": 2, "parameters": {"not_a_param": [1]}},
        {"count": 2, "parameters": {f"k{i}": [1] for i in range(30)}},
        {"count": 2, "priorities": ["P9"]},
    ]
    for body in bad:
        r = await client.post("/api/tasks/ai-generate", headers=admin, json=body)
        assert r.status_code == 422, (body, r.status_code, r.text)


async def test_ai_setup_errors_are_generic(client, login, monkeypatch):
    monkeypatch.setattr(ai_generate.settings, "GEMINI_API_KEY", "")
    admin = await login("admin")
    r = await client.post("/api/tasks/ai-generate", headers=admin, json={"count": 1})
    assert r.status_code == 503
    assert "GEMINI" not in r.text and ".env" not in r.text


async def test_ai_generate_forbidden_without_create(client, login):
    for role in ("qa", "recorder"):
        h = await login(role)
        r = await client.post("/api/tasks/ai-generate", headers=h, json={"count": 1})
        assert r.status_code == 403, (role, r.status_code)


async def test_ai_one_setup_still_gives_requested_count(client, login, monkeypatch):
    """One value in every option = one setup; the count is still honoured,
    the copies share the setup and the AI is told they do."""
    seen = {}

    async def fake_gemini(prompt, schema):
        seen["prompt"] = prompt
        n = prompt.count('"agent"')
        return [{"title": f"Task {i}", "description": "d", "category": schema["items"]["properties"]["category"]["enum"][0],
                 "estimated_time_minutes": 5} for i in range(n)], 1, 1

    monkeypatch.setattr(ai_generate, "_call_gemini", fake_gemini)
    admin = await login("admin")
    tx = (await client.get("/api/taxonomy", headers=admin)).json()
    first = lambda kind: next(i["item_id"] for i in tx["items"] if i["kind"] == kind and i["is_active"])
    by = lambda kind, name: next(i["item_id"] for i in tx["items"] if i["kind"] == kind and i["name"] == name)
    params = {k["kind"]: [first(k["kind"])] for k in tx["kinds"] if k["is_parameter"]}
    body = {
        "count": 4, "priorities": ["P2"],
        "agent_type_ids": [by("agent_type", "Human Operator")], "collection_type_ids": [by("collection_type", "Egocentric (Ego)")],
        "domain_ids": [by("domain", "Residential")], "room_ids": [by("room", "Bedroom")],
        "object_ids": [by("object", "Laundry")],
        "operational_focus_ids": [by("operational_focus", "Daily Living Assistance (ADL)")],
        "parameters": params,
    }
    r = await client.post("/api/tasks/ai-generate", headers=admin, json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    assert len(out["drafts"]) == 4 and out["unique_setups"] == 1
    setups = {(d["room_id"], tuple(d["object_ids"]), d["agent_type_id"]) for d in out["drafts"]}
    assert len(setups) == 1
    assert seen["prompt"].count('"setup": 1') == 4 and "share a setup" in seen["prompt"]
