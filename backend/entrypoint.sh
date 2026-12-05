#!/bin/sh
set -e

# psql cannot parse the SQLAlchemy-style "+asyncpg" driver suffix.
PSQL_URL=$(echo "$DATABASE_URL" | sed 's#+asyncpg##')

echo "Waiting for postgres..."
attempt=0
until pg_isready -d "$PSQL_URL" >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "Postgres did not become ready in time, exiting." >&2
    exit 1
  fi
  sleep 1
done
echo "Postgres is ready."

# NOTE: schema.sql / seed.sql / dev_seed.sql / alter.sql are applied by the
# FastAPI startup hook (app/core/migrate.py) instead of here. Keeping a
# single migration path avoids two processes racing to apply the same SQL
# on boot, and lets the app gate each file per-deployment via
# app/config.py (RUN_SEED_DATA, RUN_DEV_SEED_DATA).

echo "Starting FastAPI..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
