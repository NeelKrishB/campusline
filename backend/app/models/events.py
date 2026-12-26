import uuid
from datetime import datetime
from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.security import utcnow


def _uuid() -> str:
    return str(uuid.uuid4())


class Event(Base):
    __tablename__ = "events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    college_id: Mapped[str] = mapped_column(String(36), ForeignKey("colleges.id", ondelete="CASCADE"), nullable=False, index=True)
    club_id: Mapped[str] = mapped_column(String(36), ForeignKey("clubs.id", ondelete="CASCADE"), nullable=False, index=True)
    fest_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("fests.id", ondelete="SET NULL"), nullable=True, index=True)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)

    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="draft", index=True
    )  # draft | published | postponed | cancelled
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    poster_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    poster_theme: Mapped[str] = mapped_column(String(48), nullable=False, default="sunset_river")
    tags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)  # Tech, Cultural, Games, Others

    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    venue: Mapped[str] = mapped_column(String(200), nullable=False)
    reg_open_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    reg_close_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    participation_type: Mapped[str] = mapped_column(String(24), nullable=False, default="individual")  # individual | team
    team_min_size: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    team_max_size: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    seat_count_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="people")  # people | teams
    team_payment_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="leader_pays")  # leader_pays | per_member
    team_incomplete_deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    team_incomplete_policy: Mapped[str] = mapped_column(String(32), nullable=False, default="auto_cancel_refund")

    total_seats: Mapped[int] = mapped_column(Integer, nullable=False, default=50)
    blocked_seats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    fee_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    payment_override_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    payee_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    payee_details: Mapped[str | None] = mapped_column(String(255), nullable=True)

    custom_form_schema: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    key_dates: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)

    qr_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    od_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    external_reg_url: Mapped[str | None] = mapped_column(String(500), nullable=True)

    waitlist_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    waitlist_offer_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    resale_on_cancel_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    # Mandatory cancellation & refund policy terms
    student_can_cancel: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    student_cancel_deadline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    student_cancel_refundable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    host_cancel_refundable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    terms_accepted_by_host: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class EventBookmark(Base):
    __tablename__ = "event_bookmarks"

    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class EventHostNotificationPref(Base):
    __tablename__ = "event_host_notification_prefs"

    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    on_registration: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    on_payment: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    on_failed_payment: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    on_cancellation: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    on_waitlist_movement: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    on_seats_full: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    daily_summary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class Team(Base):
    __tablename__ = "teams"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    leader_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    desired_size: Mapped[int] = mapped_column(Integer, nullable=False)
    is_listed_for_teammates: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    note: Mapped[str | None] = mapped_column(String(280), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="forming")  # forming | complete | registered | cancelled
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class TeamMember(Base):
    __tablename__ = "team_members"

    team_id: Mapped[str] = mapped_column(String(36), ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="active")  # active | left
    payment_status: Mapped[str] = mapped_column(String(24), nullable=False, default="unpaid")  # unpaid | paid | covered_by_leader | refunded
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class TeammateListing(Base):
    __tablename__ = "teammate_listings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    team_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("teams.id", ondelete="SET NULL"), nullable=True)
    desired_size: Mapped[int] = mapped_column(Integer, nullable=False)
    note: Mapped[str | None] = mapped_column(String(280), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_teammate_listing_event_user"),)


class TeammateRequest(Base):
    __tablename__ = "teammate_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    from_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    target_team_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("teams.id", ondelete="CASCADE"), nullable=True)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="pending", index=True
    )  # pending | accepted | declined | joined | closed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class Registration(Base):
    __tablename__ = "registrations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    college_id: Mapped[str] = mapped_column(String(36), ForeignKey("colleges.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    team_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("teams.id", ondelete="SET NULL"), nullable=True, index=True)
    fest_pass_purchase_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fest_pass_purchases.id", ondelete="SET NULL"), nullable=True
    )

    source: Mapped[str] = mapped_column(String(24), nullable=False, default="app")  # app | fest_pass | host_manual
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="confirmed", index=True
    )  # payment_in_progress | confirmed | cancelled | expired | payment_failed | refunded
    seat_units: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    hold_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)

    form_answers: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    accepted_terms_snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    # For manual host registrations (outside app)
    manual_attendee_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    manual_attendee_reg_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    manual_attendee_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    host_notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    qr_code_payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    qr_signature: Mapped[str | None] = mapped_column(String(128), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    __table_args__ = (
        Index(
            "uq_active_user_event_reg",
            "event_id",
            "user_id",
            unique=True,
            postgresql_where=text("user_id IS NOT NULL AND status IN ('payment_in_progress', 'confirmed')"),
        ),
    )


class Payment(Base):
    __tablename__ = "payments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    college_id: Mapped[str] = mapped_column(String(36), ForeignKey("colleges.id", ondelete="CASCADE"), nullable=False, index=True)
    event_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("events.id", ondelete="SET NULL"), nullable=True, index=True)
    fest_pass_purchase_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("fest_pass_purchases.id", ondelete="SET NULL"), nullable=True
    )
    registration_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("registrations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    provider: Mapped[str] = mapped_column(String(32), nullable=False, default="razorpay_sim")  # razorpay | razorpay_sim
    provider_order_id: Mapped[str] = mapped_column(String(120), unique=True, nullable=False, index=True)
    provider_payment_id: Mapped[str | None] = mapped_column(String(120), unique=True, nullable=True, index=True)
    payment_method: Mapped[str | None] = mapped_column(String(32), nullable=True)  # upi | card | netbanking
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(
        String(48), nullable=False, default="created", index=True
    )  # created | captured | failed | refunded | auto_refunded_seat_unavailable
    refund_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    refund_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    payee_snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class PaymentWebhookEvent(Base):
    __tablename__ = "payment_webhook_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    provider_event_id: Mapped[str] = mapped_column(String(160), unique=True, nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class WaitlistEntry(Base):
    __tablename__ = "waitlist_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="waiting", index=True
    )  # waiting | offered | accepted | declined | expired | cancelled
    offer_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    offered_seat_units: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SheetVersion(Base):
    __tablename__ = "sheet_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    edited_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)  # edit | manual_add | block_seats | restore
    restored_from_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    diff_summary: Mapped[str] = mapped_column(Text, nullable=False)
    snapshot_rows: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (UniqueConstraint("event_id", "version_number", name="uq_sheet_event_version"),)


class AttendanceRecord(Base):
    __tablename__ = "attendance_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    event_id: Mapped[str] = mapped_column(String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False, index=True)
    fest_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("fests.id", ondelete="SET NULL"), nullable=True)
    registration_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("registrations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    session_key: Mapped[str] = mapped_column(String(80), nullable=False, default="main")
    decision: Mapped[str] = mapped_column(String(16), nullable=False)  # accepted | rejected
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    scanned_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    scan_method: Mapped[str] = mapped_column(String(16), nullable=False, default="qr")  # qr | manual
    scanned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        Index(
            "uq_accepted_attendance_session",
            "registration_id",
            "session_key",
            unique=True,
            postgresql_where=text("decision = 'accepted'"),
        ),
    )
