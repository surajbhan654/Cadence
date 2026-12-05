"""
Single source of truth for application permissions.

Every API endpoint that needs RBAC declares its permission code in PERMISSIONS
below. On application startup, `sync_permissions()` reconciles this list with
the `permissions` table:

  * codes present here but missing in DB -> inserted (is_active=TRUE)
  * codes present here AND in DB -> ensured is_active=TRUE (reactivated if
    previously removed and brought back)
  * codes present in DB but missing here -> set is_active=FALSE (never deleted)

Use `require_permission("code")` as a FastAPI dependency to gate an endpoint.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from fastapi import Depends, HTTPException, status
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import AsyncSessionLocal, get_db
from app.models.permission import Permission, RolePermission
from app.models.role import Role
from app.models.user import User


# ---------------------------------------------------------------------------
# Registry: add every API permission here.
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class PermissionDef:
    code: str
    description: str


PERMISSIONS: tuple[PermissionDef, ...] = (
    # Pages (plain visibility switches for the sidebar/nav - not tied to a
    # specific data action, just "can this role see this page at all").
    PermissionDef("dashboard.view", "See the Dashboard overview page"),
    PermissionDef("my_assignments.view", "See the 'My assignments' page (your own assigned tasks)"),
    PermissionDef("my_recordings.view", "See the 'My recordings' page (your own submitted recordings)"),
    # Lets a non-recorder (e.g. an admin) switch the app to the recorder's
    # view to work tasks assigned to them. The recorder endpoints themselves
    # only check ownership, so this gates the UI switch.
    PermissionDef("recorder_mode.use", "Switch to the recorder view to work tasks assigned to you"),
    # Lets a non-QA (e.g. an admin) switch to the QA view and review the
    # recordings sent to them - see IMPLIED_PERMISSIONS for what that grants.
    PermissionDef("qa_mode.use", "Switch to the QA view to review recordings sent to you"),
    # How a submitted recording picks its QA reviewer (QA Assignment page).
    PermissionDef("qa_routing.manage", "Choose how recordings are sent to QA reviewers"),
    # Blind review - without it you only ever see your own name: QA doesn't
    # see who recorded, recorders don't see who reviewed (core/identity.py).
    PermissionDef("identities.view", "See who recorded and who reviewed each task (recorder & QA names)"),
    # "Report an issue" (bottom-left) - bugs and queries go to the admins.
    PermissionDef("reports.create", "Report a bug or ask a query (Report an issue button)"),
    PermissionDef("reports.manage", "See and handle everyone's bug / query reports"),

    # Roles
    PermissionDef("roles.list", "See the list of roles"),
    PermissionDef("roles.create", "Create a new role"),
    PermissionDef("roles.update", "Rename or edit a role"),
    PermissionDef("roles.delete", "Delete a role"),

    # Permissions admin
    PermissionDef("permissions.list", "See the full list of permissions"),
    PermissionDef("permissions.assign", "Turn permissions on/off for a role"),

    # Users
    PermissionDef("users.me", "View your own profile"),
    PermissionDef("users.list", "See the list of users"),
    PermissionDef("users.create", "Add a new user"),
    PermissionDef("users.update", "Edit a user's details"),
    PermissionDef("users.delete", "Deactivate a user"),
    PermissionDef("users.approve", "Approve a new user's account"),
    PermissionDef("users.reset_password", "Reset a user's password"),

    # Shifts
    PermissionDef("shifts.list", "See the list of shifts"),
    PermissionDef("shifts.create", "Add a new shift"),
    PermissionDef("shifts.update", "Edit a shift"),

    # Task categories
    PermissionDef("task_categories.list", "See the list of task categories"),
    PermissionDef("task_categories.create", "Add a new task category"),
    PermissionDef("task_categories.update", "Edit a task category"),

    # Task taxonomy (collection types, agents, domains, rooms, objects,
    # skills, diversity parameters and the rules between them). Reading it
    # needs no permission - every task form uses it.
    PermissionDef("taxonomy.manage", "Edit the task taxonomy and its rules"),

    # Tasks
    PermissionDef("tasks.list", "See tasks (your own by default - see 'See every task')"),
    PermissionDef("tasks.list_all", "See every task in the catalogue, not just your own"),
    PermissionDef("tasks.get", "Open a task's details"),
    PermissionDef("tasks.create", "Add a new task"),
    PermissionDef("tasks.bulk_create", "Create tasks in bulk: Generate with AI and sheet import"),
    PermissionDef("tasks.update", "Edit a task"),
    PermissionDef("tasks.delete_own", "Delete a task you created yourself"),
    PermissionDef("tasks.delete_others", "Delete a task someone else created"),
    PermissionDef("tasks.change_status", "Change a task's status"),
    PermissionDef("tasks.replicate", "Duplicate a task into copies"),

    # Task comments
    PermissionDef("task_comments.list", "See comments on a task"),
    PermissionDef("task_comments.create", "Add a comment to a task"),

    # Recorder assignments
    PermissionDef("assignments.list", "See every assignment across all recorders"),
    PermissionDef("assignments.get", "Open any assignment's details"),
    PermissionDef("assignments.create", "Assign a task to a recorder"),
    PermissionDef("assignments.self_assign", "Assign tasks you created to yourself"),
    PermissionDef("assignments.update", "Edit any assignment"),
    PermissionDef("assignments.skip", "Skip any assignment"),
    PermissionDef("assignments.reassign", "Reassign a task to a different recorder"),

    # Recording logs
    PermissionDef("recordings.list", "See recordings (only the ones sent to you by default - see 'See every recording')"),
    PermissionDef("recordings.list_all", "See every recording, not just the ones sent to you"),
    PermissionDef("recordings.get", "Open any recording's details"),
    PermissionDef("recordings.create_any", "Submit a recording on someone else's behalf"),
    PermissionDef("recordings.update", "Edit any recording"),
    PermissionDef("recordings.review", "Approve, reject, or request rework on a recording"),

    # Task replications
    PermissionDef("task_replications.list", "See a task's replicated copies"),
    PermissionDef("task_replications.create", "Create a replicated copy of a task"),

    # QA feedback
    PermissionDef("qa_feedback.list", "See QA feedback and review history"),
    PermissionDef("qa_feedback.create", "Give QA feedback on a recording"),
    PermissionDef("qa_feedback.update", "Edit QA feedback"),
)


# ---------------------------------------------------------------------------
# Default starting permission sets for every role, including super_admin
# (which also bypasses require_permission() entirely regardless of what's
# stored here - see below - so its entry is purely cosmetic for the Roles
# screen).
#
# These are only ever applied to a role that currently has ZERO active
# role_permissions rows - i.e. on first boot, or for a role an admin has
# never touched. Once an admin/super_admin customizes a role's permissions
# via PUT /roles/{id}/permissions, this never overwrites that choice.
# ---------------------------------------------------------------------------

DEFAULT_ROLE_PERMISSIONS: dict[str, tuple[str, ...]] = {
    # super_admin bypasses require_permission() entirely regardless of what's
    # in role_permissions (see below) - this entry exists purely so the
    # Roles screen shows every permission checked for it by default, instead
    # of looking like it has none. Every code in the registry, always -
    # nothing to hand-maintain here as PERMISSIONS grows.
    "super_admin": tuple(p.code for p in PERMISSIONS),
    # Admin's job is task management + people management - my_assignments.view
    # is deliberately NOT included by default (admins manage/assign work,
    # they don't pick up their own queue out of the box); an admin who also
    # wants to work tasks themselves can be granted it via the Roles screen.
    # my_recordings.view and qa_feedback.* stay QA/recorder-only, since
    # those are that role's own domain, not admin's. super_admin can grant
    # more (or less) via the Roles screen; this is just where a fresh admin
    # role starts out.
    "admin": (
        "dashboard.view",
        "users.me",
        "users.list", "users.create", "users.update",
        "users.approve", "users.reset_password",
        "roles.list", "permissions.list", "permissions.assign",
        "shifts.list", "shifts.create", "shifts.update",
        "task_categories.list", "task_categories.create", "task_categories.update",
        "taxonomy.manage",
        "tasks.list", "tasks.list_all", "tasks.get", "tasks.create", "tasks.update",
        "tasks.bulk_create",
        # tasks.delete_others is deliberately NOT a default for admin - only
        # super_admin can delete another user's task out of the box now.
        # An admin who should also have that reach can be granted
        # tasks.delete_others explicitly via the Roles screen.
        "tasks.delete_own", "tasks.change_status", "tasks.replicate",
        "task_comments.list", "task_comments.create",
        "assignments.list", "assignments.get", "assignments.create",
        "assignments.update", "assignments.reassign",
        "recordings.list", "recordings.list_all", "recordings.get", "recordings.review",
        # On by default; only super_admin can revoke it (admins can't edit
        # their own role - see api/roles.py::ADMIN_RESTRICTED_ROLES).
        "recorder_mode.use", "qa_mode.use",
        "qa_routing.manage",
        "identities.view",
        "reports.create", "reports.manage",
    ),
    # QA can also work as a recorder day-to-day (dashboard + their own
    # assignments/recordings), on top of reviewing whatever's sent to them -
    # deliberately NOT given recordings.list_all, so their own queue stays
    # scoped to just what's routed to them (see api/recording_logs.py).
    # tasks.get + task_categories.list are needed too - clicking a task key
    # anywhere (Dashboard, QA Feedback) opens the read-only task popup,
    # which fetches both.
    # tasks.delete_own is included even though qa never gets tasks.create -
    # it's an inert, low-risk baseline (see recorder below for the full
    # rationale) that only matters if an admin later grants tasks.create too.
    # QA's own menu is just Dashboard + QA Feedback. Recording work of their
    # own happens in the recorder view (recorder_mode.use), not in QA's menu.
    # Admins/super_admin can change any of this on the Roles screen.
    "qa": (
        "dashboard.view",
        "users.me", "tasks.get",
        "recordings.list", "recordings.get", "recordings.review",
        "qa_feedback.list", "qa_feedback.create", "qa_feedback.update",
        "tasks.delete_own",
        "recorder_mode.use",
        "reports.create",
    ),
    # A recorder's whole world is their own work - nothing task-catalogue
    # related (that's now admin's job, including the Task Category screen),
    # beyond tasks.get so the read-only task popup (opened from a task key
    # on the Dashboard / My assignments) still works instead of 403ing.
    # It doesn't need task_categories.list for that popup to show a
    # category name - TaskResponse.category_name is denormalized onto the
    # task itself (see crud/task.py::_annotate) precisely so this popup
    # never needs the separate categories-list permission.
    #
    # tasks.delete_own IS included by default, unlike tasks.create/update -
    # "can delete something you made yourself" is a low-risk baseline, not a
    # privilege escalation, so there's no reason to gate it behind an admin
    # opt-in the way create/update are. It only has any effect if tasks.create
    # is also granted (via the Roles screen), which recorder doesn't have by
    # default - see api/tasks.py::_assert_owns_or_privileged for the matching
    # ownership carve-out on the update side.
    "recorder": (
        "dashboard.view", "my_assignments.view", "my_recordings.view",
        "users.me", "tasks.get", "tasks.delete_own",
        "reports.create",
        # Recorders may make their own tasks (manual form only - no
        # tasks.bulk_create), edit them and assign them to themselves - all
        # from My assignments ("My created", GET /tasks/mine). No task
        # catalogue (tasks.list) for them.
        "tasks.create", "tasks.update", "task_categories.list",
        "assignments.self_assign",
    ),
}


async def sync_default_role_permissions(new_codes: Iterable[str] = ()) -> None:
    """Idempotent + non-destructive. Safe to call on every startup.

    `new_codes` - permissions sync_permissions() just created for the first
    time. A role that's already bootstrapped/customized is otherwise left
    alone, but it still gets a brand-new code if that code is in its
    defaults - otherwise a feature shipped later (e.g. taxonomy.manage)
    would be invisible to every existing admin until someone ticked it by
    hand. Only ever fires once per code (the run that creates it), so an
    admin who later revokes it stays revoked.
    """
    new_codes = set(new_codes)
    async with AsyncSessionLocal() as db:
        for role_name, codes in DEFAULT_ROLE_PERMISSIONS.items():
            role = (
                await db.execute(select(Role).where(Role.name == role_name))
            ).scalar_one_or_none()
            if not role:
                continue

            existing_count = (
                await db.execute(
                    select(func.count()).select_from(RolePermission).where(
                        RolePermission.role_id == role.role_id,
                        RolePermission.is_active.is_(True),
                    )
                )
            ).scalar_one()
            if existing_count > 0:
                # Already customized (or already bootstrapped) - only add
                # defaults for permissions that didn't exist until now.
                codes = tuple(c for c in codes if c in new_codes)
                if not codes:
                    continue

            perms = (
                await db.execute(
                    select(Permission).where(
                        Permission.code.in_(codes), Permission.is_active.is_(True)
                    )
                )
            ).scalars().all()
            for p in perms:
                db.add(RolePermission(role_id=role.role_id, permission_id=p.permission_id))
        await db.commit()


# One-time permission changes to roles that were bootstrapped before a
# default changed (sync_default_role_permissions never touches an existing
# role's set). Each runs once - remembered in app_settings - so whatever an
# admin sets afterwards on the Roles screen is never overwritten.
ROLE_PERMISSION_MIGRATIONS: list[tuple[str, str, tuple[str, ...], tuple[str, ...]]] = [
    # (marker, role, remove, add)
    ("migration.qa_menu_v2", "qa",
     ("my_assignments.view", "my_recordings.view", "task_categories.list"),
     ("recorder_mode.use",)),
    # Shifts became manageable (create / edit / active) - admins get it once.
    ("migration.admin_shifts_v1", "admin", (), ("shifts.create", "shifts.update")),
    # Recorders create their own tasks (manual only) and assign them to themselves.
    ("migration.recorder_own_tasks_v2", "recorder", (),
     ("tasks.list", "tasks.create", "tasks.update", "task_categories.list", "assignments.self_assign")),
    # ...but from My assignments, not the Tasks page: no catalogue for them.
    ("migration.recorder_no_task_list_v1", "recorder", ("tasks.list",), ()),
    # alter.sql used to switch this off on every boot - back on, once.
    ("migration.recorder_categories_v1", "recorder", (), ("task_categories.list",)),
    # AI generation / sheet import moved behind their own permission.
    ("migration.bulk_create_v1", "admin", (), ("tasks.bulk_create",)),
]


async def apply_role_permission_migrations() -> None:
    from sqlalchemy import text

    async with AsyncSessionLocal() as db:
        for marker, role_name, remove, add in ROLE_PERMISSION_MIGRATIONS:
            done = (await db.execute(text("SELECT 1 FROM app_settings WHERE key = :k"), {"k": marker})).first()
            if done:
                continue
            role = (await db.execute(select(Role).where(Role.name == role_name))).scalar_one_or_none()
            if role:
                if remove:
                    await db.execute(text(
                        "DELETE FROM role_permissions WHERE role_id = :r AND permission_id IN "
                        "(SELECT permission_id FROM permissions WHERE code = ANY(:codes))"
                    ), {"r": role.role_id, "codes": list(remove)})
                if add:
                    await db.execute(text(
                        "INSERT INTO role_permissions (role_id, permission_id) "
                        "SELECT :r, permission_id FROM permissions WHERE code = ANY(:codes) AND is_active "
                        # a row that was switched off earlier is switched back on
                        "ON CONFLICT (role_id, permission_id) DO UPDATE SET is_active = true"
                    ), {"r": role.role_id, "codes": list(add)})
            await db.execute(text(
                "INSERT INTO app_settings (key, value) VALUES (:k, CAST(:v AS jsonb)) ON CONFLICT (key) DO NOTHING"
            ), {"k": marker, "v": '{"done": true}'})
        await db.commit()


def _code_set() -> set[str]:
    return {p.code for p in PERMISSIONS}


# ---------------------------------------------------------------------------
# Sync
# ---------------------------------------------------------------------------

async def sync_permissions() -> set[str]:
    """Reconcile the PERMISSIONS list with the `permissions` table.

    Idempotent. Safe to call on every startup. Returns the codes that were
    brand new to the DB this run (see sync_default_role_permissions).
    """
    declared = {p.code: p for p in PERMISSIONS}
    added: set[str] = set()

    async with AsyncSessionLocal() as db:
        existing = (await db.execute(select(Permission))).scalars().all()
        existing_by_code = {p.code: p for p in existing}

        # Add new + reactivate any returning ones
        for code, pdef in declared.items():
            row = existing_by_code.get(code)
            if row is None:
                db.add(Permission(code=code, description=pdef.description, is_active=True))
                added.add(code)
            else:
                changed = False
                if not row.is_active:
                    row.is_active = True
                    changed = True
                if row.description != pdef.description:
                    row.description = pdef.description
                    changed = True
                if changed:
                    db.add(row)

        # Soft-delete (deactivate) ones removed from code
        for code, row in existing_by_code.items():
            if code not in declared and row.is_active:
                row.is_active = False
                db.add(row)

        await db.commit()
    return added


# ---------------------------------------------------------------------------
# Runtime check
# ---------------------------------------------------------------------------

# Holding one code lets the user do what another set allows - e.g. anyone
# who may use the QA view can review the recordings sent to them, without
# those QA screens showing up in their own (admin) menu.
IMPLIED_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "qa_mode.use": (
        "recordings.list", "recordings.get", "recordings.review",
        "qa_feedback.list", "qa_feedback.create", "qa_feedback.update",
    ),
}


async def _user_permission_codes(db: AsyncSession, user: User) -> set[str]:
    """What the user may do: their role's codes plus anything those imply
    (IMPLIED_PERMISSIONS). Used for every access check."""
    codes = await _granted_permission_codes(db, user)
    for code, implied in IMPLIED_PERMISSIONS.items():
        if code in codes:
            codes |= set(implied)
    return codes


async def _granted_permission_codes(db: AsyncSession, user: User) -> set[str]:
    """Exactly the codes ticked for the user's role (no implied ones) - what
    the UI builds its menus from. Remembered on the (per-request) user
    object, so several checks in one request cost one query."""
    cached = user.__dict__.get("_granted_codes")
    if cached is not None and cached[0] == user.role_id:
        return set(cached[1])
    stmt = (
        select(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.permission_id)
        .where(
            RolePermission.role_id == user.role_id,
            RolePermission.is_active.is_(True),
            Permission.is_active.is_(True),
        )
    )
    result = await db.execute(stmt)
    codes = {row[0] for row in result.all()}
    user.__dict__["_granted_codes"] = (user.role_id, frozenset(codes))
    return codes


def require_permission(code: str):
    """FastAPI dependency factory: enforces that the caller has `code`.

    super_admin bypasses the check.
    """
    # Imported here to avoid a circular import with core.deps
    from app.core.deps import get_current_active_user

    async def _checker(
        db: AsyncSession = Depends(get_db),
        current_user: User = Depends(get_current_active_user),
    ) -> User:
        # super_admin bypass
        if current_user.role and current_user.role.name == "super_admin":
            return current_user

        codes = await _user_permission_codes(db, current_user)
        if code not in codes:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"missing_permission:{code}",
            )
        return current_user

    return _checker


def require_any_permission(codes: Iterable[str]):
    """Pass if the user has any one of the given codes."""
    from app.core.deps import get_current_active_user

    needed = set(codes)

    async def _checker(
        db: AsyncSession = Depends(get_db),
        current_user: User = Depends(get_current_active_user),
    ) -> User:
        if current_user.role and current_user.role.name == "super_admin":
            return current_user
        held = await _user_permission_codes(db, current_user)
        if not (needed & held):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"missing_permission:{'|'.join(sorted(needed))}",
            )
        return current_user

    return _checker
