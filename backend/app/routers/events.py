import json
import uuid
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import notify_user, require_student, require_verified_college_user
from app.core.security import (
    compute_razorpay_signature,
    compute_webhook_signature,
    utcnow,
    verify_razorpay_signature,
    verify_webhook_signature,
)
from app.models.accounts import User
from app.models.clubs import Club, ClubMembership
from app.models.events import (
    Event,
    EventBookmark,
    EventHostNotificationPref,
    Payment,
    Registration,
    Team,
    TeamMember,
    WaitlistEntry,
)
from app.models.fests import Fest, FestClubPermission
from app.routers.clubs import get_active_membership, get_club_same_college_or_404, require_club_coordinator
from app.services.seat_engine import (
    compute_seat_stats,
    create_razorpay_order,
    effective_fee_paise,
    fail_payment_and_release_seat,
    finalize_verified_payment,
    issue_ticket_qr,
    notify_event_hosts,
    offer_seat_to_next_waitlisted,
    process_refund_for_payment,
    sweep_expired_holds_and_offers_for_event,
)

router = APIRouter(prefix="/api", tags=["events-and-payments"])


class EventCreate(BaseModel):
    club_id: str
    fest_id: str | None = None
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=5000)
    poster_url: str | None = None
    poster_theme: str = Field(default="sunset_river", max_length=48)
    tags: list[str] = Field(default_factory=lambda: ["Tech"])
    start_at: datetime
    end_at: datetime
    venue: str = Field(min_length=2, max_length=200)
    reg_open_at: datetime
    reg_close_at: datetime
    participation_type: Literal["individual", "team"] = "individual"
    team_min_size: int = Field(default=1, ge=1, le=20)
    team_max_size: int = Field(default=1, ge=1, le=20)
    seat_count_mode: Literal["people", "teams"] = "people"
    team_payment_mode: Literal["leader_pays", "per_member"] = "leader_pays"
    team_incomplete_deadline_at: datetime | None = None
    team_incomplete_policy: Literal["auto_cancel_refund", "convert_individual", "allow_partial"] = "auto_cancel_refund"
    total_seats: int = Field(default=60, ge=1, le=50000)
    fee_paise: int = Field(default=0, ge=0, le=50000000)
    payment_override_enabled: bool | None = None
    payee_name: str | None = None
    payee_details: str | None = None
    custom_form_schema: list[dict] = Field(default_factory=list)
    key_dates: list[dict] = Field(default_factory=list)
    qr_enabled: bool = True
    od_enabled: bool = False
    external_reg_url: str | None = None
    waitlist_enabled: bool = True
    waitlist_offer_minutes: int = Field(default=30, ge=1, le=1440)
    resale_on_cancel_allowed: bool = True
    student_can_cancel: bool = True
    student_cancel_deadline_at: datetime | None = None
    student_cancel_refundable: bool = True
    host_cancel_refundable: bool = True
    terms_accepted_by_host: bool = False
    publish_now: bool = False


class EventUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    poster_url: str | None = None
    poster_theme: str | None = None
    tags: list[str] | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    venue: str | None = None
    reg_open_at: datetime | None = None
    reg_close_at: datetime | None = None
    total_seats: int | None = Field(default=None, ge=1)
    fee_paise: int | None = Field(default=None, ge=0)
    payment_override_enabled: bool | None = None
    payee_name: str | None = None
    payee_details: str | None = None
    custom_form_schema: list[dict] | None = None
    key_dates: list[dict] | None = None
    qr_enabled: bool | None = None
    od_enabled: bool | None = None
    external_reg_url: str | None = None
    waitlist_enabled: bool | None = None
    waitlist_offer_minutes: int | None = Field(default=None, ge=1, le=1440)
    resale_on_cancel_allowed: bool | None = None
    student_can_cancel: bool | None = None
    student_cancel_deadline_at: datetime | None = None
    student_cancel_refundable: bool | None = None
    host_cancel_refundable: bool | None = None
    terms_accepted_by_host: bool | None = None


class PostponeEventRequest(BaseModel):
    new_start_at: datetime
    new_end_at: datetime
    reason: str = Field(min_length=3, max_length=400)


class CancelEventRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=400)


class RegisterEventRequest(BaseModel):
    accepted_terms: bool = False
    form_answers: dict = Field(default_factory=dict)
    team_id: str | None = None
    team_name: str | None = None
    waitlist_offer_id: str | None = None


class VerifyPaymentRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
    payment_method: str = "upi"


class SimulatePaymentRequest(BaseModel):
    outcome: Literal["success", "fail", "abandon"] = "success"
    payment_method: Literal["upi", "card", "netbanking"] = "upi"


class WaitlistRespondRequest(BaseModel):
    decision: Literal["accept", "decline"]
    accepted_terms: bool = True
    form_answers: dict = Field(default_factory=dict)


class HostNotifPrefsRequest(BaseModel):
    on_registration: bool = True
    on_payment: bool = True
    on_failed_payment: bool = True
    on_cancellation: bool = True
    on_waitlist_movement: bool = True
    on_seats_full: bool = True
    daily_summary: bool = True


def _serialize_event(
    db: Session,
    event: Event,
    club: Club,
    user: User,
    *,
    bookmarked_ids: set[str] | None = None,
    my_reg: Registration | None = None,
    my_waitlist: WaitlistEntry | None = None,
) -> dict:
    stats = compute_seat_stats(db, event)
    fee = effective_fee_paise(event, club)
    is_bookmarked = (
        event.id in bookmarked_ids
        if bookmarked_ids is not None
        else db.get(EventBookmark, (user.id, event.id)) is not None
    )
    if my_reg is None:
        my_reg = db.scalar(
            select(Registration)
            .where(
                Registration.event_id == event.id,
                Registration.user_id == user.id,
                Registration.status.in_(("confirmed", "payment_in_progress")),
            )
            .order_by(Registration.created_at.desc())
        )
    if my_waitlist is None:
        my_waitlist = db.scalar(
            select(WaitlistEntry)
            .where(
                WaitlistEntry.event_id == event.id,
                WaitlistEntry.user_id == user.id,
                WaitlistEntry.status.in_(("waiting", "offered")),
            )
            .order_by(WaitlistEntry.created_at.desc())
        )

    # Determine visual badge for Ferris Wheel glass pod
    usable = max(1, stats["usable_seats"])
    fill_ratio = (usable - stats["available_seats"]) / usable
    if my_reg and my_reg.status == "confirmed":
        pod_badge = "Registered"
    elif my_reg and my_reg.status == "payment_in_progress":
        pod_badge = "Payment in progress"
    elif stats["available_seats"] == 0 and event.waitlist_enabled:
        pod_badge = "Waitlist"
    elif fill_ratio >= 0.75 and stats["available_seats"] > 0:
        pod_badge = "Filling fast"
    elif is_bookmarked:
        pod_badge = "Bookmarked"
    else:
        pod_badge = None

    my_club_m = get_active_membership(db, club.id, user.id)
    can_manage = bool(my_club_m and my_club_m.role in ("faculty_coordinator", "student_coordinator"))

    return {
        "id": event.id,
        "college_id": event.college_id,
        "club_id": event.club_id,
        "club_name": club.name,
        "club_accent_color": club.accent_color,
        "club_payments_disabled": club.payments_disabled,
        "fest_id": event.fest_id,
        "status": event.status,
        "title": event.title,
        "description": event.description,
        "poster_url": event.poster_url,
        "poster_theme": event.poster_theme,
        "tags": event.tags,
        "start_at": event.start_at.isoformat(),
        "end_at": event.end_at.isoformat(),
        "venue": event.venue,
        "reg_open_at": event.reg_open_at.isoformat(),
        "reg_close_at": event.reg_close_at.isoformat(),
        "participation_type": event.participation_type,
        "team_min_size": event.team_min_size,
        "team_max_size": event.team_max_size,
        "seat_count_mode": event.seat_count_mode,
        "team_payment_mode": event.team_payment_mode,
        "team_incomplete_deadline_at": event.team_incomplete_deadline_at.isoformat() if event.team_incomplete_deadline_at else None,
        "team_incomplete_policy": event.team_incomplete_policy,
        "fee_paise": event.fee_paise,
        "effective_fee_paise": fee,
        "payment_override_enabled": event.payment_override_enabled,
        "payee_name": event.payee_name,
        "payee_details": event.payee_details,
        "custom_form_schema": event.custom_form_schema,
        "key_dates": event.key_dates,
        "qr_enabled": event.qr_enabled,
        "od_enabled": event.od_enabled,
        "external_reg_url": event.external_reg_url,
        "waitlist_enabled": event.waitlist_enabled,
        "waitlist_offer_minutes": event.waitlist_offer_minutes,
        "resale_on_cancel_allowed": event.resale_on_cancel_allowed,
        "terms": {
            "student_can_cancel": event.student_can_cancel,
            "student_cancel_deadline_at": event.student_cancel_deadline_at.isoformat() if event.student_cancel_deadline_at else None,
            "student_cancel_refundable": event.student_cancel_refundable,
            "host_cancel_refundable": event.host_cancel_refundable,
            "terms_accepted_by_host": event.terms_accepted_by_host,
        },
        "seats": stats,
        "is_bookmarked": is_bookmarked,
        "pod_badge": pod_badge,
        "my_registration": (
            {
                "id": my_reg.id,
                "status": my_reg.status,
                "team_id": my_reg.team_id,
                "hold_expires_at": my_reg.hold_expires_at.isoformat() if my_reg.hold_expires_at else None,
                "qr_code_payload": my_reg.qr_code_payload,
            }
            if my_reg
            else None
        ),
        "my_waitlist": (
            {
                "id": my_waitlist.id,
                "position": my_waitlist.position,
                "status": my_waitlist.status,
                "offer_expires_at": my_waitlist.offer_expires_at.isoformat() if my_waitlist.offer_expires_at else None,
            }
            if my_waitlist
            else None
        ),
        "can_manage": can_manage,
        "my_club_role": my_club_m.role if my_club_m else None,
        "college_timezone": user.college.timezone if user.college else "Asia/Kolkata",
    }


def _notify_all_event_participants(db: Session, event: Event, *, category: str, title: str, body: str, critical_email: bool = True) -> None:
    reg_uids = set(
        db.scalars(
            select(Registration.user_id).where(
                Registration.event_id == event.id,
                Registration.user_id.is_not(None),
                Registration.status.in_(("confirmed", "payment_in_progress")),
            )
        ).all()
    )
    wl_uids = set(
        db.scalars(
            select(WaitlistEntry.user_id).where(
                WaitlistEntry.event_id == event.id,
                WaitlistEntry.status.in_(("waiting", "offered")),
            )
        ).all()
    )
    for uid in reg_uids | wl_uids:
        notify_user(db, user_id=uid, category=category, title=title, body=body, data={"event_id": event.id}, critical_email=critical_email)


@router.get("/events")
def list_events(
    q: str = Query(default=""),
    tag: str | None = Query(default=None),
    club_id: str | None = Query(default=None),
    fest_id: str | None = Query(default=None),
    participation_type: str | None = Query(default=None),
    free_or_paid: str | None = Query(default=None),
    date_bucket: str | None = Query(default=None),  # today | this_week | later
    availability: str | None = Query(default=None),  # open | filling_fast | waitlist
    bookmarked_only: bool = Query(default=False),
    include_drafts: bool = Query(default=False),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    stmt = select(Event).where(Event.college_id == user.college_id)
    if club_id:
        stmt = stmt.where(Event.club_id == club_id)
    if fest_id:
        stmt = stmt.where(Event.fest_id == fest_id)
    if participation_type:
        stmt = stmt.where(Event.participation_type == participation_type)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Event.title.ilike(like), Event.description.ilike(like), Event.venue.ilike(like)))

    # Drafts are strictly private to coordinators/advisors of THAT owning club
    my_role_clubs = set(
        db.scalars(
            select(ClubMembership.club_id).where(
                ClubMembership.user_id == user.id,
                ClubMembership.status == "active",
                ClubMembership.role.in_(("faculty_coordinator", "student_coordinator", "advisor")),
            )
        ).all()
    )
    if include_drafts and my_role_clubs:
        stmt = stmt.where(
            or_(Event.status != "draft", Event.club_id.in_(my_role_clubs))
        )
    else:
        stmt = stmt.where(Event.status != "draft")

    events = db.scalars(stmt.order_by(Event.start_at.asc())).all()
    clubs = {
        c.id: c
        for c in db.scalars(select(Club).where(Club.college_id == user.college_id)).all()
    }
    bookmarked_ids = set(
        db.scalars(select(EventBookmark.event_id).where(EventBookmark.user_id == user.id)).all()
    )

    now = utcnow()
    today_end = now.replace(hour=23, minute=59, second=59, microsecond=0)
    week_end = now + timedelta(days=7)

    results = []
    for ev in events:
        club = clubs.get(ev.club_id)
        if not club:
            continue
        if tag and tag not in (ev.tags or []):
            continue
        if bookmarked_only and ev.id not in bookmarked_ids:
            continue
        fee = effective_fee_paise(ev, club)
        if free_or_paid == "free" and fee > 0:
            continue
        if free_or_paid == "paid" and fee == 0:
            continue
        if date_bucket == "today" and not (ev.start_at <= today_end and ev.end_at >= now):
            continue
        if date_bucket == "this_week" and not (now <= ev.start_at <= week_end):
            continue
        if date_bucket == "later" and not (ev.start_at > week_end):
            continue

        item = _serialize_event(db, ev, club, user, bookmarked_ids=bookmarked_ids)
        if availability == "open" and item["seats"]["available_seats"] <= 0:
            continue
        if availability == "filling_fast" and item["pod_badge"] != "Filling fast":
            continue
        if availability == "waitlist" and not (item["seats"]["available_seats"] == 0 and ev.waitlist_enabled):
            continue
        results.append(item)

    return results


@router.post("/events", status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, payload.club_id, user.college_id)
    my_m = require_club_coordinator(db, club.id, user)

    if payload.payment_override_enabled is not None and my_m.role != "faculty_coordinator":
        raise HTTPException(status_code=403, detail="Only faculty coordinators can change event payment overrides")
    if payload.end_at <= payload.start_at:
        raise HTTPException(status_code=422, detail="Event end_at must be after start_at")
    if payload.participation_type == "team" and payload.team_max_size < payload.team_min_size:
        raise HTTPException(status_code=422, detail="team_max_size must be >= team_min_size")

    # If creating a sub-event under a Fest, enforce Fest club permissions and caps!
    if payload.fest_id:
        fest = db.scalar(select(Fest).where(Fest.id == payload.fest_id, Fest.college_id == user.college_id).with_for_update())
        if not fest:
            raise HTTPException(status_code=404, detail="Fest not found")
        perm = db.scalar(
            select(FestClubPermission).where(
                FestClubPermission.fest_id == fest.id, FestClubPermission.club_id == club.id
            )
        )
        if not perm:
            raise HTTPException(status_code=403, detail="This club does not have permission to create sub-events for this fest")
        total_sub = db.scalar(
            select(func.count(Event.id)).where(Event.fest_id == fest.id, Event.status != "cancelled")
        ) or 0
        club_sub = db.scalar(
            select(func.count(Event.id)).where(
                Event.fest_id == fest.id, Event.club_id == club.id, Event.status != "cancelled"
            )
        ) or 0
        if total_sub >= fest.max_total_sub_events:
            raise HTTPException(status_code=409, detail="Fest total sub-event limit reached")
        if club_sub >= perm.max_sub_events:
            raise HTTPException(status_code=409, detail=f"Club sub-event limit ({perm.max_sub_events}) for this fest reached")

    if payload.publish_now and not payload.terms_accepted_by_host:
        raise HTTPException(
            status_code=422,
            detail="Host must explicitly accept cancellation & refund terms before publishing an event.",
        )

    # OD automatically turns QR on!
    qr_on = True if payload.od_enabled else payload.qr_enabled

    ev = Event(
        college_id=user.college_id,
        club_id=club.id,
        fest_id=payload.fest_id,
        created_by=user.id,
        status="published" if payload.publish_now else "draft",
        title=payload.title.strip(),
        description=payload.description,
        poster_url=payload.poster_url,
        poster_theme=payload.poster_theme,
        tags=payload.tags,
        start_at=payload.start_at,
        end_at=payload.end_at,
        venue=payload.venue.strip(),
        reg_open_at=payload.reg_open_at,
        reg_close_at=payload.reg_close_at,
        participation_type=payload.participation_type,
        team_min_size=1 if payload.participation_type == "individual" else payload.team_min_size,
        team_max_size=1 if payload.participation_type == "individual" else payload.team_max_size,
        seat_count_mode=payload.seat_count_mode,
        team_payment_mode=payload.team_payment_mode,
        team_incomplete_deadline_at=payload.team_incomplete_deadline_at,
        team_incomplete_policy=payload.team_incomplete_policy,
        total_seats=payload.total_seats,
        fee_paise=payload.fee_paise,
        payment_override_enabled=payload.payment_override_enabled,
        payee_name=payload.payee_name,
        payee_details=payload.payee_details,
        custom_form_schema=payload.custom_form_schema,
        key_dates=payload.key_dates,
        qr_enabled=qr_on,
        od_enabled=payload.od_enabled,
        external_reg_url=payload.external_reg_url,
        waitlist_enabled=payload.waitlist_enabled,
        waitlist_offer_minutes=payload.waitlist_offer_minutes,
        resale_on_cancel_allowed=payload.resale_on_cancel_allowed,
        student_can_cancel=payload.student_can_cancel,
        student_cancel_deadline_at=payload.student_cancel_deadline_at,
        student_cancel_refundable=payload.student_cancel_refundable,
        host_cancel_refundable=payload.host_cancel_refundable,
        terms_accepted_by_host=payload.terms_accepted_by_host,
    )
    db.add(ev)
    db.commit()
    return _serialize_event(db, ev, club, user)


@router.get("/events/{event_id}")
def get_event_detail(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    club = db.get(Club, ev.club_id)
    if ev.status == "draft":
        m = get_active_membership(db, ev.club_id, user.id)
        if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
            raise HTTPException(status_code=404, detail="Event not found")
    return _serialize_event(db, ev, club, user)


@router.patch("/events/{event_id}")
def update_event(
    event_id: str,
    payload: EventUpdate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    club = db.get(Club, ev.club_id)
    my_m = require_club_coordinator(db, ev.club_id, user)

    if payload.payment_override_enabled is not None and my_m.role != "faculty_coordinator":
        raise HTTPException(status_code=403, detail="Only faculty coordinators can override event payment settings")

    # Enforce non-worsening terms once anyone has paid!
    has_paid = db.scalar(
        select(func.count(Payment.id)).where(Payment.event_id == ev.id, Payment.status == "captured")
    ) or 0
    if has_paid > 0:
        if payload.student_can_cancel is False and ev.student_can_cancel is True:
            raise HTTPException(status_code=409, detail="Terms cannot be made worse for students who already paid (cannot disable cancellation).")
        if payload.student_cancel_refundable is False and ev.student_cancel_refundable is True:
            raise HTTPException(status_code=409, detail="Terms cannot be made worse for students who already paid (cannot make student cancellation non-refundable).")
        if payload.host_cancel_refundable is False and ev.host_cancel_refundable is True:
            raise HTTPException(status_code=409, detail="Terms cannot be made worse for students who already paid (cannot make host cancellation non-refundable).")
        if (
            payload.student_cancel_deadline_at is not None
            and ev.student_cancel_deadline_at is not None
            and payload.student_cancel_deadline_at < ev.student_cancel_deadline_at
        ):
            raise HTTPException(status_code=409, detail="Cannot shorten student cancellation deadline after payments have been captured.")

    changed_fields = []
    for k, v in payload.model_dump(exclude_none=True).items():
        if getattr(ev, k) != v:
            changed_fields.append(k)
        setattr(ev, k, v)
    if ev.od_enabled:
        ev.qr_enabled = True

    if ev.status == "published" and any(f in changed_fields for f in ("start_at", "end_at", "venue", "title", "reg_close_at")):
        _notify_all_event_participants(
            db,
            ev,
            category="event_updated",
            title=f"Event Updated — {ev.title}",
            body=f"Details for {ev.title} were updated ({', '.join(changed_fields)}). Check the event page for latest timing & venue.",
            critical_email=False,
        )

    db.commit()
    return _serialize_event(db, ev, club, user)


@router.post("/events/{event_id}/publish")
def publish_event(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)
    if not ev.terms_accepted_by_host:
        raise HTTPException(status_code=422, detail="Accept cancellation & refund terms before publishing.")
    ev.status = "published"
    db.commit()
    return {"id": ev.id, "status": ev.status}


@router.post("/events/{event_id}/postpone")
def postpone_event(
    event_id: str,
    payload: PostponeEventRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)
    ev.status = "postponed"
    ev.start_at = payload.new_start_at
    ev.end_at = payload.new_end_at
    _notify_all_event_participants(
        db,
        ev,
        category="event_postponed",
        title=f"Event Postponed — {ev.title}",
        body=f"{ev.title} has been postponed. Reason: {payload.reason}. New start time: {payload.new_start_at.isoformat()}.",
        critical_email=True,
    )
    db.commit()
    return {"id": ev.id, "status": ev.status, "start_at": ev.start_at.isoformat()}


@router.post("/events/{event_id}/cancel")
def cancel_event_by_host(
    event_id: str,
    payload: CancelEventRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)
    ev.status = "cancelled"

    regs = db.scalars(
        select(Registration).where(
            Registration.event_id == ev.id, Registration.status.in_(("confirmed", "payment_in_progress"))
        )
    ).all()
    refunded_count = 0
    for reg in regs:
        pay = db.scalar(select(Payment).where(Payment.registration_id == reg.id, Payment.status == "captured"))
        # Respect the terms snapshot accepted by this student when they paid!
        refundable = reg.accepted_terms_snapshot.get("host_cancel_refundable", ev.host_cancel_refundable)
        if pay and refundable:
            process_refund_for_payment(db, pay, reason=f"Host cancelled event: {payload.reason}")
            reg.status = "refunded"
            refunded_count += 1
        else:
            reg.status = "cancelled"

    # Cancel active waitlist entries
    for wl in db.scalars(
        select(WaitlistEntry).where(WaitlistEntry.event_id == ev.id, WaitlistEntry.status.in_(("waiting", "offered")))
    ).all():
        wl.status = "cancelled"

    refund_note = (
        "Refunds have been initiated for all paid tickets."
        if ev.host_cancel_refundable
        else "Per the event's cancellation terms, host cancellations are non-refundable."
    )
    _notify_all_event_participants(
        db,
        ev,
        category="event_cancelled",
        title=f"Event Cancelled — {ev.title}",
        body=f"{ev.title} was cancelled by the organizers. Reason: {payload.reason}. {refund_note}",
        critical_email=True,
    )
    db.commit()
    return {"id": ev.id, "status": "cancelled", "refunded_count": refunded_count}


@router.post("/events/{event_id}/bookmark")
def bookmark_event(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    if not db.get(EventBookmark, (user.id, ev.id)):
        db.add(EventBookmark(user_id=user.id, event_id=ev.id))
        db.commit()
    return {"bookmarked": True}


@router.delete("/events/{event_id}/bookmark")
def unbookmark_event(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    bm = db.get(EventBookmark, (user.id, event_id))
    if bm:
        db.delete(bm)
        db.commit()
    return {"bookmarked": False}


@router.post("/events/{event_id}/register", status_code=201)
def register_for_event(
    event_id: str,
    payload: RegisterEventRequest,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    """
    Concurrency-safe seat reservation using PostgreSQL row-level locking (`FOR UPDATE`).
    Guarantees two users racing for the last seat can NEVER both proceed.
    """
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev or ev.status not in ("published", "postponed"):
        raise HTTPException(status_code=404, detail="Event is not open for registration")
    if ev.external_reg_url:
        raise HTTPException(status_code=400, detail="This event uses external registration")

    now = utcnow()
    if now < ev.reg_open_at or now > ev.reg_close_at:
        raise HTTPException(status_code=400, detail="Registration window is currently closed")
    if not payload.accepted_terms:
        raise HTTPException(status_code=422, detail="You must accept the event's cancellation & refund terms before registering.")

    club = db.get(Club, ev.club_id)
    # Sweep any expired 10-min seat holds or expired waitlist offers while holding event lock
    sweep_expired_holds_and_offers_for_event(db, ev)

    # Block duplicate registrations / double taps
    existing_reg = db.scalar(
        select(Registration).where(
            Registration.event_id == ev.id,
            Registration.user_id == user.id,
            Registration.status.in_(("confirmed", "payment_in_progress")),
        )
    )
    if existing_reg:
        raise HTTPException(
            status_code=409,
            detail=f"You already have an active registration ({existing_reg.status}) for this event.",
        )

    # Check if redeeming an active waitlist offer
    redeeming_offer: WaitlistEntry | None = None
    if payload.waitlist_offer_id:
        wl = db.scalar(
            select(WaitlistEntry).where(
                WaitlistEntry.id == payload.waitlist_offer_id,
                WaitlistEntry.event_id == ev.id,
                WaitlistEntry.user_id == user.id,
                WaitlistEntry.status == "offered",
                WaitlistEntry.offer_expires_at > now,
            ).with_for_update()
        )
        if not wl:
            raise HTTPException(status_code=410, detail="Waitlist offer has expired or is invalid")
        redeeming_offer = wl

    # Team handling & seat units computation
    team: Team | None = None
    seat_units = 1
    if ev.participation_type == "team":
        if payload.team_id:
            team = db.scalar(select(Team).where(Team.id == payload.team_id, Team.event_id == ev.id).with_for_update())
            if not team:
                raise HTTPException(status_code=404, detail="Team not found")
            members = db.scalars(
                select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
            ).all()
            if not any(m.user_id == user.id for m in members):
                raise HTTPException(status_code=403, detail="You are not an active member of this team")
            if ev.team_payment_mode == "leader_pays" and team.leader_id != user.id:
                raise HTTPException(status_code=403, detail="Only the team leader pays/registers for this team")
            if ev.seat_count_mode == "teams":
                seat_units = 1
            else:
                seat_units = len(members) if ev.team_payment_mode == "leader_pays" else 1
        else:
            # Create a team on the fly if solo-creating a team
            team = Team(
                event_id=ev.id,
                name=(payload.team_name or f"{user.name.split()[0]}'s Team")[:120],
                leader_id=user.id,
                desired_size=ev.team_min_size,
                is_listed_for_teammates=False,
                status="forming",
            )
            db.add(team)
            db.flush()
            db.add(TeamMember(team_id=team.id, user_id=user.id, status="active", payment_status="unpaid"))
            seat_units = 1

    # Check seat capacity (unless consuming a dedicated waitlist offer hold)
    stats = compute_seat_stats(db, ev)
    if redeeming_offer is None and stats["available_seats"] < seat_units:
        if stats["held_seats"] > 0:
            raise HTTPException(
                status_code=409,
                detail="Payment in progress by another student for the remaining seat(s). Please wait or join the waitlist.",
            )
        raise HTTPException(
            status_code=409,
            detail="All seats are full. You may join the waitlist if enabled.",
        )

    terms_snapshot = {
        "student_can_cancel": ev.student_can_cancel,
        "student_cancel_deadline_at": ev.student_cancel_deadline_at.isoformat() if ev.student_cancel_deadline_at else None,
        "student_cancel_refundable": ev.student_cancel_refundable,
        "host_cancel_refundable": ev.host_cancel_refundable,
        "accepted_at": now.isoformat(),
    }

    fee_unit = effective_fee_paise(ev, club)
    total_fee_paise = (
        fee_unit * seat_units
        if (ev.participation_type == "team" and ev.team_payment_mode == "leader_pays" and ev.seat_count_mode == "people")
        else fee_unit
    )

    if redeeming_offer:
        redeeming_offer.status = "accepted"

    # Free event -> confirm immediately!
    if total_fee_paise == 0:
        reg = Registration(
            event_id=ev.id,
            college_id=ev.college_id,
            user_id=user.id,
            team_id=team.id if team else None,
            source="app",
            status="confirmed",
            seat_units=seat_units,
            form_answers=payload.form_answers,
            accepted_terms_snapshot=terms_snapshot,
        )
        db.add(reg)
        db.flush()
        issue_ticket_qr(db, reg, ev)
        if team:
            team.status = "registered"
        notify_user(
            db,
            user_id=user.id,
            category="registration_confirmed",
            title=f"Booking Confirmed — {ev.title}",
            body=f"You are registered for {ev.title}. Your ticket is ready in your Wallet!",
            data={"event_id": ev.id, "registration_id": reg.id},
            critical_email=True,
        )
        notify_event_hosts(
            db,
            ev,
            "on_registration",
            title=f"New registration — {ev.title}",
            body=f"{user.name} registered for {ev.title}.",
        )
        db.commit()
        return {
            "confirmed": True,
            "payment_required": False,
            "registration_id": reg.id,
            "status": "confirmed",
            "qr_code_payload": reg.qr_code_payload,
        }

    # Paid event -> lock seat for 10 minutes with status='payment_in_progress'
    hold_until = now + timedelta(minutes=settings.SEAT_HOLD_MINUTES)
    reg = Registration(
        event_id=ev.id,
        college_id=ev.college_id,
        user_id=user.id,
        team_id=team.id if team else None,
        source="app",
        status="payment_in_progress",
        seat_units=seat_units,
        hold_expires_at=hold_until,
        form_answers=payload.form_answers,
        accepted_terms_snapshot=terms_snapshot,
    )
    db.add(reg)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Duplicate registration blocked.")

    provider, order_id = create_razorpay_order(amount_paise=total_fee_paise, receipt=f"reg_{reg.id[:20]}")
    payment = Payment(
        college_id=ev.college_id,
        event_id=ev.id,
        registration_id=reg.id,
        user_id=user.id,
        provider=provider,
        provider_order_id=order_id,
        amount_paise=total_fee_paise,
        currency="INR",
        status="created",
        payee_snapshot={"payee_name": ev.payee_name or club.name, "payee_details": ev.payee_details or "Club Treasury"},
    )
    db.add(payment)
    db.commit()

    return {
        "confirmed": False,
        "payment_required": True,
        "registration_id": reg.id,
        "status": "payment_in_progress",
        "hold_expires_at": hold_until.isoformat(),
        "payment": {
            "id": payment.id,
            "provider": provider,
            "order_id": order_id,
            "amount_paise": total_fee_paise,
            "currency": "INR",
            "razorpay_key_id": settings.RAZORPAY_KEY_ID or "rzp_test_campusline_sim",
            "event_title": ev.title,
            "payee_name": ev.payee_name or club.name,
        },
    }


@router.post("/payments/verify")
def verify_razorpay_payment(
    payload: VerifyPaymentRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Server-side HMAC-SHA256 verification of Razorpay checkout response.
    Never trusts client-only 'success' flags without cryptographic signature check!
    """
    if not verify_razorpay_signature(payload.razorpay_order_id, payload.razorpay_payment_id, payload.razorpay_signature):
        raise HTTPException(status_code=400, detail="Invalid Razorpay payment signature")

    payment = db.scalar(select(Payment).where(Payment.provider_order_id == payload.razorpay_order_id))
    if not payment or payment.user_id != user.id:
        raise HTTPException(status_code=404, detail="Payment order not found")

    result = finalize_verified_payment(
        db,
        provider_order_id=payload.razorpay_order_id,
        provider_payment_id=payload.razorpay_payment_id,
        payment_method=payload.payment_method,
    )
    db.commit()
    return result


@router.post("/payments/webhook/razorpay")
async def razorpay_webhook(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None),
    x_razorpay_event_id: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """
    Idempotent Razorpay webhook endpoint verified via HMAC-SHA256.
    Repeated deliveries of the same webhook event ID never create duplicate registrations.
    """
    raw_body = await request.body()
    if not x_razorpay_signature or not verify_webhook_signature(raw_body, x_razorpay_signature):
        raise HTTPException(status_code=400, detail="Invalid webhook signature")

    data = json.loads(raw_body.decode("utf-8"))
    event_type = data.get("event", "")
    pay_entity = data.get("payload", {}).get("payment", {}).get("entity", {})
    order_id = pay_entity.get("order_id")
    payment_id = pay_entity.get("id")
    method = pay_entity.get("method", "upi")
    event_uid = x_razorpay_event_id or f"{event_type}:{payment_id}:{order_id}"

    if event_type == "payment.captured" and order_id and payment_id:
        res = finalize_verified_payment(
            db,
            provider_order_id=order_id,
            provider_payment_id=payment_id,
            payment_method=method,
            webhook_event_id=event_uid,
            webhook_event_type=event_type,
            webhook_payload=data,
        )
        db.commit()
        return {"ok": True, **res}

    if event_type == "payment.failed" and order_id:
        res = fail_payment_and_release_seat(db, provider_order_id=order_id, reason=pay_entity.get("error_description", "Payment failed"))
        db.commit()
        return {"ok": True, **res}

    return {"ok": True, "ignored": event_type}


@router.post("/payments/simulate/{order_id}")
def simulate_test_checkout(
    order_id: str,
    payload: SimulatePaymentRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Built-in Razorpay Test Checkout Simulator (DEV_MODE / test mode without real keys).
    Generates real HMAC-SHA256 signatures and runs the exact server verification & failure paths!
    """
    if not settings.DEV_MODE and settings.RAZORPAY_KEY_ID:
        raise HTTPException(status_code=403, detail="Payment simulator disabled in production")

    payment = db.scalar(select(Payment).where(Payment.provider_order_id == order_id, Payment.user_id == user.id))
    if not payment:
        raise HTTPException(status_code=404, detail="Order not found")

    if payload.outcome == "abandon":
        return {"status": "abandoned", "message": "Checkout left open; seat hold will release automatically after 10 minutes."}

    if payload.outcome == "fail":
        res = fail_payment_and_release_seat(db, provider_order_id=order_id, reason=f"Simulated {payload.payment_method.upper()} bank decline")
        db.commit()
        return {"confirmed": False, **res}

    sim_pay_id = f"pay_sim_{uuid.uuid4().hex[:14]}"
    sig = compute_razorpay_signature(order_id, sim_pay_id)
    assert verify_razorpay_signature(order_id, sim_pay_id, sig)
    res = finalize_verified_payment(
        db,
        provider_order_id=order_id,
        provider_payment_id=sim_pay_id,
        payment_method=payload.payment_method,
    )
    db.commit()
    return res


@router.post("/registrations/{reg_id}/cancel")
def cancel_my_registration(
    reg_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    reg = db.scalar(
        select(Registration).where(Registration.id == reg_id, Registration.user_id == user.id).with_for_update()
    )
    if not reg or reg.status not in ("confirmed", "payment_in_progress"):
        raise HTTPException(status_code=404, detail="Active registration not found")

    ev = db.scalar(select(Event).where(Event.id == reg.event_id).with_for_update())
    terms = reg.accepted_terms_snapshot or {}
    can_cancel = terms.get("student_can_cancel", ev.student_can_cancel)
    if reg.status == "confirmed" and not can_cancel:
        raise HTTPException(status_code=403, detail="Cancellation is not allowed under this event's terms.")

    deadline_str = terms.get("student_cancel_deadline_at")
    if reg.status == "confirmed" and deadline_str:
        deadline_dt = datetime.fromisoformat(deadline_str)
        if utcnow() > deadline_dt:
            raise HTTPException(status_code=403, detail="Student cancellation deadline has passed.")

    was_confirmed = reg.status == "confirmed"
    refund_status = "none"
    refund_id = None
    pay = db.scalar(select(Payment).where(Payment.registration_id == reg.id).order_by(Payment.created_at.desc()))

    if was_confirmed and pay and pay.status == "captured":
        refundable = terms.get("student_cancel_refundable", ev.student_cancel_refundable)
        if refundable:
            refund_id = process_refund_for_payment(db, pay, reason="Student cancelled registration within policy")
            reg.status = "refunded"
            refund_status = "refunded"
        else:
            reg.status = "cancelled"
            refund_status = "non_refundable"
    else:
        reg.status = "cancelled"
        if pay and pay.status == "created":
            pay.status = "failed"
            pay.refund_reason = "Cancelled before payment"

    reg.hold_expires_at = None
    db.flush()

    # Promote #1 waitlisted student if resale on cancel is allowed!
    promoted = offer_seat_to_next_waitlisted(db, ev)

    notify_user(
        db,
        user_id=user.id,
        category="cancellation",
        title=f"Registration Cancelled — {ev.title}",
        body=(
            f"Your registration for {ev.title} was cancelled. "
            + (f"Refund {refund_id} initiated." if refund_id else "No refund applicable per terms.")
        ),
        data={"event_id": ev.id, "registration_id": reg.id, "refund_status": refund_status},
        critical_email=True,
    )
    notify_event_hosts(
        db,
        ev,
        "on_cancellation",
        title=f"Student cancelled — {ev.title}",
        body=f"{user.name} cancelled their registration ({refund_status}).",
    )
    db.commit()
    return {
        "registration_id": reg.id,
        "status": reg.status,
        "refund_status": refund_status,
        "refund_id": refund_id,
        "waitlist_promoted_user_id": promoted.user_id if promoted else None,
    }


@router.post("/events/{event_id}/waitlist/join", status_code=201)
def join_waitlist(
    event_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev or ev.status != "published":
        raise HTTPException(status_code=404, detail="Event not found")
    if not ev.waitlist_enabled:
        raise HTTPException(status_code=400, detail="Waitlist is disabled for this event")

    sweep_expired_holds_and_offers_for_event(db, ev)
    stats = compute_seat_stats(db, ev)
    if stats["available_seats"] > 0:
        raise HTTPException(status_code=400, detail="Seats are currently available — register directly instead of waitlisting.")

    if db.scalar(
        select(Registration).where(
            Registration.event_id == ev.id, Registration.user_id == user.id, Registration.status.in_(("confirmed", "payment_in_progress"))
        )
    ):
        raise HTTPException(status_code=409, detail="You already have a registration for this event")

    existing = db.scalar(
        select(WaitlistEntry).where(
            WaitlistEntry.event_id == ev.id, WaitlistEntry.user_id == user.id, WaitlistEntry.status.in_(("waiting", "offered"))
        )
    )
    if existing:
        return {"id": existing.id, "position": existing.position, "status": existing.status, "message": "You're on the waitlist"}

    max_pos = db.scalar(select(func.coalesce(func.max(WaitlistEntry.position), 0)).where(WaitlistEntry.event_id == ev.id)) or 0
    entry = WaitlistEntry(event_id=ev.id, user_id=user.id, position=max_pos + 1, status="waiting")
    db.add(entry)
    db.flush()
    notify_event_hosts(
        db,
        ev,
        "on_waitlist_movement",
        title=f"Student joined waitlist — {ev.title}",
        body=f"{user.name} joined the waitlist at position #{entry.position}.",
    )
    db.commit()
    return {
        "id": entry.id,
        "position": entry.position,
        "status": entry.status,
        "payment_required": False,
        "message": "You're on the waitlist",
    }


@router.post("/waitlist/{waitlist_id}/respond")
def respond_to_waitlist_offer(
    waitlist_id: str,
    payload: WaitlistRespondRequest,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    entry = db.scalar(
        select(WaitlistEntry).where(WaitlistEntry.id == waitlist_id, WaitlistEntry.user_id == user.id).with_for_update()
    )
    if not entry:
        raise HTTPException(status_code=404, detail="Waitlist entry not found")
    ev = db.scalar(select(Event).where(Event.id == entry.event_id).with_for_update())

    if entry.status != "offered":
        raise HTTPException(status_code=400, detail=f"Waitlist entry is not currently offered (status: {entry.status})")
    if entry.offer_expires_at and entry.offer_expires_at <= utcnow():
        entry.status = "expired"
        offer_seat_to_next_waitlisted(db, ev)
        db.commit()
        raise HTTPException(status_code=410, detail="Waitlist offer has expired and moved to the next person")

    if payload.decision == "decline":
        entry.status = "declined"
        db.flush()
        next_entry = offer_seat_to_next_waitlisted(db, ev)
        db.commit()
        return {"status": "declined", "next_offered_user_id": next_entry.user_id if next_entry else None}

    # Accept offer -> delegate to registration using the reserved offer slot!
    db.commit()
    return register_for_event(
        ev.id,
        RegisterEventRequest(
            accepted_terms=payload.accepted_terms,
            form_answers=payload.form_answers,
            waitlist_offer_id=entry.id,
        ),
        user=user,
        db=db,
    )


@router.get("/events/{event_id}/ledger")
def get_event_payment_ledger(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    m = get_active_membership(db, ev.club_id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
        raise HTTPException(status_code=403, detail="Only coordinators or advisors of this club can view the event ledger")

    payments = db.scalars(
        select(Payment).where(Payment.event_id == ev.id).order_by(Payment.created_at.desc())
    ).all()
    uids = {p.user_id for p in payments}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}

    gross = sum(p.amount_paise for p in payments if p.status in ("captured", "refunded", "auto_refunded_seat_unavailable"))
    refunded = sum(p.amount_paise for p in payments if p.status in ("refunded", "auto_refunded_seat_unavailable"))
    return {
        "event_id": ev.id,
        "event_title": ev.title,
        "payee_name": ev.payee_name,
        "payee_details": ev.payee_details,
        "gross_paise": gross,
        "refunded_paise": refunded,
        "net_paise": gross - refunded,
        "transactions": [
            {
                "id": p.id,
                "user_name": users[p.user_id].name if p.user_id in users else "",
                "user_email": users[p.user_id].email if p.user_id in users else "",
                "provider": p.provider,
                "order_id": p.provider_order_id,
                "payment_id": p.provider_payment_id,
                "method": p.payment_method,
                "amount_paise": p.amount_paise,
                "status": p.status,
                "refund_id": p.refund_id,
                "refund_reason": p.refund_reason,
                "created_at": p.created_at.isoformat(),
            }
            for p in payments
        ],
    }


@router.get("/events/{event_id}/host-notifications")
def get_host_notif_prefs(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)
    pref = db.get(EventHostNotificationPref, (ev.id, user.id))
    if not pref:
        return HostNotifPrefsRequest().model_dump()
    return {
        "on_registration": pref.on_registration,
        "on_payment": pref.on_payment,
        "on_failed_payment": pref.on_failed_payment,
        "on_cancellation": pref.on_cancellation,
        "on_waitlist_movement": pref.on_waitlist_movement,
        "on_seats_full": pref.on_seats_full,
        "daily_summary": pref.daily_summary,
    }


@router.put("/events/{event_id}/host-notifications")
def update_host_notif_prefs(
    event_id: str,
    payload: HostNotifPrefsRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)
    pref = db.get(EventHostNotificationPref, (ev.id, user.id))
    if not pref:
        pref = EventHostNotificationPref(event_id=ev.id, user_id=user.id, **payload.model_dump())
        db.add(pref)
    else:
        for k, v in payload.model_dump().items():
            setattr(pref, k, v)
    db.commit()
    return payload.model_dump()
