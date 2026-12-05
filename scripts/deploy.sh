#!/usr/bin/env bash
# ============================================================
# ORBIT deploy, run ON the GCP VM inside the deployed checkout.
#
#   ./scripts/deploy.sh            deploy if GitLab's main has a new commit
#   ./scripts/deploy.sh --force    test + deploy the current main even if unchanged
#                                  (or a commit that failed before)
#
# Steps (stops at the first failure; the live site is only touched after
# the tests pass):
#   1. ask GitLab for main's latest commit - nothing new -> exit (the cheap path)
#   2. backend tests (throwaway Postgres, never the live DB) + frontend build
#   3. back up the live database (keeps the 14 newest in backups/)
#   4. move the checkout to the new commit, rebuild backend + frontend only
#   5. wait for /health - if it never answers, roll back to the previous commit
#
# Settings (optional, in the environment or scripts/deploy.conf - git-ignored):
#   DEPLOY_BRANCH=main      branch to deploy
#   COMPOSE_PROJECT=        compose project name, only if the stack was started
#                           with -p (default: compose's own, i.e. the folder name)
#   SKIP_TESTS=0            1 = skip step 2 (emergency only)
# Secrets stay in .env.prod next to docker-compose.prod.yml, never in git.
# ============================================================
set -Eeuo pipefail

cd "$(dirname "$0")/.."
ROOT=$(pwd)
[ -f scripts/deploy.conf ] && . scripts/deploy.conf
DEPLOY_BRANCH=${DEPLOY_BRANCH:-main}
SKIP_TESTS=${SKIP_TESTS:-0}
FORCE=0; [ "${1:-}" = "--force" ] && FORCE=1

mkdir -p logs backups
LOG="$ROOT/logs/deploy.log"
log() { echo "[$(date '+%F %T')] $*" | tee -a "$LOG"; }

# one deploy at a time (a timer run never overlaps a manual one)
exec 9>"$ROOT/logs/.deploy.lock"
flock -n 9 || { echo "Another deploy is running - try again later."; exit 0; }

DC=(docker compose --env-file .env.prod -f docker-compose.prod.yml)
[ -n "${COMPOSE_PROJECT:-}" ] && DC=(docker compose -p "$COMPOSE_PROJECT" --env-file .env.prod -f docker-compose.prod.yml)

[ -f .env.prod ] || { log "ERROR: .env.prod not found in $ROOT"; exit 1; }

# ---- 1. anything new? ------------------------------------------------------
git fetch --quiet origin "$DEPLOY_BRANCH"
NEW=$(git rev-parse "origin/$DEPLOY_BRANCH")
PREV=$(git rev-parse HEAD)
if [ "$NEW" = "$PREV" ] && [ "$FORCE" = 0 ]; then
  exit 0                                   # up to date: no log line, no work
fi
FAILED_MARK="$ROOT/logs/.failed-commit"
if [ "$FORCE" = 0 ] && [ "$(cat "$FAILED_MARK" 2>/dev/null)" = "$NEW" ]; then
  exit 0                                   # this commit already failed: wait for a new one (or --force)
fi
fail() { echo "$NEW" > "$FAILED_MARK"; log "FAILED: $* - nothing deployed"; exit 1; }
log "Deploying ${NEW:0:8} (was ${PREV:0:8}) - $(git log -1 --format=%s "$NEW")"

# ---- 2. tests on the new commit (a separate worktree; live files untouched) --
TAG=$(date +%s)
WT="$ROOT/.deploy-test-$TAG"
NET="orbit-deploy-$TAG"; PG="orbit-deploy-pg-$TAG"
cleanup() {
  docker rm -f "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "orbit-backend-test:$TAG" "orbit-frontend-test:$TAG" >/dev/null 2>&1 || true
  git worktree remove --force "$WT" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [ "$SKIP_TESTS" != 1 ]; then
  git worktree add --quiet --detach "$WT" "$NEW"
  log "Running backend tests..."
  docker network create "$NET" >/dev/null
  docker run -d --name "$PG" --network "$NET" \
    -e POSTGRES_PASSWORD=ci -e POSTGRES_DB=shiftdb postgres:15-alpine >/dev/null
  docker build -q -t "orbit-backend-test:$TAG" "$WT/backend" >/dev/null
  for _ in $(seq 1 30); do docker exec "$PG" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
  if ! docker run --rm --network "$NET" \
      -v "$WT/backend:/src:ro" \
      -e DATABASE_URL="postgresql+asyncpg://postgres:ci@$PG:5432/shiftdb" \
      -e SECRET_KEY=deploy-test-only \
      -e BACKEND_CORS_ORIGINS='["http://localhost"]' \
      -e GEMINI_API_KEY= -e PYTHONDONTWRITEBYTECODE=1 \
      "orbit-backend-test:$TAG" \
      sh -c "pip install -q -r /src/requirements-dev.txt && cp -r /src/tests /src/pytest.ini /app/ && cd /app && python -m pytest -q -p no:cacheprovider" \
      >>"$LOG" 2>&1; then
    fail "backend tests (details above in this log)"
  fi
  log "Backend tests passed. Checking the frontend build..."
  if ! docker build -q --build-arg VITE_API_URL=/api -t "orbit-frontend-test:$TAG" "$WT/frontend" >>"$LOG" 2>&1; then
    fail "frontend build"
  fi
  log "Frontend build OK."
else
  log "Tests skipped (SKIP_TESTS=1)."
fi

# ---- 3. back up the live database -----------------------------------------
BACKUP="backups/shiftdb-$(date +%Y%m%d-%H%M%S)-${NEW:0:8}.sql.gz"
"${DC[@]}" exec -T postgres pg_dump -U postgres shiftdb | gzip > "$BACKUP"
ls -1t backups/shiftdb-*.sql.gz | tail -n +15 | xargs -r rm -f
log "Database backed up to $BACKUP"

# ---- 4. deploy -------------------------------------------------------------
PORT=$(grep -E '^BACKEND_PORT=' .env.prod | cut -d= -f2 || true); PORT=${PORT:-8001}
healthy() {
  for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && return 0; sleep 2; done
  return 1
}
git reset --quiet --hard "$NEW"            # .env.prod / backups / logs are git-ignored, so they stay
"${DC[@]}" up -d --build backend frontend >>"$LOG" 2>&1
# newest Adminer (pull_policy: always) - a failure here never blocks the deploy
"${DC[@]}" up -d adminer >>"$LOG" 2>&1 || log "WARN: could not update Adminer"

# ---- 5. health check, roll back if needed -----------------------------------
if healthy; then
  docker image prune -f >/dev/null 2>&1 || true
  rm -f "$FAILED_MARK"
  log "DONE: ${NEW:0:8} is live."
else
  log "Backend did not answer /health - rolling back to ${PREV:0:8}"
  git reset --quiet --hard "$PREV"
  "${DC[@]}" up -d --build backend frontend >>"$LOG" 2>&1
  echo "$NEW" > "$FAILED_MARK"
  healthy && log "Rolled back: ${PREV:0:8} is live again." || log "ROLLBACK ALSO UNHEALTHY - check 'docker compose logs backend'. Backup: $BACKUP"
  exit 1
fi
