"""
Duplicate / look-alike task detection (spelling based, pg_trgm).

Two tasks are compared on their TITLE within the same ROOM:
  - exact: the same title once case, punctuation and spacing are ignored
           ("Chop herbs with a knife" == "chop herbs, with a knife!")
  - near:  trigram similarity >= NEAR_THRESHOLD ("Chop herbs with a knife"
           ~ "Chop fresh herbs with knife")

Only live main tasks are matched (is_active, not a replicated copy - copies
share their main task's title on purpose). Everything runs inside our own
database with bound parameters; no task data goes anywhere else.

The Python trigram below mirrors pg_trgm's similarity(), so in-batch checks
(AI drafts against each other) score the same as database checks, and it is
also the fallback when the pg_trgm extension isn't installed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, asdict
from typing import Optional

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logger import logger

# similarity levels (title, same room):
#   >= 0.90 (or the same title)  blocked - can't be created by any path
#   0.75 - 0.89                  high    - allowed, red warning
#   0.50 - 0.74                  medium  - allowed, amber warning
BLOCK_THRESHOLD = 0.9
HIGH_THRESHOLD = 0.75
NEAR_THRESHOLD = 0.5
MAX_MATCHES = 3
_WORD = re.compile(r"[a-z0-9]+")


def normalize(title: str) -> str:
    return " ".join(_WORD.findall((title or "").lower()))


def _trigrams(value: str) -> set[str]:
    grams: set[str] = set()
    for word in _WORD.findall((value or "").lower()):
        padded = f"  {word} "
        grams.update(padded[i:i + 3] for i in range(len(padded) - 2))
    return grams


def similarity(a: str, b: str) -> float:
    ta, tb = _trigrams(a), _trigrams(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


@dataclass
class Match:
    task_id: int
    task_key: str
    title: str
    score: float
    exact: bool

    @property
    def blocked(self) -> bool:
        return self.exact or self.score >= BLOCK_THRESHOLD

    @property
    def level(self) -> str:
        return "blocked" if self.blocked else "high" if self.score >= HIGH_THRESHOLD else "medium"

    def as_dict(self) -> dict:
        return {**asdict(self), "blocked": self.blocked, "level": self.level}


def block_message(m: "Match") -> str:
    if m.exact:
        return f"{m.task_key} already has this title in this room - change the title."
    return (f"Too close to {m.task_key} \"{m.title}\" ({round(m.score * 100)}% alike, same room) "
            "- change the title.")


_has_trgm: Optional[bool] = None


async def _trgm_available(db: AsyncSession) -> bool:
    global _has_trgm
    if _has_trgm is None:
        _has_trgm = bool((await db.execute(
            text("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'")
        )).first())
        if not _has_trgm:
            logger.warning("pg_trgm is not installed - duplicate checks use the slower fallback")
    return _has_trgm


async def find_matches(
    db: AsyncSession, title: str, room_id: Optional[int], exclude_task_id: Optional[int] = None,
    created_by: Optional[int] = None,
) -> list[Match]:
    """Existing live main tasks in the same room whose title is the same or
    close to `title`, best first. `created_by`: only that person's tasks
    (someone who may only see their own tasks)."""
    norm = normalize(title)
    if not norm or not room_id:
        return []
    params = {"t": norm, "room": room_id, "ex": exclude_task_id or 0}
    base = ("FROM tasks WHERE is_active AND replicated_from IS NULL AND room_id = :room "
            "AND task_id <> :ex")
    if created_by:
        base += " AND created_by = :cb"
        params["cb"] = created_by
    if await _trgm_available(db):
        rows = (await db.execute(text(
            f"SELECT task_id, task_key, title, similarity(lower(title), :t) AS score {base} "
            "AND lower(title) % :t ORDER BY score DESC LIMIT 25"
        ), params)).all()
        scored = [(r.task_id, r.task_key, r.title, float(r.score)) for r in rows]
    else:
        rows = (await db.execute(text(f"SELECT task_id, task_key, title {base} LIMIT 5000"), params)).all()
        scored = [(r.task_id, r.task_key, r.title, similarity(r.title, norm)) for r in rows]

    out = []
    for task_id, key, t, score in scored:
        exact = normalize(t) == norm
        if exact or score >= NEAR_THRESHOLD:
            out.append(Match(task_id, key, t, 1.0 if exact else round(score, 2), exact))
    out.sort(key=lambda m: (not m.exact, -m.score))
    return out[:MAX_MATCHES]


def batch_twins(items: list[tuple[str, Optional[int]]]) -> list[Optional[dict]]:
    """For each (title, room_id): the earliest EARLIER item in the same room
    it duplicates / resembles, as {index (0-based), score, exact}, else None."""
    out: list[Optional[dict]] = []
    for i, (title, room) in enumerate(items):
        best = None
        for j in range(i):
            other, other_room = items[j]
            if room != other_room:
                continue
            exact = normalize(title) == normalize(other) and bool(normalize(title))
            score = 1.0 if exact else similarity(title, other)
            if (exact or score >= NEAR_THRESHOLD) and (best is None or score > best["score"]):
                best = {"index": j, "score": round(score, 2), "exact": exact,
                        "blocked": exact or score >= BLOCK_THRESHOLD}
        out.append(best)
    return out


async def find_matches_many(
    db: AsyncSession, items: list[tuple[str, Optional[int]]], created_by: Optional[int] = None,
) -> list[list[Match]]:
    """find_matches() for many (title, room_id) at once - ONE database round
    trip however many rows (a 500-row sheet, an AI batch), not one each."""
    out: list[list[Match]] = [[] for _ in items]
    wanted = [(i, normalize(t), r) for i, (t, r) in enumerate(items) if normalize(t) and r]
    if not wanted:
        return out
    params: dict = {"idx": [w[0] for w in wanted], "titles": [w[1] for w in wanted],
                    "rooms": [w[2] for w in wanted], "cb": created_by or 0}
    owner = "AND t.created_by = :cb" if created_by else ""
    if await _trgm_available(db):
        rows = (await db.execute(text(f"""
            SELECT q.i, m.task_id, m.task_key, m.title, m.score
            FROM unnest(CAST(:idx AS int[]), CAST(:titles AS text[]), CAST(:rooms AS bigint[])) AS q(i, t, room)
            CROSS JOIN LATERAL (
                SELECT t.task_id, t.task_key, t.title, similarity(lower(t.title), q.t) AS score
                FROM tasks t
                WHERE t.is_active AND t.replicated_from IS NULL AND t.room_id = q.room
                  AND lower(t.title) % q.t {owner}
                ORDER BY score DESC
                LIMIT 25
            ) m
        """), params)).all()
        scored = [(r.i, r.task_id, r.task_key, r.title, float(r.score)) for r in rows]
    else:
        rooms = sorted({w[2] for w in wanted})
        cand = (await db.execute(text(
            "SELECT task_id, task_key, title, room_id FROM tasks WHERE is_active AND replicated_from IS NULL "
            f"AND room_id = ANY(CAST(:rooms AS bigint[])) {owner.replace('t.', '')} LIMIT 20000"
        ), {"rooms": rooms, "cb": created_by or 0})).all()
        scored = [(i, c.task_id, c.task_key, c.title, similarity(c.title, norm))
                  for i, norm, room in wanted for c in cand if c.room_id == room]

    norms = {i: n for i, n, _r in wanted}
    for i, task_id, key, t, score in scored:
        exact = normalize(t) == norms[i]
        if exact or score >= NEAR_THRESHOLD:
            out[i].append(Match(task_id, key, t, 1.0 if exact else round(score, 2), exact))
    for lst in out:
        lst.sort(key=lambda m: (not m.exact, -m.score))
        del lst[MAX_MATCHES:]
    return out
