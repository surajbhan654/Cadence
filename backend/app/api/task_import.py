"""
task_import.py - "Import from sheet" (CSV or Excel).

  GET  /tasks/import/template.xlsx  an Excel template: a Tasks sheet with a
                                    dropdown per single-value column (built
                                    from the live taxonomy), a Lists sheet
                                    behind the dropdowns and a How-to sheet
  GET  /tasks/import/template.csv   the same columns as plain CSV
  POST /tasks/import/parse          upload a filled sheet: every row is read,
                                    names are matched to the taxonomy and the
                                    row is checked with the same rules as a
                                    manual task. Nothing is saved - the
                                    reviewed rows are created through
                                    POST /tasks/bulk-import (source "sheet").

People type names ("Kitchen", "Human Operator"), never ids. Matching ignores
case, spacing and punctuation. Multi-value cells (collection types, objects)
separate values with ";".
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.tasks import _RuleContext, _check_rows
from app.core.permissions import require_permission
from app.core.rate_limit import rate_limit
from app.crud import taxonomy as taxonomy_crud
from app.database import get_db
from app.models.task_category import TaskCategory
from app.services import task_duplicates
from app.services.taxonomy_index import TaxonomyIndex

MAX_BYTES = 2 * 1024 * 1024
MAX_ROWS = 500
SEPARATOR = re.compile(r"[;|\n]")
PRIORITIES = ("P0", "P1", "P2", "P3")


@dataclass(frozen=True)
class Column:
    key: str
    header: str
    required: bool = False
    kind: Optional[str] = None      # taxonomy kind the value must belong to
    multi: bool = False
    note: str = ""


def _columns(idx: TaxonomyIndex) -> list[Column]:
    cols = [
        Column("title", "Title", True, note="Short action phrase"),
        Column("description", "Description", True, note="Exactly what the performer should do"),
        Column("category", "Category", True, note="One task category"),
        Column("priority", "Priority", note="P0 - P3 (empty = P2)"),
        Column("estimated_time_minutes", "Estimated time (min)", True, note="Whole minutes"),
        Column("agent", "Agent", True, kind="agent_type"),
        Column("collection_types", "Collection types", True, kind="collection_type", multi=True,
               note="One or more, separated by ;"),
        Column("domain", "Domain", True, kind="domain"),
        Column("room", "Room", True, kind="room", note="Must belong to the domain"),
        Column("objects", "Interaction objects", kind="object", multi=True,
               note="Optional, separated by ; - must be found in the room"),
        Column("operational_focus", "Operational focus", True, kind="operational_focus",
               note="Must belong to the domain"),
    ]
    for k in idx.bundle.kinds:
        if k.is_parameter:
            cols.append(Column(k.kind, k.label, kind=k.kind, note="Optional - empty = any"))
    return cols


def _norm(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).strip()


def _category_label(name: str) -> str:
    return name.replace("_", " ").strip().title()


# ---------------------------------------------------------------------------
# Reading the upload
# ---------------------------------------------------------------------------

def _clean_cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(value)).strip()


def _read_rows(filename: str, data: bytes) -> tuple[str, list[list[str]]]:
    """(sheet name, rows of cell strings) - header row first."""
    name = (filename or "").lower()
    if name.endswith(".xlsx") or data[:2] == b"PK":
        if data[:2] != b"PK":
            raise HTTPException(422, "That file isn't a valid Excel (.xlsx) workbook.")
        try:
            import defusedxml  # noqa: F401  - openpyxl uses it to refuse hostile XML
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        except Exception:
            raise HTTPException(422, "That Excel file couldn't be read. Save it again as .xlsx and retry.")
        ws = wb["Tasks"] if "Tasks" in wb.sheetnames else wb.worksheets[0]
        rows = []
        for row in ws.iter_rows(values_only=True, max_row=MAX_ROWS + 50, max_col=60):
            rows.append([_clean_cell(c) for c in row])
        wb.close()
        return ws.title, rows
    if name.endswith(".csv") or name.endswith(".txt") or not name:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
        reader = csv.reader(io.StringIO(text))
        rows = []
        for i, row in enumerate(reader):
            if i > MAX_ROWS + 50:
                break
            rows.append([_clean_cell(c) for c in row[:60]])
        return re.sub(r"\.[^.]+$", "", filename or "sheet"), rows
    raise HTTPException(422, "Upload a .xlsx or .csv file.")


# ---------------------------------------------------------------------------
# Names -> ids
# ---------------------------------------------------------------------------

class _Lookup:
    def __init__(self, idx: TaxonomyIndex, categories: list[tuple[int, str]]):
        self.idx = idx
        self.by_kind: dict[str, dict[str, int]] = {}
        for kind in {c.kind for c in _columns(idx) if c.kind}:
            m: dict[str, int] = {}
            for item in idx.items(kind):
                m[_norm(item.name)] = item.item_id
                m.setdefault(_norm(item.code), item.item_id)
                # "Egocentric (Ego)" also answers to "Egocentric" and "Ego"
                inner = re.search(r"\(([^)]+)\)", item.name)
                if inner:
                    m.setdefault(_norm(inner.group(1)), item.item_id)
                    m.setdefault(_norm(re.sub(r"\([^)]*\)", "", item.name)), item.item_id)
            self.by_kind[kind] = m
        self.categories: dict[str, int] = {}
        for cid, name in categories:
            self.categories[_norm(name)] = cid
            self.categories.setdefault(_norm(_category_label(name)), cid)

    def one(self, kind: str, raw: str) -> Optional[int]:
        return self.by_kind.get(kind, {}).get(_norm(raw))


def _resolve(row: dict[str, str], cols: list[Column], look: _Lookup) -> tuple[dict, list[dict]]:
    t = look.idx.bundle.task_time
    """A TaskSpec-shaped dict from one sheet row + the problems found while
    matching names (the full task rules run afterwards)."""
    errors: list[dict] = []
    spec: dict[str, Any] = {"parameters": {}, "object_ids": []}
    field_of = {"agent": "agent_type_id", "domain": "domain_id", "room": "room_id",
                "operational_focus": "operational_focus_id"}

    for col in cols:
        raw = row.get(col.key, "")
        if not raw:
            if col.required:
                errors.append({"field": col.key, "message": f"{col.header} is required."})
            continue
        if col.key in ("title", "description"):
            spec[col.key] = raw
        elif col.key == "category":
            cid = look.categories.get(_norm(raw))
            if cid is None:
                errors.append({"field": "category", "message": f"Unknown category '{raw}'."})
            else:
                spec["category_id"] = cid
        elif col.key == "priority":
            p = raw.upper().replace(" ", "")
            if p not in PRIORITIES:
                errors.append({"field": "priority", "message": "Priority must be P0, P1, P2 or P3."})
            else:
                spec["priority"] = p
        elif col.key == "estimated_time_minutes":
            try:
                minutes = float(raw)
                if not minutes.is_integer():
                    raise ValueError
                spec["estimated_time_minutes"] = int(minutes)
                if not t.min <= minutes <= t.max:
                    errors.append({"field": col.key,
                                   "message": f"Estimated time must be between {t.min} and {t.max} minutes."})
            except ValueError:
                errors.append({"field": col.key, "message": "Estimated time must be a whole number of minutes."})
        elif col.multi:
            ids = []
            for part in [p.strip() for p in SEPARATOR.split(raw) if p.strip()]:
                item_id = look.one(col.kind, part)
                if item_id is None:
                    errors.append({"field": col.key, "message": f"Unknown {col.header.lower()} value '{part}'."})
                else:
                    ids.append(item_id)
            spec["collection_type_ids" if col.key == "collection_types" else "object_ids"] = ids
        else:
            item_id = look.one(col.kind, raw)
            if item_id is None:
                errors.append({"field": col.key, "message": f"Unknown {col.header.lower()} '{raw}'."})
            elif col.key in field_of:
                spec[field_of[col.key]] = item_id
            else:
                spec["parameters"][col.kind] = item_id
    return spec, errors


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

router = APIRouter()


async def _context(db: AsyncSession):
    idx = await taxonomy_crud.get_index(db)
    cats = (await db.execute(
        select(TaskCategory.task_category_id, TaskCategory.name).where(TaskCategory.is_active.is_(True))
        .order_by(TaskCategory.name)
    )).all()
    return idx, [(cid, name) for cid, name in cats]


@router.get("/tasks/import/template.csv")
async def import_template_csv(
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_permission("tasks.bulk_create")),
):
    idx, _cats = await _context(db)
    out = io.StringIO()
    csv.writer(out).writerow([c.header for c in _columns(idx)])
    return Response(
        content=("﻿" + out.getvalue()).encode("utf-8"),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="orbit-task-import-template.csv"'},
    )


@router.get("/tasks/import/template.xlsx")
async def import_template_xlsx(
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_permission("tasks.bulk_create")),
):
    from openpyxl import Workbook
    from openpyxl.comments import Comment
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation

    idx, cats = await _context(db)
    cols = _columns(idx)
    wb = Workbook()
    ws = wb.active
    ws.title = "Tasks"
    lists = wb.create_sheet("Lists")
    guide = wb.create_sheet("How to")

    head_fill = PatternFill("solid", fgColor="4F46E5")
    req_fill = PatternFill("solid", fgColor="3730A3")
    for i, col in enumerate(cols, start=1):
        cell = ws.cell(row=1, column=i, value=col.header + (" *" if col.required else ""))
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = req_fill if col.required else head_fill
        cell.alignment = Alignment(vertical="center")
        if col.note:
            cell.comment = Comment(col.note, "Cadence")
        ws.column_dimensions[get_column_letter(i)].width = max(16, min(40, len(col.header) + 6))
    ws.freeze_panes = "A2"
    ws.row_dimensions[1].height = 22

    # Lists sheet: one column per dropdown, referenced by data validation
    list_values: dict[str, list[str]] = {
        "category": [_category_label(n) for _c, n in cats],
        "priority": list(PRIORITIES),
    }
    for col in cols:
        if col.kind and not col.multi:
            list_values[col.key] = [i.name for i in idx.items(col.kind)]
    multi_values = {col.key: [i.name for i in idx.items(col.kind)] for col in cols if col.multi}

    li = 0
    for i, col in enumerate(cols, start=1):
        values = list_values.get(col.key) or multi_values.get(col.key)
        if not values:
            continue
        li += 1
        letter = get_column_letter(li)
        lists.cell(row=1, column=li, value=col.header).font = Font(bold=True)
        for r, v in enumerate(values, start=2):
            lists.cell(row=r, column=li, value=v)
        lists.column_dimensions[letter].width = 28
        if col.key in list_values:
            dv = DataValidation(
                type="list", formula1=f"=Lists!${letter}$2:${letter}${len(values) + 1}",
                allow_blank=not col.required, showErrorMessage=True,
                errorTitle="Pick from the list", error=f"Choose a {col.header.lower()} from the dropdown.",
            )
            ws.add_data_validation(dv)
            dv.add(f"{get_column_letter(i)}2:{get_column_letter(i)}{MAX_ROWS + 1}")

    minutes_col = next(i for i, c in enumerate(cols, start=1) if c.key == "estimated_time_minutes")
    t = idx.bundle.task_time
    dv = DataValidation(type="whole", operator="between", formula1=str(t.min), formula2=str(t.max),
                        showErrorMessage=True, errorTitle="Estimated time",
                        error=f"Whole minutes between {t.min} and {t.max}.")
    ws.add_data_validation(dv)
    letter = get_column_letter(minutes_col)
    dv.add(f"{letter}2:{letter}{MAX_ROWS + 1}")

    lines = [
        ("Import tasks into Cadence", True),
        ("", False),
        ("1. Fill one task per row on the Tasks sheet. Columns marked * are required.", False),
        ("2. Pick values from the dropdowns - they come from your Task Taxonomy.", False),
        ("3. Collection types and Interaction objects take several values: separate them with ;", False),
        ("   e.g.  Egocentric (Ego); Kinematic", False),
        ("4. The room and operational focus must belong to the chosen domain; objects must be found in the room.", False),
        ("5. Operator and condition columns are optional - leave them empty for 'any'.", False),
        (f"6. Estimated time: whole minutes between {t.min} and {t.max}. Priority: P0 - P3 (empty = P2).", False),
        (f"7. Up to {MAX_ROWS} rows per file. Save as .xlsx (or .csv) and upload it in Cadence.", False),
        ("", False),
        ("Every row is checked before anything is created - you'll see the problems row by row.", False),
    ]
    for r, (text, bold) in enumerate(lines, start=1):
        c = guide.cell(row=r, column=1, value=text)
        c.font = Font(bold=bold, size=14 if bold else 11)
    guide.column_dimensions["A"].width = 110
    wb.move_sheet("How to", offset=-2)
    wb.active = wb.sheetnames.index("Tasks")

    buf = io.BytesIO()
    wb.save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="orbit-task-import-template.xlsx"'},
    )


@router.post("/tasks/import/parse")
async def parse_import(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_permission("tasks.bulk_create")),
    _rl=Depends(rate_limit("tasks_import_parse", limit=30, window_sec=60)),
):
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "That file is larger than 2 MB. Split it into smaller sheets.")
    if not data:
        raise HTTPException(422, "That file is empty.")
    sheet_name, raw_rows = _read_rows(file.filename or "", data)

    idx, cats = await _context(db)
    cols = _columns(idx)
    if not raw_rows:
        raise HTTPException(422, "No rows found in that sheet.")

    # header row -> column keys (by key or header text, ignoring case / * / spacing)
    wanted = {_norm(c.header): c.key for c in cols} | {_norm(c.key): c.key for c in cols}
    header = [wanted.get(_norm(h.replace("*", ""))) for h in raw_rows[0]]
    found = {k for k in header if k}
    missing = [c.header for c in cols if c.required and c.key not in found]
    if missing:
        raise HTTPException(
            422, "These required columns are missing: " + ", ".join(missing)
            + ". Download the template to see the expected columns.")

    look = _Lookup(idx, cats)
    entries = []
    for line_no, raw in enumerate(raw_rows[1:], start=2):
        values = {header[i]: v for i, v in enumerate(raw) if i < len(header) and header[i]}
        if not any(values.values()):
            continue
        if len(entries) >= MAX_ROWS:
            raise HTTPException(422, f"Up to {MAX_ROWS} tasks per file. Split the sheet and import it in parts.")
        spec, errs = _resolve(values, cols, look)
        entries.append({"row_number": line_no, "values": values, "spec": spec, "errors": errs})
    if not entries:
        raise HTTPException(422, "The sheet has a header row but no tasks.")

    # full task rules on rows whose names all matched
    ctx = await _RuleContext.load(db)
    to_check = [e for e in entries if not e["errors"]]
    if to_check:
        payload_rows = [{"priority": "P2", **e["spec"], "source_row_id": str(e["row_number"])} for e in to_check]
        for (i, _parsed, resolved, errs) in _check_rows(ctx, payload_rows):
            entry = to_check[i]
            if resolved is None:
                entry["errors"] = errs
            else:
                entry["spec"] = payload_rows[i]

    # look-alikes: existing tasks in the same room, and earlier rows of this sheet
    twins = task_duplicates.batch_twins(
        [(e["spec"].get("title", ""), e["spec"].get("room_id")) for e in entries])
    ok = [e for e in entries if not e["errors"]]
    matches = await task_duplicates.find_matches_many(
        db, [(e["spec"]["title"], e["spec"]["room_id"]) for e in ok])   # one query for the whole sheet
    found = {id(e): m for e, m in zip(ok, matches)}
    for e, twin in zip(entries, twins):
        e["similar"] = [m.as_dict() for m in found.get(id(e), [])]
        e["same_as_row"] = entries[twin["index"]]["row_number"] if twin else None
        # 90%+ alike (or the same title) is refused at create, so it's a problem here too
        blocked = next((m for m in found.get(id(e), []) if m.blocked), None)
        if blocked:
            e["errors"].append({"field": "title", "message": task_duplicates.block_message(blocked)})
        if twin and twin["blocked"]:
            what = "Same title as" if twin["exact"] else f"Too close ({round(twin['score'] * 100)}% alike) to"
            e["errors"].append({"field": "title", "message": f"{what} row {e['same_as_row']} - change one of them."})
        e["valid"] = not e["errors"]

    valid = sum(1 for e in entries if e["valid"])
    return {
        "sheet_name": sheet_name[:255],
        "columns": [{"key": c.key, "header": c.header, "required": c.required} for c in cols],
        "rows": entries,
        "valid_count": valid,
        "invalid_count": len(entries) - valid,
    }
