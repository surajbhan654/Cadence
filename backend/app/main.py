from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import settings
from app.api.router import api_router
from app.core.logger import logger
from app.core.migrate import run_migrations
from app.core.permissions import sync_permissions, sync_default_role_permissions, apply_role_permission_migrations
from app.core.exceptions import install_exception_handlers

from app.api import ai_generate, task_import, voice_agent

app = FastAPI(title="Cadence API", docs_url="/api/docs", openapi_url="/api/openapi.json")

install_exception_handlers(app)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # Paginated lists return their total here (body stays a plain array);
    # ETag lets the taxonomy client revalidate cheaply.
    expose_headers=["X-Total-Count", "X-Copies-Count", "X-Open-Count", "ETag"],
)

@app.middleware("http")
async def _invalidate_read_caches_on_write(request, call_next):
    """Any successful write may change what the dashboard summary counts -
    drop its short-lived cache so the next read is exact."""
    response = await call_next(request)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and response.status_code < 400:
        from app.api.dashboard import invalidate_summary_cache
        invalidate_summary_cache()
    return response


app.include_router(api_router, prefix="/api")
app.include_router(ai_generate.router, prefix="/api", tags=["ai"])
app.include_router(task_import.router, prefix="/api", tags=["tasks"])
app.include_router(voice_agent.router, prefix="/api", tags=["voice"])

@app.on_event("startup")
async def on_startup():
    # 1) Apply sql/schema.sql -> sql/seed.sql -> sql/alter.sql.
    #    Idempotent; safe to run on every boot.
    try:
        await run_migrations()
        logger.info("SQL migrations applied")
    except Exception as e:
        logger.exception(f"SQL migration failed: {e}")
        # Don't continue with sync_permissions if the schema isn't in place.
        return

    # 2) Reconcile the in-code permissions registry with the DB.
    try:
        new_codes = await sync_permissions()
        logger.info("Permissions synced")
    except Exception as e:
        logger.exception(f"Permission sync failed: {e}")
        return

    # 3) Give admin/qa/recorder a sensible default permission set - but only
    #    if a role currently has none (never overwrites customization).
    try:
        await sync_default_role_permissions(new_codes)
        await apply_role_permission_migrations()
        logger.info("Default role permissions applied")
    except Exception as e:
        logger.exception(f"Default role permission sync failed: {e}")


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "environment": settings.ENVIRONMENT,
        "cors_origins_count": len(settings.BACKEND_CORS_ORIGINS),
    }
