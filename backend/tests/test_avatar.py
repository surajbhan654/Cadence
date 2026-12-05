"""Profile pictures: small compressed images, versioned for caching."""

import base64

# 1x1 WebP (a real, tiny image)
WEBP_1PX = base64.b64decode("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=")


async def test_avatar_upload_fetch_remove(client, login):
    rec = await login("recorder")
    me = (await client.get("/api/users/me", headers=rec)).json()
    assert me["avatar_version"] is None

    url = "data:image/webp;base64," + base64.b64encode(WEBP_1PX).decode()
    r = await client.put("/api/users/me/avatar", headers=rec, json={"data_url": url})
    assert r.status_code == 200, r.text
    v = r.json()["avatar_version"]

    session = (await client.get("/api/auth/session", headers=rec)).json()["user"]
    assert session["avatar_version"] == v                      # the client learns the version at sign-in
    admin = await login("admin")
    listed = next(u for u in (await client.get("/api/users", params={"role": "recorder", "limit": 50}, headers=admin)).json()
                  if u["user_id"] == me["user_id"])
    assert listed["avatar_version"] == v

    img = await client.get(f"/api/users/{me['user_id']}/avatar", params={"v": v}, headers=admin)
    assert img.status_code == 200 and img.content == WEBP_1PX
    assert img.headers["content-type"] == "image/webp"
    assert "immutable" in img.headers["cache-control"]

    # not an image / wrong type / too big
    bad = await client.put("/api/users/me/avatar", headers=rec, json={"data_url": "data:image/png;base64," + base64.b64encode(b"hello").decode()})
    assert bad.status_code == 400
    big = "data:image/webp;base64," + base64.b64encode(b"RIFF" + b"0" * 120_000).decode()
    assert (await client.put("/api/users/me/avatar", headers=rec, json={"data_url": big})).status_code in (400, 422)

    assert (await client.delete("/api/users/me/avatar", headers=rec)).status_code == 204
    rec = await login("recorder")
    assert (await client.get("/api/users/me", headers=rec)).json()["avatar_version"] is None
    assert (await client.get(f"/api/users/{me['user_id']}/avatar", headers=rec)).status_code == 404
