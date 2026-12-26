import uuid
from datetime import datetime
from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.security import utcnow


def _uuid() -> str:
    return str(uuid.uuid4())


class Fest(Base):
    __tablename__ = "fests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    college_id: Mapped[str] = mapped_column(String(36), ForeignKey("colleges.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(180), nullable=False)
    tagline: Mapped[str | None] = mapped_column(String(240), nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    od_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="per_sub_event")  # per_day | per_sub_event
    max_total_sub_events: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="published")  # draft | published | cancelled
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class FestRole(Base):
    __tablename__ = "fest_roles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    fest_id: Mapped[str] = mapped_column(String(36), ForeignKey("fests.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(32), nullable=False)  # faculty_coordinator | advisor | student_coordinator
    custom_title: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("fest_id", "user_id", name="uq_fest_role_user"),)


class FestHandover(Base):
    __tablename__ = "fest_handovers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    fest_id: Mapped[str] = mapped_column(String(36), ForeignKey("fests.id", ondelete="CASCADE"), nullable=False, index=True)
    from_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    to_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class FestClubPermission(Base):
    __tablename__ = "fest_club_permissions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    fest_id: Mapped[str] = mapped_column(String(36), ForeignKey("fests.id", ondelete="CASCADE"), nullable=False, index=True)
    club_id: Mapped[str] = mapped_column(String(36), ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True)
    max_sub_events: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    granted_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("fest_id", "club_id", name="uq_fest_club_perm"),)


class FestPass(Base):
    __tablename__ = "fest_passes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    fest_id: Mapped[str] = mapped_column(String(36), ForeignKey("fests.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)  # Gold, Silver, Bronze, All Access, etc.
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    pass_type: Mapped[str] = mapped_column(String(32), nullable=False)  # all_access | fixed_tier | choose_any_n
    max_choices: Mapped[int | None] = mapped_column(Integer, nullable=True)
    included_event_ids: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    fee_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_quantity: Mapped[int] = mapped_column(Integer, nullable=False, default=200)
    sold_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class FestPassPurchase(Base):
    __tablename__ = "fest_pass_purchases"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    fest_pass_id: Mapped[str] = mapped_column(String(36), ForeignKey("fest_passes.id", ondelete="CASCADE"), nullable=False, index=True)
    fest_id: Mapped[str] = mapped_column(String(36), ForeignKey("fests.id", ondelete="CASCADE"), nullable=False, index=True)
    college_id: Mapped[str] = mapped_column(String(36), ForeignKey("colleges.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="confirmed")  # payment_in_progress | confirmed | cancelled | refunded
    selected_event_ids: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    qr_code_payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    qr_signature: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
