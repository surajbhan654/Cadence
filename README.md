# Cadence

A task-management platform for a recording-and-review workflow: tasks are
catalogued, assigned to a recorder, recorded, and reviewed by QA before
being marked complete. See [`PLATFORM_OVERVIEW.md`](PLATFORM_OVERVIEW.md)
for a client-facing overview of the platform, roles, and demo logins.

Stack: FastAPI + SQLAlchemy (async) + PostgreSQL on the backend, React +
Vite on the frontend, everything containerized with Docker Compose.

## Live Demo

**https://130-210-28-134.sslip.io** (hosted on Oracle Cloud, HTTPS)

Open it in Chrome or Edge and allow the microphone to talk to the voice agent.

| Role | Email | Password |
|---|---|---|
| Admin | `admin1@gmail.com` | `admin1@123` |
| QA | `qa1@gmail.com` | `qa1@123` |
| Recorder | `recorder1@gmail.com` | `recorder1@123` |


## How to Run

### Development

```
docker compose --env-file .env.dev up --build
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8001
- Adminer (DB admin UI): http://localhost:8080
- Postgres: localhost:5432

The backend runs with `--reload` and the frontend with Vite's dev server,
both bind-mounted from your local `backend/` and `frontend/` folders, so
code changes apply live without a rebuild.

If a default port is already taken on your machine, either override it in
`.env.dev` (e.g. `BACKEND_PORT=8010`) or run `./scripts/dev-up.sh` instead,
which picks a free port for each service automatically.

Schema, bootstrap data, and demo accounts are seeded automatically on
first boot — see [`PLATFORM_OVERVIEW.md`](PLATFORM_OVERVIEW.md) for the
demo logins.

### Production

```
docker compose --env-file .env.prod -f docker-compose.prod.yml up --build -d
```

1. Copy `.env.prod.example` to `.env.prod` and fill in every `CHANGE_ME`
   value (DB password, JWT secret, your real domain/API URL, CORS origins).
2. Run the command above from the project root.
3. To deploy a code change afterward, rebuild just the service that
   changed rather than the whole stack, e.g.:
   ```
   docker compose -f docker-compose.prod.yml up -d --build frontend
   docker compose -f docker-compose.prod.yml up -d --build backend
   ```

Ports in production are **fixed**, not auto-detected (see the comments in
`docker-compose.prod.yml`) — nginx (or whatever reverse proxy sits in
front) has these exact ports hardcoded in its routing config, so if one is
already taken, stop whatever's using it rather than letting a port silently
shift.

Only the `systemuser@gmail.com` super_admin login is meant to be
long-term in production — change its password after first login.

## Repository Layout

```
backend/    FastAPI app, SQLAlchemy models, SQL migrations (backend/sql/)
frontend/   React + Vite app
scripts/    Dev convenience scripts (free-port detection)
```
