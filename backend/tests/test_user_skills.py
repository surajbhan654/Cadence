"""Operator skills / badges on users."""

from tests.helpers import load_tx


async def test_set_user_skills(client, login):
    admin, rec = await login("admin"), await login("recorder")
    tx = await load_tx(client, admin)
    skills = [i["item_id"] for i in (await client.get("/api/taxonomy", headers=admin)).json()["items"] if i["kind"] == "skill" and i["is_active"]][:2]
    assert len(skills) == 2
    users = (await client.get("/api/users", params={"role": "recorder", "limit": 1}, headers=admin)).json()
    uid = users[0]["user_id"]

    r = await client.put(f"/api/users/{uid}/skills", headers=admin, json={"skill_ids": skills})
    assert r.status_code == 200, r.text
    assert sorted(r.json()["skill_ids"]) == sorted(skills)
    listed = next(u for u in (await client.get("/api/users", params={"role": "recorder", "limit": 50}, headers=admin)).json() if u["user_id"] == uid)
    assert sorted(listed["skill_ids"]) == sorted(skills)

    # remove one, then put it back (reactivates the same row)
    r = await client.put(f"/api/users/{uid}/skills", headers=admin, json={"skill_ids": skills[:1]})
    assert r.json()["skill_ids"] == skills[:1]
    r = await client.put(f"/api/users/{uid}/skills", headers=admin, json={"skill_ids": skills})
    assert sorted(r.json()["skill_ids"]) == sorted(skills)

    # unknown / non-skill ids are refused
    r = await client.put(f"/api/users/{uid}/skills", headers=admin, json={"skill_ids": [tx("domain", "residential")]})
    assert r.status_code == 400 and r.json()["error"] == "unknown_skills", r.text

    # recorders can't change skills; admins can't touch a super admin
    assert (await client.put(f"/api/users/{uid}/skills", headers=rec, json={"skill_ids": []})).status_code == 403
    sa_id = (await client.get("/api/users/me", headers=await login("super_admin"))).json()["user_id"]
    assert (await client.put(f"/api/users/{sa_id}/skills", headers=admin, json={"skill_ids": []})).status_code == 404

    await client.put(f"/api/users/{uid}/skills", headers=admin, json={"skill_ids": []})
