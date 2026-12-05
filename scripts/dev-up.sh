#!/bin/sh
# Starts the dev stack, automatically picking a free host port for every
# service whose default (postgres 5432, adminer 8080, backend 8001,
# frontend 3000) is already taken on this machine - so "port already in
# use" never blocks startup.
#
# Usage: ./scripts/dev-up.sh
set -e
cd "$(dirname "$0")/.."

FIND="./scripts/find-free-port.sh"

POSTGRES_PORT=$("$FIND" 5432)
ADMINER_PORT=$("$FIND" 8080)
BACKEND_PORT=$("$FIND" 8001)
FRONTEND_PORT=$("$FIND" 3000)

export POSTGRES_PORT ADMINER_PORT BACKEND_PORT FRONTEND_PORT

echo "Using ports — postgres:$POSTGRES_PORT  adminer:$ADMINER_PORT  backend:$BACKEND_PORT  frontend:$FRONTEND_PORT"

if [ "$BACKEND_PORT" != "8001" ]; then
  echo "NOTE: backend moved to port $BACKEND_PORT (8001 was busy)."
  echo "      Update frontend/.env.development's VITE_API_URL to match if the frontend can't reach the API."
fi

docker compose --env-file .env.dev up --build
