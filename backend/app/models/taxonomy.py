from sqlalchemy import (
    Column,
    BigInteger,
    String,
    Text,
    Integer,
    Boolean,
    DateTime,
    ForeignKey,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB

from app.database import Base


class TaxonomyItem(Base):
    __tablename__ = "taxonomy_items"
    __table_args__ = (UniqueConstraint("kind", "code", name="uq_taxonomy_items_kind_code"),)

    item_id = Column(BigInteger, primary_key=True, autoincrement=True)

    kind = Column(String(40), nullable=False)
    code = Column(String(80), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=False, server_default="", default="")
    sort_order = Column(Integer, nullable=False, server_default="0", default=0)
    meta = Column(JSONB, nullable=False, server_default="{}", default=dict)

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class TaxonomyLink(Base):
    __tablename__ = "taxonomy_links"
    __table_args__ = (
        UniqueConstraint("relation", "parent_id", "child_id", name="uq_taxonomy_links"),
    )

    link_id = Column(BigInteger, primary_key=True, autoincrement=True)

    relation = Column(String(40), nullable=False)
    parent_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
    child_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
    meta = Column(JSONB, nullable=False, server_default="{}", default=dict)

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class TaxonomyApplicability(Base):
    __tablename__ = "taxonomy_applicability"
    __table_args__ = (UniqueConstraint("kind", "target_id", name="uq_taxonomy_applicability"),)

    applicability_id = Column(BigInteger, primary_key=True, autoincrement=True)

    kind = Column(String(40), nullable=False)
    target_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class SkillRequirement(Base):
    __tablename__ = "skill_requirements"
    __table_args__ = (
        UniqueConstraint(
            "collection_type_id", "agent_type_id", "skill_id", name="uq_skill_requirements"
        ),
    )

    skill_requirement_id = Column(BigInteger, primary_key=True, autoincrement=True)

    collection_type_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
    agent_type_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
    skill_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class UserSkill(Base):
    __tablename__ = "user_skills"
    __table_args__ = (UniqueConstraint("user_id", "skill_id", name="uq_user_skills"),)

    user_skill_id = Column(BigInteger, primary_key=True, autoincrement=True)

    user_id = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)
    skill_id = Column(BigInteger, ForeignKey("taxonomy_items.item_id"), nullable=False)
    notes = Column(Text, nullable=True)

    is_active = Column(Boolean, nullable=False, server_default="true", default=True)

    created_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)
    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=False)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String(80), primary_key=True)
    value = Column(JSONB, nullable=False)

    updated_by = Column(BigInteger, ForeignKey("users.user_id"), nullable=True)
    updated_at = Column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
