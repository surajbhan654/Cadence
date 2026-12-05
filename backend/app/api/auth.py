from fastapi import APIRouter, Depends, HTTPException, Response, Request
from sqlalchemy.ext.asyncio import AsyncSession
from datetime import datetime, timedelta, timezone

from app.database import get_db
from app.crud.user import get_user_by_id, get_user_by_email, set_password
from app.config import settings
from app.schemas.auth import LoginRequest, Token, TokenRefresh, UserSessionInfo
from app.schemas.user import ChangePasswordRequest
from app.crud.user_session import (
    create_session,
    get_session_by_refresh_token,
    delete_session,
    delete_all_sessions_for_user,
)
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    verify_password,
)
from app.core.permissions import _granted_permission_codes
from app.core.cookies import set_refresh_cookie, clear_refresh_cookie
from app.core.exceptions import (
    UserNotRegisteredException,
    InvalidCredentialsException,
    AccountNotApprovedException,
    InvalidEmailDomainException,
)
from app.core.deps import get_current_active_user
from app.models.user import User

router = APIRouter()


def _device_type(request: Request) -> str:
    ua = (request.headers.get("user-agent") or "").lower()
    if "mobile" in ua:
        return "mobile"
    if "tablet" in ua:
        return "tablet"
    return "web"


async def _user_session_info(db: AsyncSession, user: User) -> UserSessionInfo:
    permission_codes = sorted(await _granted_permission_codes(db, user))
    return UserSessionInfo(
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        role=user.role.name if user.role else "",
        shift_id=user.shift_id,
        shift_name=user.shift.name if user.shift else None,
        is_approved=user.is_approved,
        is_active=user.is_active,
        must_change_password=user.must_change_password,
        avatar_version=user.avatar_version,
        emp_id=user.emp_id,
        labeller_id=user.labeller_id,
        permissions=permission_codes,
    )


async def _issue_tokens(db: AsyncSession, user: User, request: Request, response: Response) -> Token:
    """The ONLY place JWTs get minted, for every login path.

    - access_token: short-lived, returned in the JSON body, sent by the
      frontend as `Authorization: Bearer <token>` on every subsequent request.
    - refresh_token: long-lived, set ONLY as an httpOnly cookie (never in the
      JSON body / readable by JS) so it can't be stolen via XSS. The
      frontend never sees or handles it directly - see /auth/refresh and
      /auth/session, which both work purely off the cookie.
    """
    access_token = create_access_token(data={"sub": str(user.user_id)})
    refresh_token = create_refresh_token()
    expires_at = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)

    await create_session(
        db,
        user.user_id,
        refresh_token,
        expires_at,
        device_type=_device_type(request),
    )

    set_refresh_cookie(response, refresh_token)

    return Token(
        access_token=access_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        token_type="bearer",
        user=await _user_session_info(db, user),
    )


@router.post("/login", response_model=Token)
async def password_login(
    payload: LoginRequest,
    response: Response,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """The only login path: email + password.

    1. Reject a non-company email domain outright, before ever touching the
       users table - keeps the message the same whether or not that email
       happens to exist.
    2. Find user by email -> if none, tell them plainly they're not
       registered (per product requirement: only an admin-created account
       can ever log in). NOTE: this is a deliberate tradeoff - it does mean
       an attacker can learn whether an email is registered, in exchange
       for a clearer message to real users. If that tradeoff ever needs to
       change, collapse this back into a single InvalidCredentialsException.
    3. If the user exists, verify the password hash.
    4. If correct AND the account is active/approved -> issue tokens.
    """
    allowed_domain = settings.ALLOWED_EMAIL_DOMAIN.strip().lower()
    if allowed_domain and not payload.email.strip().lower().endswith(f"@{allowed_domain}"):
        raise InvalidEmailDomainException()

    user = await get_user_by_email(db, payload.email)
    if not user or not user.is_active:
        raise UserNotRegisteredException()
    if not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise InvalidCredentialsException()
    if not user.is_approved:
        raise AccountNotApprovedException()

    return await _issue_tokens(db, user, request, response)


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    if not verify_password(payload.current_password, current_user.password_hash or ""):
        raise InvalidCredentialsException()

    new_hash = hash_password(payload.new_password)
    await set_password(db, current_user.user_id, new_hash, must_change_password=False)
    # Force re-login on every other device/tab with the old password.
    await delete_all_sessions_for_user(db, current_user.user_id)

    return {"message": "Password changed successfully"}


@router.post("/refresh", response_model=TokenRefresh)
async def refresh_access_token(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    refresh_token = request.cookies.get("refresh_token")
    if not refresh_token:
        raise HTTPException(status_code=401, detail="session_expired")

    session = await get_session_by_refresh_token(db, refresh_token)
    if not session or session.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="session_expired")

    new_access_token = create_access_token(data={"sub": str(session.user_id)})
    return TokenRefresh(
        access_token=new_access_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


@router.get("/session")
async def get_session(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    refresh_token = request.cookies.get("refresh_token")
    if not refresh_token:
        raise HTTPException(status_code=401, detail="session_expired")

    session = await get_session_by_refresh_token(db, refresh_token)
    if not session or session.expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=401, detail="session_expired")

    user = await get_user_by_id(db, session.user_id)
    if not user:
        raise HTTPException(status_code=401, detail="session_expired")

    new_access_token = create_access_token(data={"sub": str(user.user_id)})

    return {
        "access_token": new_access_token,
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "user": await _user_session_info(db, user),
    }


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    refresh_token = request.cookies.get("refresh_token")
    if refresh_token:
        await delete_session(db, refresh_token)
    clear_refresh_cookie(response)
    return {"message": "Logged out successfully"}
