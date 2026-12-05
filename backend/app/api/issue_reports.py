"""Bug / query reports: anyone signed in can send one (reports.create);
admins see and handle them all (reports.manage); everyone can see their own."""

from datetime import datetime
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.core.permissions import require_permission
from app.database import get_db
from app.models.issue_report import IssueReport
from app.models.user import User

router = APIRouter()

Kind = Literal["bug", "query"]
Status = Literal["open", "in_progress", "resolved"]


class ReportCreate(BaseModel):
    kind: Kind
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=5, max_length=4000)
    page: Optional[str] = Field(None, max_length=300)


class ReportUpdate(BaseModel):
    status: Optional[Status] = None
    admin_note: Optional[str] = Field(None, max_length=4000)


class ReportResponse(BaseModel):
    report_id: int
    kind: Kind
    title: str
    description: str
    page: Optional[str] = None
    status: Status
    admin_note: Optional[str] = None
    reported_by: int
    reporter_name: Optional[str] = None
    reporter_email: Optional[str] = None
    reporter_role: Optional[str] = None
    handled_by_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime


def _out(r: IssueReport) -> ReportResponse:
    return ReportResponse(
        report_id=r.report_id, kind=r.kind, title=r.title, description=r.description,
        page=r.page, status=r.status, admin_note=r.admin_note, reported_by=r.reported_by,
        reporter_name=r.reporter.name if r.reporter else None,
        reporter_email=r.reporter.email if r.reporter else None,
        reporter_role=r.reporter.role.name if r.reporter and r.reporter.role else None,
        handled_by_name=r.handler.name if r.handler else None,
        created_at=r.created_at, updated_at=r.updated_at,
    )


@router.post("", response_model=ReportResponse, status_code=201)
async def create_report(
    body: ReportCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    me: User = Depends(require_permission("reports.create")),
):
    r = IssueReport(kind=body.kind, title=body.title.strip(), description=body.description.strip(),
                    page=body.page, reported_by=me.user_id,
                    user_agent=(request.headers.get("user-agent") or "")[:400] or None)
    db.add(r)
    await db.flush()
    rid = r.report_id
    await db.commit()
    return _out(await _get(db, rid))


@router.get("/mine", response_model=List[ReportResponse])
async def my_reports(
    db: AsyncSession = Depends(get_db),
    me: User = Depends(require_permission("reports.create")),
):
    rows = (await db.execute(
        _select().where(IssueReport.reported_by == me.user_id)
        .order_by(IssueReport.created_at.desc()).limit(50)
    )).unique().scalars().all()
    return [_out(r) for r in rows]


@router.get("", response_model=List[ReportResponse])
async def list_reports(
    response: Response,
    status: Optional[Status] = None,
    kind: Optional[Kind] = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_permission("reports.manage")),
):
    conds = []
    if status:
        conds.append(IssueReport.status == status)
    if kind:
        conds.append(IssueReport.kind == kind)
    total = (await db.execute(select(func.count()).select_from(IssueReport).where(*conds))).scalar_one()
    open_count = (await db.execute(
        select(func.count()).select_from(IssueReport).where(IssueReport.status != "resolved"))).scalar_one()
    rows = (await db.execute(
        _select().where(*conds)
        .order_by((IssueReport.status == "resolved").asc(), IssueReport.created_at.desc())
        .offset(skip).limit(limit)
    )).unique().scalars().all()
    response.headers["X-Total-Count"] = str(total)
    response.headers["X-Open-Count"] = str(open_count)
    return [_out(r) for r in rows]


@router.patch("/{report_id}", response_model=ReportResponse)
async def update_report(
    report_id: int,
    body: ReportUpdate,
    db: AsyncSession = Depends(get_db),
    me: User = Depends(require_permission("reports.manage")),
):
    r = await _get(db, report_id)
    if r is None:
        raise HTTPException(status_code=404, detail="report_not_found")
    values = body.model_dump(exclude_unset=True)
    for k, v in values.items():
        setattr(r, k, v.strip() if isinstance(v, str) else v)
    if values:
        r.handled_by = me.user_id
    await db.commit()
    return _out(await _get(db, report_id))


async def _get(db: AsyncSession, report_id: int) -> Optional[IssueReport]:
    return (await db.execute(
        _select().where(IssueReport.report_id == report_id).execution_options(populate_existing=True)
    )).unique().scalar_one_or_none()


def _select():
    # reporter (+ role) and handler in the same query
    return select(IssueReport).options(
        joinedload(IssueReport.reporter).joinedload(User.role), joinedload(IssueReport.handler))
