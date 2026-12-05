from pydantic import BaseModel


class CountBy(BaseModel):
    """One bar of a breakdown: a taxonomy item (or a fixed key such as a
    generation source) and how many live main tasks carry it."""
    key: str
    item_id: int | None = None
    count: int


class QaDashboardSummary(BaseModel):
    """A QA reviewer's own numbers: the review queue routed to them and how
    their reviews have gone over the last 30 days."""
    awaiting_review: int
    oldest_waiting_minutes: int | None = None   # how long the oldest one has waited
    reviewed_today: int
    reviewed_7d: int
    approved_30d: int
    rework_30d: int
    rejected_30d: int
    approval_rate_30d: int | None = None        # %, of the decisions above
    avg_score_30d: int | None = None            # mean QA pass rate given, %
    avg_turnaround_minutes_30d: int | None = None  # submission -> review


class DashboardSummary(BaseModel):
    """Org-wide KPI counts for the admin/super_admin dashboard - computed
    with SQL COUNT queries (see api/dashboard.py) so this stays fast
    regardless of table size, rather than the frontend fetching full lists
    of tasks/assignments/recordings just to count them client-side.

    Every count ignores deleted tasks and deactivated work."""
    # Live main tasks - same number as the Tasks page's Total.
    total_tasks: int
    # Live replicated copies of those tasks.
    total_copies: int = 0
    open_assignments: int
    # The dashboard shows these as Completed (sent to QA) / Approved / Rejected.
    awaiting_qa: int
    completed: int      # approved by QA
    rejected: int = 0   # rejected by QA
    rework_needed: int  # legacy: rework is no longer a QA option
    # Catalogue breakdowns (live main tasks), largest first.
    by_domain: list[CountBy] = []
    by_agent: list[CountBy] = []
    by_source: list[CountBy] = []
