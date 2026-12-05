from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_, func
from sqlalchemy.orm import selectinload
from typing import List, Optional

from app.config import settings
from app.core.exceptions import BadRequestError, ConflictError
from app.database import get_db
from app.schemas.user import (
    UserCreate,
    UserUpdate,
    UserResponse,
    UserCreateResponse,
    UserSummary,
    PasswordResetRequest,
    PasswordResetResponse,
    UserSkillsUpdate,
    AvatarUpload,
)
from app.crud.user import (
    get_user_by_id,
    get_user_by_email,
    get_user_by_labeller_id,
    create_user,
    update_user,
    delete_user,
    set_password,
)
from app.crud.user_session import delete_all_sessions_for_user
from app.core.deps import get_current_active_user
from app.core.permissions import require_permission, _user_permission_codes
from app.core.security import hash_password, generate_temp_password
from app.models.user import User
from app.models.role import Role
from app.models.permission import Permission, RolePermission
from app.models.taxonomy import TaxonomyItem, UserSkill

router = APIRouter()

# A plain admin may manage users in the non-super_admin roles. We do allow
# admin users to be listed for assignment flows, but super_admin remains hidden.
ADMIN_RESTRICTED_ROLES = {"super_admin"}

# Fields a user may change on their OWN record without holding users.update.
# Anything else - role_id, is_approved, is_active - always requires
# users.update (or super_admin), even for a self-edit, otherwise a user
# could self-promote (e.g. set their own role_id to super_admin) or
# self-approve/self-reactivate their account.
SELF_EDITABLE_FIELDS = {"name", "labeller_id"}


def _is_plain_admin(user: User) -> bool:
    return bool(user.role and user.role.name == "admin")


def _assert_allowed_email_domain(email: str) -> None:
    """The same company-domain restriction enforced at login (see
    /auth/login) also applies here - an admin can't create an account the
    person could never actually sign into."""
    domain = settings.ALLOWED_EMAIL_DOMAIN.strip().lower()
    if domain and not email.strip().lower().endswith(f"@{domain}"):
        raise BadRequestError(
            f"Users must have a @{domain} email address.",
            error_code="email_domain_not_allowed",
            field="email",
        )


async def _assert_role_assignable_by(db: AsyncSession, current_user: User, role_id: int) -> None:
    """An admin (not super_admin) may assign admin, qa, or recorder roles."""
    if not _is_plain_admin(current_user):
        return
    role = (await db.execute(select(Role).where(Role.role_id == role_id))).scalar_one_or_none()
    if role and role.name in ADMIN_RESTRICTED_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Admins can only assign the Admin, QA, or Recorder role.",
        )


def _assert_target_visible_to(current_user: User, target: User) -> None:
    """A plain admin may not view/edit a super_admin, but admin users
    themselves are allowed to appear in assignment lists and be assigned work."""
    if _is_plain_admin(current_user) and target.role and target.role.name == "super_admin":
        raise HTTPException(status_code=404, detail="User not found")


async def _skills_by_user(db: AsyncSession, user_ids: list[int]) -> dict[int, list[int]]:
    """Active skills per user, in one query (ordered like the Skills list)."""
    if not user_ids:
        return {}
    rows = (await db.execute(
        select(UserSkill.user_id, UserSkill.skill_id)
        .join(TaxonomyItem, TaxonomyItem.item_id == UserSkill.skill_id)
        .where(UserSkill.user_id.in_(user_ids), UserSkill.is_active.is_(True), TaxonomyItem.is_active.is_(True))
        .order_by(TaxonomyItem.sort_order, TaxonomyItem.name)
    )).all()
    out: dict[int, list[int]] = {}
    for uid, sid in rows:
        out.setdefault(uid, []).append(sid)
    return out


async def _assert_shift_usable(db: AsyncSession, shift_id: int, current: Optional[int] = None):
    """The shift exists and is active - unless it's the one the user already has."""
    if shift_id == current:
        return
    from app.models.shift import Shift
    active = (await db.execute(select(Shift.is_active).where(Shift.shift_id == shift_id))).scalar_one_or_none()
    if active is None:
        raise BadRequestError("That shift doesn't exist.", error_code="unknown_shift", field="shift_id")
    if not active:
        raise BadRequestError("That shift is inactive - pick an active one.", error_code="shift_inactive", field="shift_id")


async def _valid_skill_ids(db: AsyncSession, ids: list[int]) -> list[int]:
    """De-duplicated skill ids, or 400 if any isn't an active skill."""
    wanted = list(dict.fromkeys(ids or []))
    if wanted:
        valid = set((await db.execute(
            select(TaxonomyItem.item_id).where(
                TaxonomyItem.item_id.in_(wanted), TaxonomyItem.kind == "skill", TaxonomyItem.is_active.is_(True))
        )).scalars().all())
        if any(s not in valid for s in wanted):
            raise BadRequestError("Some of these skills don't exist or were removed.",
                                  error_code="unknown_skills", field="skill_ids")
    return wanted


async def _assert_emp_id_free(db: AsyncSession, emp_id: Optional[str], except_user: Optional[int] = None):
    if not emp_id:
        return
    q = select(User.user_id).where(func.lower(User.emp_id) == emp_id.lower())
    if except_user:
        q = q.where(User.user_id != except_user)
    if (await db.execute(q)).first():
        raise ConflictError("That employee ID is already in use by another user.",
                            error_code="emp_id_already_registered", field="emp_id")


def _to_response(u: User, skill_ids: Optional[list[int]] = None) -> UserResponse:
    return UserResponse(
        skill_ids=skill_ids or [],
        avatar_version=u.avatar_version,
        user_id=u.user_id,
        email=u.email,
        name=u.name,
        labeller_id=u.labeller_id,
        emp_id=u.emp_id,
        role=u.role.name if u.role else "",
        shift_id=u.shift_id,
        shift_name=u.shift.name if u.shift else None,
        is_approved=u.is_approved,
        is_active=u.is_active,
        must_change_password=u.must_change_password,
        created_at=u.created_at,
        updated_at=u.updated_at,
    )


@router.get("/me", response_model=UserResponse)
async def get_current_user_info(
    current_user: User = Depends(require_permission("users.me")),
):
    return _to_response(current_user)


# Roles allowed to use the QA view (qa_mode.use ticked) - their users can be
# picked as reviewers too.
_qa_view_role_ids = (
    select(RolePermission.role_id)
    .join(Permission, Permission.permission_id == RolePermission.permission_id)
    .where(Permission.code == "qa_mode.use", Permission.is_active.is_(True), RolePermission.is_active.is_(True))
)


# ---- Profile picture -------------------------------------------------------
# The browser crops + compresses to a ~160px WebP (usually 5-20 KB) before
# upload; the server only checks it really is a small image. Clients cache
# it by version (localStorage + HTTP cache), so it's fetched once per change.
_AVATAR_TYPES = {"image/webp": b"RIFF", "image/jpeg": b"\xff\xd8\xff", "image/png": b"\x89PNG"}
_AVATAR_MAX_BYTES = 100_000


@router.put("/me/avatar")
async def upload_my_avatar(
    body: AvatarUpload,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    import base64, time
    from sqlalchemy import text, update as sa_update
    try:
        head, b64 = body.data_url.split(",", 1)
        mime = head.removeprefix("data:").removesuffix(";base64")
        data = base64.b64decode(b64, validate=True)
    except Exception:
        raise BadRequestError("That picture couldn't be read.", error_code="avatar_invalid")
    magic = _AVATAR_TYPES.get(mime)
    if not magic or not data.startswith(magic):
        raise BadRequestError("Use a JPG, PNG or WebP picture.", error_code="avatar_invalid")
    if len(data) > _AVATAR_MAX_BYTES:
        raise BadRequestError("That picture is too large.", error_code="avatar_too_large")
    version = int(time.time() * 1000)
    await db.execute(text(
        "INSERT INTO user_avatars (user_id, mime, data, updated_at) VALUES (:u, :m, :d, NOW()) "
        "ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = NOW()"
    ), {"u": current_user.user_id, "m": mime, "d": data})
    await db.execute(sa_update(User).where(User.user_id == current_user.user_id).values(avatar_version=version))
    await db.commit()
    return {"avatar_version": version, "bytes": len(data)}


@router.delete("/me/avatar", status_code=204)
async def remove_my_avatar(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    from sqlalchemy import text, update as sa_update
    await db.execute(text("DELETE FROM user_avatars WHERE user_id = :u"), {"u": current_user.user_id})
    await db.execute(sa_update(User).where(User.user_id == current_user.user_id).values(avatar_version=None))
    await db.commit()


@router.get("/{user_id}/avatar")
async def get_avatar(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(get_current_active_user),
):
    """The picture bytes. The URL carries ?v=<avatar_version>, so the
    response can be cached for a year - a new upload changes the URL."""
    from fastapi import Response
    from sqlalchemy import text
    row = (await db.execute(text("SELECT mime, data FROM user_avatars WHERE user_id = :u"), {"u": user_id})).first()
    if not row:
        raise HTTPException(status_code=404, detail="avatar_not_found")
    return Response(content=bytes(row.data), media_type=row.mime,
                    headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/qa-reviewers", response_model=List[UserSummary])
async def list_qa_reviewers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Every active, approved QA-role user - plus anyone whose role may use
    the QA view (e.g. admins) - for the "send for review to"
    picker on MyAssignmentsPage. Any authenticated user can call this (it's
    a low-privilege picker, not user management), unlike the full
    users.list-gated listing below."""
    query = (
        select(User)
        .join(User.role)
        .options(selectinload(User.shift), selectinload(User.role))
        .where(
            or_(Role.name == "qa", User.role_id.in_(_qa_view_role_ids)),
            User.is_active.is_(True), User.is_approved.is_(True),
        )
        .order_by(User.name)
    )
    # Blind review: only people who may see reviewers' names get the list
    # (everyone else's submissions are routed to a reviewer automatically).
    from app.core.identity import hidden
    if hidden(None):
        raise HTTPException(status_code=403, detail="missing_permission:identities.view")
    result = await db.execute(query)
    return [
        UserSummary(
            user_id=u.user_id, name=u.name, email=u.email,
            shift=u.shift.name if u.shift else None, role=u.role.name if u.role else "qa",
            avatar_version=u.avatar_version,
        )
        for u in result.scalars().all()
    ]


@router.get("/{user_id}/summary", response_model=UserSummary)
async def get_user_summary(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    """Minimal public-within-the-app profile for click-through popups (e.g.
    clicking a recorder/QA name on an assignment or recording row) - doesn't
    require users.list, only that the caller is logged in. Under blind
    review, someone without identities.view can only look themselves up."""
    from app.core.identity import hidden
    if hidden(user_id):
        raise HTTPException(status_code=404, detail="User not found")
    user = await get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    out = UserSummary(
        user_id=user.user_id, name=user.name, email=user.email,
        shift=user.shift.name if user.shift else None,
        role=user.role.name if user.role else "",
        avatar_version=user.avatar_version,
    )
    # admins (who can see the whole user list anyway) get the work details too
    is_sa = bool(current_user.role and current_user.role.name == "super_admin")
    if is_sa or "users.list" in await _user_permission_codes(db, current_user):
        out.labeller_id, out.emp_id, out.is_active = user.labeller_id, user.emp_id, user.is_active
        out.skill_ids = (await _skills_by_user(db, [user.user_id])).get(user.user_id, [])
    return out


@router.get("", response_model=List[UserResponse])
async def list_users(
    skip: int = 0,
    limit: int = 20,
    role: Optional[str] = None,
    is_active: Optional[bool] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.list")),
):
    query = select(User).options(selectinload(User.role), selectinload(User.shift))
    if role:
        if _is_plain_admin(current_user) and role == "super_admin":
            return []
        query = query.join(User.role).where(Role.name == role)
    elif _is_plain_admin(current_user):
        query = query.join(User.role).where(Role.name.in_(["admin", "qa", "recorder"]))
    if is_active is not None:
        query = query.where(User.is_active == is_active)
    query = query.offset(skip).limit(limit)
    users = list((await db.execute(query)).scalars().all())
    skills = await _skills_by_user(db, [u.user_id for u in users])
    return [_to_response(u, skills.get(u.user_id)) for u in users]


@router.post("", response_model=UserCreateResponse, status_code=201)
async def create_new_user(
    user_in: UserCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.create")),
):
    _assert_allowed_email_domain(user_in.email)

    existing = await get_user_by_email(db, user_in.email)
    if existing:
        raise ConflictError(
            "A user with that email already exists.",
            error_code="email_already_registered",
            field="email",
        )

    existing_labeller = await get_user_by_labeller_id(db, user_in.labeller_id)
    if existing_labeller:
        raise ConflictError(
            "That labeller ID is already in use by another user.",
            error_code="labeller_id_already_registered",
            field="labeller_id",
        )

    await _assert_emp_id_free(db, user_in.emp_id)
    await _assert_shift_usable(db, user_in.shift_id)
    await _assert_role_assignable_by(db, current_user, user_in.role_id)
    skill_ids = await _valid_skill_ids(db, user_in.skill_ids)

    generated_password: Optional[str] = None
    if user_in.generate_password:
        generated_password = generate_temp_password()
        password_hash = hash_password(generated_password)
        must_change_password = True
    else:
        password_hash = hash_password(user_in.password)
        must_change_password = False

    user = await create_user(
        db,
        user_in,
        password_hash=password_hash,
        must_change_password=must_change_password,
        created_by=current_user.user_id,
    )
    if skill_ids:
        for sid in skill_ids:
            db.add(UserSkill(user_id=user.user_id, skill_id=sid,
                             created_by=current_user.user_id, updated_by=current_user.user_id))
        await db.commit()
    return UserCreateResponse(**_to_response(user, skill_ids).dict(), generated_password=generated_password)


@router.patch("/{user_id}", response_model=UserResponse)
async def update_existing_user(
    user_id: int,
    user_update: UserUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
):
    user = await get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    is_self = current_user.user_id == user_id
    if not is_self:
        _assert_target_visible_to(current_user, user)

    # A self-edit only bypasses users.update for the safe fields in
    # SELF_EDITABLE_FIELDS. Touching anything else on your own record -
    # role_id, is_approved, is_active - still requires the permission,
    # same as editing someone else's.
    touched_fields = set(user_update.dict(exclude_unset=True))
    needs_permission_check = not is_self or bool(touched_fields - SELF_EDITABLE_FIELDS)
    if needs_permission_check:
        if not (current_user.role and current_user.role.name == "super_admin"):
            codes = await _user_permission_codes(db, current_user)
            if "users.update" not in codes:
                raise HTTPException(status_code=403, detail="missing_permission:users.update")

    if user_update.role_id is not None:
        await _assert_role_assignable_by(db, current_user, user_update.role_id)
    if user_update.shift_id is not None:
        await _assert_shift_usable(db, user_update.shift_id, current=user.shift_id)

    if user_update.labeller_id is not None and user_update.labeller_id != user.labeller_id:
        existing_labeller = await get_user_by_labeller_id(db, user_update.labeller_id)
        if existing_labeller and existing_labeller.user_id != user_id:
            raise ConflictError(
                "That labeller ID is already in use by another user.",
                error_code="labeller_id_already_registered",
                field="labeller_id",
            )

    if user_update.emp_id is not None and (user_update.emp_id or "").lower() != (user.emp_id or "").lower():
        await _assert_emp_id_free(db, user_update.emp_id, except_user=user_id)

    updated = await update_user(db, user_id, user_update, updated_by=current_user.user_id)
    return _to_response(updated, (await _skills_by_user(db, [user_id])).get(user_id))


@router.put("/{user_id}/skills", response_model=UserResponse)
async def set_user_skills(
    user_id: int,
    body: UserSkillsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.update")),
):
    """Replace a user's operator skills / badges (shown on the Users page,
    checked against a task's required skills when it is assigned)."""
    user = await get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    _assert_target_visible_to(current_user, user)

    wanted = await _valid_skill_ids(db, body.skill_ids)

    existing = {r.skill_id: r for r in (await db.execute(
        select(UserSkill).where(UserSkill.user_id == user_id))).scalars().all()}
    for sid, row in existing.items():
        keep = sid in wanted
        if row.is_active != keep:
            row.is_active = keep
            row.updated_by = current_user.user_id
    for sid in wanted:
        if sid not in existing:
            db.add(UserSkill(user_id=user_id, skill_id=sid,
                             created_by=current_user.user_id, updated_by=current_user.user_id))
    await db.commit()
    user = await get_user_by_id(db, user_id)
    return _to_response(user, (await _skills_by_user(db, [user_id])).get(user_id))


@router.post("/{user_id}/reset-password", response_model=PasswordResetResponse)
async def reset_user_password(
    user_id: int,
    payload: PasswordResetRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.reset_password")),
):
    user = await get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    _assert_target_visible_to(current_user, user)

    generated_password: Optional[str] = None
    if payload.generate_password:
        generated_password = generate_temp_password()
        password_hash = hash_password(generated_password)
        must_change_password = True
    else:
        password_hash = hash_password(payload.password)
        must_change_password = False

    await set_password(db, user_id, password_hash, must_change_password)
    # Force re-login everywhere with the old credentials.
    await delete_all_sessions_for_user(db, user_id)

    return PasswordResetResponse(generated_password=generated_password)


@router.delete("/{user_id}", status_code=204)
async def delete_user_endpoint(
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users.delete")),
):
    user = await get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    _assert_target_visible_to(current_user, user)
    await delete_user(db, user_id)
