from sqlalchemy import Column, BigInteger, String, Text, DateTime, func
from sqlalchemy.dialects.postgresql import JSONB

from app.database import Base


class AuditLog(Base):
    """Append-only change history (a DB trigger refuses UPDATE / DELETE)."""

    __tablename__ = "audit_log"

    audit_id = Column(BigInteger, primary_key=True, autoincrement=True)

    area = Column(String(40), nullable=False)            # e.g. "taxonomy"
    action = Column(String(40), nullable=False)          # added | edited | removed | restored | deleted | updated
    target_type = Column(String(60), nullable=False)     # item kind, relation, "category", ...
    target_label = Column(String(255), nullable=False)
    summary = Column(Text, nullable=False)
    before = Column(JSONB, nullable=True)
    after = Column(JSONB, nullable=True)

    # No FK: the history must outlive the user row; the name is kept as it was.
    changed_by = Column(BigInteger, nullable=True)
    changed_by_name = Column(String(255), nullable=True)
    changed_at = Column(DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp())
