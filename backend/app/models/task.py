from sqlalchemy import (
    Column,
    BigInteger,
    String,
    Text,
    Integer,
    Boolean,
    DateTime,
    ForeignKey,
    PrimaryKeyConstraint,
    CheckConstraint,
    Enum as SAEnum,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import relationship

from app.database import Base


TASK_STATUS_ENUM = SAEnum(
    "draft", "approved", "rejected", "archived",
    name="task_status_enum", create_type=False,
)
TASK_TYPE_ENUM = SAEnum(
    "general", "niche",
    name="task_type_enum", create_type=False,
)
TASK_PRIORITY = SAEnum(
    "P0", "P1", "P2", "P3",
    name="task_priority", create_type=False,
)
TASK_ENVIRONMENT = SAEnum(
    "office/outdoor", "outdoor", "office",
    name="task_environment", create_type=False,
)


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint(
            "estimated_time_minutes BETWEEN 1 AND 480",
            name="chk_tasks_estimated_time",
        ),
    )

    task_id = Column(BigInteger, primary_key=True, autoincrement=True)

    task_key = Column(String(50), unique=True, nullable=False)

    category_id = Column(BigInteger, ForeignKey("task_categories.task_category_id"), nullable=False)
    # Legacy (pre-v2) - superseded by domain/room, no longer in the API.
    environment = Column(TASK_ENVIRONMENT, nullable=True)
    priority = Column(TASK_PRIORITY, nullable=False, server_default="P2", default="P2")

    # Legacy (pre-v2) - no longer in the API.
    task_type = Column(TASK_TYPE_ENUM, nullable=False, server_default="general", default="general")

    # v2 taxonomy spec (PRD-EAI-2026-V2). Multi-valued parts - collection
    # types, objects, parameter values, required skills - are TaskAttribute
    # rows. Nullable only for rows that predate v2; the API requires them.
    agent_type_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=True)
    domain_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=True)
    room_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=True)
    operational_focus_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=True)
    generation_source = Column(String(10), nullable=False, server_default="manual", default="manual")
    generation_batch_id = Column(UUID(as_uuid=True), nullable=True)
    specs = Column(JSONB, nullable=False, server_default="{}", default=dict)
    # Internal: marks rows the pre-v2 backfill in alter.sql is converting;
    # cleared right after. Never exposed by the API.
    is_legacy = Column(Boolean, nullable=False, server_default="false", default=False)

    title = Column(String(500), nullable=False)
    description = Column(Text, nullable=False)
    task_script = Column(Text, nullable=True)

    estimated_time_minutes = Column(Integer, nullable=False)

    source_sheet_name = Column(String(255), nullable=True)
    source_row_id = Column(String(100), nullable=True)

    replicated_from = Column(BigInteger, ForeignKey("tasks.task_id"), nullable=True)

    status = Column(TASK_STATUS_ENUM, nullable=False, server_default="draft", default="draft")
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

    category = relationship("TaskCategory", foreign_keys=[category_id])
    parent = relationship(
        "Task", remote_side=[task_id], foreign_keys=[replicated_from], backref="children"
    )
    attributes = relationship(
        "TaskAttribute", cascade="all, delete-orphan", lazy="selectin", order_by="TaskAttribute.item_id"
    )
    creator = relationship("User", foreign_keys=[created_by])
    updater = relationship("User", foreign_keys=[updated_by])


class TaskAttribute(Base):
    """One (kind, taxonomy item) value of a task - see sql/schema.sql."""
    __tablename__ = "task_attributes"
    __table_args__ = (PrimaryKeyConstraint("task_id", "kind", "item_id", name="pk_task_attributes"),)

    task_id = Column(BigInteger, ForeignKey("tasks.task_id", ondelete="CASCADE"), nullable=False)
    kind = Column(String(40), nullable=False)
    item_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
