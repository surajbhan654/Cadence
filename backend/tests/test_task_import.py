"""Import from sheet: template, parse (CSV + Excel), name matching, the same
rules as a manual task, look-alikes, permissions and file limits."""

import io

from openpyxl import Workbook, load_workbook

HEADER = ("Title,Description,Category,Priority,Estimated time (min),Agent,Collection types,Domain,Room,"
          "Interaction objects,Operational focus,Gender,Handedness,Age group,Lighting,Obstacle density,Surface friction")


def _csv(*rows):
    return ("\n".join([HEADER, *rows]) + "\n").encode()


async def _parse(client, headers, data, name="t.csv", ctype="text/csv"):
    return await client.post("/api/tasks/import/parse", headers=headers, files={"file": (name, data, ctype)})


async def test_templates(client, login):
    admin = await login("admin")
    r = await client.get("/api/tasks/import/template.csv", headers=admin)
    assert r.status_code == 200 and "Title" in r.text and "Collection types" in r.text
    r = await client.get("/api/tasks/import/template.xlsx", headers=admin)
    assert r.status_code == 200 and r.content[:2] == b"PK"
    wb = load_workbook(io.BytesIO(r.content))
    assert {"Tasks", "Lists", "How to"} <= set(wb.sheetnames)
    ws = wb["Tasks"]
    assert ws["A1"].value.startswith("Title")
    assert len(ws.data_validations.dataValidation) >= 5     # dropdowns + the minutes range


async def test_parse_csv_matches_names_and_runs_the_rules(client, login):
    admin = await login("admin")
    data = _csv(
        "Stack zzimp,Stack four plates.,Kitchen And Food,P1,6,Human Operator,Ego; Kinematic,Residential,Kitchen,"
        "Cookware,Fine Motor Skill,Female,Left-handed,Young Adult,Dim,Low,Medium",
        "Bad zzimp,x,Nope,P9,abc,Robot Cat,Ego,Residential,Moon,,Fine Motor Skill,,,,,,",
        "Rules zzimp,x,Cleaning,,5,Drone / UAV,Human-Guided,Industrial,Kitchen,Laundry,Fine Motor Skill,,,,,,Medium",
        ",,,,,,,,,,,,,,,,",
        "Time zzimp,x,Cleaning,,99,Human Operator,Kinematic,Residential,Kitchen,,Fine Motor Skill,,,,,,",
    )
    r = await _parse(client, admin, data)
    assert r.status_code == 200, r.text
    body = r.json()
    rows = {x["row_number"]: x for x in body["rows"]}
    assert set(rows) == {2, 3, 4, 6}                      # the empty row is skipped
    ok = rows[2]
    assert ok["valid"] and ok["spec"]["priority"] == "P1" and len(ok["spec"]["collection_type_ids"]) == 2
    assert {e["field"] for e in rows[3]["errors"]} >= {"category", "priority", "estimated_time_minutes", "agent", "room"}
    assert not rows[4]["valid"] and any("domain" in e["message"] for e in rows[4]["errors"])
    assert any("between" in e["message"] for e in rows[6]["errors"])
    assert body["valid_count"] == 1

    # the parsed spec goes straight into bulk import
    r = await client.post("/api/tasks/bulk-import", headers=admin,
                          json={"source": "sheet", "rows": [ok["spec"]], "all_or_nothing": True})
    assert r.status_code == 201 and len(r.json()["created"]) == 1
    assert r.json()["created"][0]["generation_source"] == "sheet"

    # the same title again is flagged as an exact look-alike
    again = (await _parse(client, admin, data)).json()
    first = next(x for x in again["rows"] if x["row_number"] == 2)
    assert first["similar"] and first["similar"][0]["exact"]
    assert not first["valid"] and "already has this title" in first["errors"][0]["message"]


async def test_parse_xlsx(client, login):
    admin = await login("admin")
    wb = Workbook()
    ws = wb.active
    ws.title = "Tasks"
    ws.append([h + (" *" if h in ("Title", "Description") else "") for h in HEADER.split(",")])
    ws.append(["Fold zzxl", "Fold towels.", "Laundry And Fabric", "P2", 6, "Human Operator", "Egocentric (Ego)",
               "Residential", "Bedroom", "Laundry", "Daily Living Assistance (ADL)", "", "", "", "", "", ""])
    buf = io.BytesIO()
    wb.save(buf)
    r = await _parse(client, admin, buf.getvalue(), "t.xlsx",
                     "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    assert r.status_code == 200, r.text
    assert r.json()["valid_count"] == 1 and r.json()["sheet_name"] == "Tasks"


async def test_import_security_and_limits(client, login):
    admin, rec = await login("admin"), await login("recorder")
    # recorders: manual tasks only
    assert (await client.get("/api/tasks/import/template.xlsx", headers=rec)).status_code == 403
    assert (await _parse(client, rec, _csv())).status_code == 403
    # too big, wrong type, broken xlsx, missing columns, header only
    assert (await _parse(client, admin, b"a" * (2 * 1024 * 1024 + 10))).status_code == 413
    assert (await _parse(client, admin, b"hello", "t.pdf", "application/pdf")).status_code == 422
    assert (await _parse(client, admin, b"PK\x03\x04broken", "t.xlsx")).status_code == 422
    assert (await _parse(client, admin, b"Title,Description\nx,y\n")).status_code == 422
    assert (await _parse(client, admin, _csv())).status_code == 422
    # too many rows
    row = "T,D,Cleaning,,5,Human Operator,Kinematic,Residential,Kitchen,,Fine Motor Skill,,,,,,"
    assert (await _parse(client, admin, _csv(*([row] * 501)))).status_code == 422


async def test_same_rules_for_every_path_and_nothing_invalid_reaches_the_db(client, login):
    """Manual, sheet and AI rows share TaskSpec + validate_spec; a bad row
    sent straight to the API (skipping the review screen) is never stored,
    and sheet rows - like AI drafts - may not repeat an existing task."""
    admin = await login("admin")
    good = (await _parse(client, admin, _csv(
        "Rinse zzrules,Rinse two cups.,Kitchen And Food,P2,4,Human Operator,Kinematic,Residential,Kitchen,,"
        "Fine Motor Skill,,,,,,"))).json()["rows"][0]["spec"]
    before = (await client.get("/api/tasks", headers=admin, params={"search": "zzrules"})).json()

    bad = [
        {**good, "estimated_time_minutes": 999},                     # outside the limits
        {**good, "room_id": 999999},                                  # unknown id
        {**good, "title": ""},                                        # required
        {**good, "parameters": {"gender": good["room_id"]}},          # wrong kind
    ]
    for source in ("sheet", "ai"):
        for row in bad:
            r = await client.post("/api/tasks/bulk-import", headers=admin,
                                  json={"source": source, "rows": [row], "all_or_nothing": True})
            assert r.status_code in (201, 422) and not r.json().get("created"), (source, row, r.text)
    for row in bad:
        assert (await client.post("/api/tasks", headers=admin, json=row)).status_code == 422
    after = (await client.get("/api/tasks", headers=admin, params={"search": "zzrules"})).json()
    assert len(after) == len(before)                                  # nothing was stored

    # sheet rows may not repeat an existing task (same as AI)
    r = await client.post("/api/tasks/bulk-import", headers=admin, json={"source": "sheet", "rows": [good]})
    assert len(r.json()["created"]) == 1
    r = await client.post("/api/tasks/bulk-import", headers=admin,
                          json={"source": "sheet", "rows": [{**good, "title": "rinse  ZZRULES!"}]})
    assert not r.json()["created"] and "already has this title" in r.json()["errors"][0]["error"]
