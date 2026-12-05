from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from jose import JWTError, jwt

from app.database import get_db
from app.config import settings
from app.crud.user import get_user_by_id

security = HTTPBearer()


async def get_current_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    token = creds.credentials
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        user_id_raw = payload.get("sub")
        if user_id_raw is None:
            raise HTTPException(status_code=401, detail="Invalid token")
        try:
            user_id = int(user_id_raw)
        except (TypeError, ValueError):
            raise HTTPException(status_code=401, detail="Invalid token")
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")

    user = await get_user_by_id(db, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="User inactive")
    # Blind review: note who's asking, so responses hide the recorder / QA
    # names they mustn't see (core/identity.py).
    from app.core.identity import IDENTITIES_PERMISSION, set_viewer
    from app.core.permissions import _granted_permission_codes
    sees = bool(user.role and user.role.name == "super_admin") or \
        IDENTITIES_PERMISSION in await _granted_permission_codes(db, user)
    # An admin working in the recorder / QA view sees exactly what that role
    # sees - no names. The header can only take visibility away, never grant
    # it, so a client that leaves it out gains nothing it didn't have.
    if request.headers.get("x-orbit-view", "").lower() in ("recorder", "qa"):
        sees = False
    set_viewer(user.user_id, sees)
    return user


async def get_current_active_user(current_user=Depends(get_current_user)):
    if not current_user.is_active:
        raise HTTPException(status_code=403, detail="Inactive user")
    return current_user
