"""
Per-user sliding-window rate limiting, as a FastAPI dependency.

    @router.post("/ai-generate")
    async def ai_generate(..., _=Depends(rate_limit("ai_generate", limit=10, window_sec=60))):

Keyed by the authenticated user (falls back to client IP when there is no
user), so one noisy account can't burn a shared quota - e.g. the Gemini
API key behind AI generation.

State is in-process memory. That's correct for the current deployment
(a single uvicorn process - see entrypoint.sh); if the backend is ever run
with multiple workers/replicas, swap _hits for a shared store (Redis)
behind the same function signature.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque

from fastapi import Depends, HTTPException, Request, status

from app.core.deps import get_current_active_user
from app.models.user import User

_hits: dict[str, deque[float]] = defaultdict(deque)


def _check(key: str, limit: int, window_sec: int) -> int | None:
    """Record a hit; return seconds-until-retry if over the limit, else None."""
    now = time.monotonic()
    q = _hits[key]
    while q and q[0] <= now - window_sec:
        q.popleft()
    if len(q) >= limit:
        return max(1, int(q[0] + window_sec - now) + 1)
    q.append(now)
    return None


def rate_limit(scope: str, limit: int, window_sec: int):
    async def _dep(request: Request, user: User = Depends(get_current_active_user)) -> None:
        who = f"u{user.user_id}" if user else (request.client.host if request.client else "anon")
        retry_after = _check(f"{scope}:{who}", limit, window_sec)
        if retry_after is not None:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"rate_limited:{scope}",
                headers={"Retry-After": str(retry_after)},
            )

    return _dep


def reset_rate_limits() -> None:
    """Test helper."""
    _hits.clear()
