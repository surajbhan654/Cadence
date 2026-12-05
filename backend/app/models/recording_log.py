from sqlalchemy import (
    Column,
    BigInteger,
    Integer,
    Boolean,
    Text,
    DateTime,
    ForeignKey,
    CheckConstraint,
    Enum as SAEnum,
    func,
)
from sqlalchemy.orm import relationship

from app.database import Base


RECORDING_STATUS_ENUM = SAEnum(
    "in_progress", "pending_review", "approved", "rejected", "rework_needed",
    name="recording_status_enum", create_type=False,
)


class RecordingLog(Base):
    __tablename__ = "recording_logs"
    __table_args__ = (
        CheckConstraint(
            "actual_time_minutes IS NULL OR actual_time_minutes >= 0",
            name="chk_recording_actual_time",
        ),
    )

    recording_log_id = Column(BigInteger, primary_key=True, autoincrement=True)

    assignment_id = Column(
        BigInteger,
        ForeignKey("recorder_assignments.recorder_assignment_id"),
        unique=True,
        nullable=False,
    )
    recorder_id = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)
    # The QA reviewer the recorder picked when sending this for review.
    assigned_qa_id = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)

    status = Column(
        RECORDING_STATUS_ENUM, nullable=False, server_default="pending_review", default="pending_review"
    )

    # Set when the recorder hits "Start" / when they submit for review -
    # actual_time_minutes is computed from the two rather than typed by hand.
    started_at = Column(DateTime(timezone=True), nullable=True)
    ended_at = Column(DateTime(timezone=True), nullable=True)
    actual_time_minutes = Column(Integer, nullable=True)

    comment = Column(Text, nullable=True)
    # link to the uploaded video, set when the recorder submits for review
    video_url = Column(Text, nullable=True)
    recorded_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    assignment = relationship("RecorderAssignment", foreign_keys=[assignment_id])
    recorder = relationship("User", foreign_keys=[recorder_id])
    assigned_qa = relationship("User", foreign_keys=[assigned_qa_id])
