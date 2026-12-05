"""Report an issue: anyone sends a bug / query; only admins see and handle them."""


async def test_reports_flow(client, login):
    rec, qa, admin, sa = await login("recorder"), await login("qa"), await login("admin"), await login("super_admin")

    r = await client.post("/api/reports", headers=rec, json={
        "kind": "bug", "title": "Start button does nothing", "description": "Clicked Start on TSK-RES-001, nothing happened.",
        "page": "/my-assignments"})
    assert r.status_code == 201, r.text
    bug = r.json()
    assert bug["status"] == "open" and bug["reporter_role"] == "recorder" and bug["page"] == "/my-assignments"
    r = await client.post("/api/reports", headers=qa, json={
        "kind": "query", "title": "Pass rate scale?", "description": "Is 70% the pass mark for accuracy?"})
    assert r.status_code == 201, r.text

    # validation
    assert (await client.post("/api/reports", headers=rec, json={"kind": "idea", "title": "xxx", "description": "yyyyy"})).status_code == 422
    assert (await client.post("/api/reports", headers=rec, json={"kind": "bug", "title": "x", "description": "yyyyy"})).status_code == 422

    # only admins list everything; people see their own
    assert (await client.get("/api/reports", headers=rec)).status_code == 403
    assert (await client.get("/api/reports", headers=qa)).status_code == 403
    mine = (await client.get("/api/reports/mine", headers=rec)).json()
    assert [x["report_id"] for x in mine] == [bug["report_id"]]
    for h in (admin, sa):
        r = await client.get("/api/reports", headers=h)
        assert r.status_code == 200 and len(r.json()) >= 2
        assert int(r.headers["x-open-count"]) >= 2
    bugs = (await client.get("/api/reports", params={"kind": "bug"}, headers=admin)).json()
    assert all(x["kind"] == "bug" for x in bugs)

    # admin handles it; the reporter sees the status + note
    r = await client.patch(f"/api/reports/{bug['report_id']}", headers=admin,
                           json={"status": "resolved", "admin_note": "Fixed in today's build."})
    assert r.status_code == 200 and r.json()["status"] == "resolved" and r.json()["handled_by_name"]
    assert (await client.patch(f"/api/reports/{bug['report_id']}", headers=rec, json={"status": "open"})).status_code == 403
    mine = (await client.get("/api/reports/mine", headers=rec)).json()
    assert mine[0]["status"] == "resolved" and mine[0]["admin_note"] == "Fixed in today's build."
    assert (await client.get("/api/reports", params={"status": "open"}, headers=admin)).json()[0]["status"] == "open"
