from sqlalchemy import Column, BigInteger, Integer, String, Text, DateTime, ForeignKey, func

from app.database import Base


class RecordingAttempt(Base):
    """A finished attempt at a recording that QA sent back for rework - kept
    so the history stays visible after the recorder resubmits. The live
    attempt is always the recording_logs row itself (one per assignment)."""
    __tablename__ = "recording_attempts"

    attempt_id = Column(BigInteger, primary_key=True, autoincrement=True)
    recording_log_id = Column(BigInteger, ForeignKey("recording_logs.recording_log_id", ondelete="CASCADE"), nullable=False)
    attempt_no = Column(Integer, nullable=False)
    started_at = Column(DateTime(timezone=True))
    ended_at = Column(DateTime(timezone=True))
    actual_time_minutes = Column(Integer)
    comment = Column(Text)
    assigned_qa_id = Column(BigInteger)
    outcome = Column(String(20), nullable=False)
    qa_feedback_id = Column(BigInteger, ForeignKey("qa_feedback.qa_feedback_id", ondelete="SET NULL"))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
