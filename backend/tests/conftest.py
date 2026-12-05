"""
Backend test harness.

Runs against a dedicated `<db>_test` Postgres database (never the dev DB),
dropped and rebuilt from sql/*.sql at the start of every session, so the
suite always starts from exactly the schema + seed data a fresh install gets.

Run inside the backend container:
    docker compose exec backend sh -c "pip install -q -r requirements-dev.txt && pytest -q"
"""

import asyncio
import os

# Must happen before anything imports app.config / app.database.
_base_url = os.environ["DATABASE_URL"]
_base, _dbname = _base_url.rsplit("/", 1)
TEST_DB = _dbname.split("?")[0] + "_test"
os.environ["DATABASE_URL"] = f"{_base}/{TEST_DB}"
os.environ["ENVIRONMENT"] = "test"

import asyncpg  # noqa: E402
import httpx  # noqa: E402
import pytest  # noqa: E402

from app.main import app  # noqa: E402
from app.core.migrate import run_migrations, _asyncpg_dsn  # noqa: E402
from app.core.permissions import (  # noqa: E402
    apply_role_permission_migrations, sync_default_role_permissions, sync_permissions,
)
from app.core.rate_limit import reset_rate_limits  # noqa: E402


async def _rebuild_test_db() -> None:
    conn = await asyncpg.connect(_asyncpg_dsn(use_default_db=True))
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{TEST_DB}" WITH (FORCE)')
    finally:
        await conn.close()
    await run_migrations()  # recreates the DB, then schema/seed/alter
    new_codes = await sync_permissions()
    await sync_default_role_permissions(new_codes)
    await apply_role_permission_migrations()


@pytest.fixture(scope="session", autouse=True)
def _test_database():
    asyncio.run(_rebuild_test_db())
    yield


@pytest.fixture(autouse=True)
def _clear_rate_limits():
    reset_rate_limits()
    yield


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


# Demo accounts from sql/seed.sql + sql/dev_seed.sql. Their password is
# "<email local part>" + DEMO_PASSWORD_SUFFIX (set this environment variable
# to run the login tests; it is not stored in the repository).
DEMO_PASSWORD_SUFFIX = os.environ.get("DEMO_PASSWORD_SUFFIX", "")
ACCOUNTS = {
    "super_admin": "systemuser@gmail.com",
    "admin": "admin1@gmail.com",
    "qa": "qa1@gmail.com",
    "recorder": "recorder1@gmail.com",
}


@pytest.fixture
def login(client):
    async def _login(role: str) -> dict:
        if not DEMO_PASSWORD_SUFFIX:
            pytest.skip("set DEMO_PASSWORD_SUFFIX to run login tests")
        email = ACCOUNTS[role]
        r = await client.post(
            "/api/auth/login",
            json={"email": email, "password": email.split("@")[0] + DEMO_PASSWORD_SUFFIX},
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _login
