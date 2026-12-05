from sqlalchemy import Column, BigInteger, String, Text, DateTime, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base


class IssueReport(Base):
    """A bug or query anyone sends from the "Report an issue" button; admins
    see them on the Reports page and move them open -> in progress -> resolved."""
    __tablename__ = "issue_reports"

    report_id = Column(BigInteger, primary_key=True, autoincrement=True)
    kind = Column(String(10), nullable=False)          # bug | query
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    page = Column(String(300))                          # where it was sent from
    user_agent = Column(String(400))
    status = Column(String(15), nullable=False, server_default="open")   # open | in_progress | resolved
    admin_note = Column(Text)                           # reply / resolution note
    reported_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)
    handled_by = Column(BigInteger, ForeignKey("users.user_id"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    reporter = relationship("User", foreign_keys=[reported_by], lazy="joined")
    handler = relationship("User", foreign_keys=[handled_by], lazy="joined")
