from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import func, select, update

from app.database import get_db
from app.core.exceptions import ConflictError
from app.schemas.shift import ShiftCreate, ShiftUpdate, ShiftResponse
from app.models.shift import Shift
from app.models.user import User
from app.core.permissions import require_permission

router = APIRouter()


@router.get("", response_model=list[ShiftResponse])
async def list_shifts(
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("shifts.list")),
):
    result = await db.execute(select(Shift).order_by(Shift.is_active.desc(), Shift.start_time))
    return result.scalars().all()


async def _assert_name_free(db: AsyncSession, name: str, except_id: int | None = None):
    q = select(Shift.shift_id).where(func.lower(Shift.name) == name.lower())
    if except_id:
        q = q.where(Shift.shift_id != except_id)
    if (await db.execute(q)).first():
        raise ConflictError(f'A "{name}" shift already exists.', error_code="shift_name_exists", field="name")


@router.post("", response_model=ShiftResponse, status_code=201)
async def create_shift(
    shift_in: ShiftCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("shifts.create")),
):
    await _assert_name_free(db, shift_in.name)

    shift = Shift(
        **shift_in.dict(),
        created_by=current_user.user_id,
        updated_by=current_user.user_id,
    )
    db.add(shift)
    await db.commit()
    await db.refresh(shift)
    return shift


@router.patch("/{shift_id}", response_model=ShiftResponse)
async def update_shift(
    shift_id: int,
    shift_update: ShiftUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("shifts.update")),
):
    shift = (await db.execute(select(Shift).where(Shift.shift_id == shift_id))).scalar_one_or_none()
    if not shift:
        raise HTTPException(status_code=404, detail="Shift not found")
    values = shift_update.dict(exclude_unset=True)
    if values.get("name"):
        await _assert_name_free(db, values["name"], except_id=shift_id)
    start, end = values.get("start_time", shift.start_time), values.get("end_time", shift.end_time)
    if start == end:
        from app.core.exceptions import BadRequestError
        raise BadRequestError("End time must differ from start time.", error_code="shift_times_equal", field="end_time")
    if values:
        values["updated_by"] = current_user.user_id
        await db.execute(update(Shift).where(Shift.shift_id == shift_id).values(**values))
        await db.commit()
    db.expire_all()
    return (await db.execute(select(Shift).where(Shift.shift_id == shift_id))).scalar_one()
