"""Shared refresh-token cookie settings for auth endpoints."""

from app.config import settings

REFRESH_COOKIE_NAME = "refresh_token"


def refresh_cookie_params() -> dict:
    """Keyword args for Response.set_cookie / delete_cookie."""
    params = {
        "key": REFRESH_COOKIE_NAME,
        "httponly": True,
        "secure": settings.COOKIE_SECURE,
        "samesite": settings.COOKIE_SAMESITE,
        "path": settings.COOKIE_PATH,
        "max_age": settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 3600,
    }
    if settings.COOKIE_DOMAIN:
        params["domain"] = settings.COOKIE_DOMAIN
    return params


def set_refresh_cookie(response, token: str) -> None:
    params = refresh_cookie_params()
    key = params.pop("key")
    response.set_cookie(key, value=token, **params)


def clear_refresh_cookie(response) -> None:
    # delete_cookie must match the attributes used when the cookie was set.
    params = refresh_cookie_params()
    key = params.pop("key")
    params.pop("max_age", None)
    response.delete_cookie(key, **params)
