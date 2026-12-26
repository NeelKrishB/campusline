"""
Transactional Seat Safety, Payment Finalization, Refund, and Waitlist Engine.
All seat-mutating functions expect the caller to hold a PostgreSQL row lock
(`SELECT ... FROM events WHERE id = :id FOR UPDATE`) inside an open transaction.
"""

import uuid
from datetime import timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import notify_user
from app.core.security import sign_qr_ticket, utcnow
from app.models.accounts import IdVerification
from app.models.clubs import Club, ClubMembership
from app.models.events import (
    Event,
    EventHostNotificationPref,
    Payment,
    PaymentWebhookEvent,
    Registration,
    Team,
    TeamMember,
    WaitlistEntry,
)
from app.models.fests import FestPass, FestPassPurchase


def effective_fee_paise(event: Event, club: Club) -> int:
    """
    Club-wide payment disabling makes all club events free unless a faculty coordinator
    explicitly enabled payment override on this specific event.
    """
    if club.payments_disabled:
        return event.fee_paise if event.payment_override_enabled is True else 0
    if event.payment_override_enabled is False:
        return 0
    return event.fee_paise


def notify_event_hosts(
    db: Session,
    event: Event,
    pref_key: str,
    title: str,
    body: str,
    data: dict | None = None,
) -> None:
    coords = db.scalars(
        select(ClubMembership).where(
            ClubMembership.club_id == event.club_id,
            ClubMembership.status == "active",
            ClubMembership.role.in_(("faculty_coordinator", "student_coordinator")),
        )
    ).all()
    if not coords:
        return
    prefs = {
        p.user_id: p
        for p in db.scalars(select(EventHostNotificationPref).where(EventHostNotificationPref.event_id == event.id)).all()
    }
    for c in coords:
        pref = prefs.get(c.user_id)
        enabled = getattr(pref, pref_key, True) if pref else True
        if enabled:
            notify_user(db, user_id=c.user_id, category=f"host_{pref_key}", title=title, body=body, data=data or {"event_id": event.id})


def issue_ticket_qr(db: Session, reg: Registration, event: Event) -> None:
    if not (event.qr_enabled or event.od_enabled):
        return
    if reg.qr_code_payload:
        return
    ver_id: str | None = None
    if reg.user_id:
        ver = db.scalar(
            select(IdVerification)
            .where(IdVerification.user_id == reg.user_id, IdVerification.status == "approved")
            .order_by(IdVerification.submitted_at.desc())
        )
        ver_id = ver.id if ver else None
    payload, sig = sign_qr_ticket(
        registration_id=reg.id,
        event_id=event.id,
        user_id=reg.user_id,
        college_id=event.college_id,
        verification_id=ver_id,
        ticket_kind="event",
    )
    reg.qr_code_payload = payload
    reg.qr_signature = sig


def compute_seat_stats(db: Session, event: Event) -> dict:
    now = utcnow()
    confirmed = db.scalar(
        select(func.coalesce(func.sum(Registration.seat_units), 0)).where(
            Registration.event_id == event.id, Registration.status == "confirmed"
        )
    ) or 0
    held = db.scalar(
        select(func.coalesce(func.sum(Registration.seat_units), 0)).where(
            Registration.event_id == event.id,
            Registration.status == "payment_in_progress",
            Registration.hold_expires_at > now,
        )
    ) or 0
    waitlist_offered = db.scalar(
        select(func.coalesce(func.sum(WaitlistEntry.offered_seat_units), 0)).where(
            WaitlistEntry.event_id == event.id,
            WaitlistEntry.status == "offered",
            WaitlistEntry.offer_expires_at > now,
        )
    ) or 0
    waitlist_waiting = db.scalar(
        select(func.count(WaitlistEntry.id)).where(
            WaitlistEntry.event_id == event.id, WaitlistEntry.status == "waiting"
        )
    ) or 0
    usable = max(0, event.total_seats - event.blocked_seats)
    available = max(0, usable - confirmed - held - waitlist_offered)
    return {
        "total_seats": event.total_seats,
        "blocked_seats": event.blocked_seats,
        "usable_seats": usable,
        "confirmed_seats": int(confirmed),
        "held_seats": int(held),
        "waitlist_offered_seats": int(waitlist_offered),
        "waitlist_waiting_count": int(waitlist_waiting),
        "available_seats": int(available),
    }


def offer_seat_to_next_waitlisted(db: Session, event: Event) -> WaitlistEntry | None:
    """Offer freed seat to the #1 waiting entry (only one person holds an offer per freed seat)."""
    if not (event.waitlist_enabled and event.resale_on_cancel_allowed) or event.status != "published":
        return None
    stats = compute_seat_stats(db, event)
    if stats["available_seats"] <= 0:
        return None
    next_entry = db.scalar(
        select(WaitlistEntry)
        .where(WaitlistEntry.event_id == event.id, WaitlistEntry.status == "waiting")
        .order_by(WaitlistEntry.position.asc(), WaitlistEntry.created_at.asc())
        .with_for_update()
    )
    if not next_entry:
        return None

    next_entry.status = "offered"
    next_entry.offered_seat_units = 1
    next_entry.offer_expires_at = utcnow() + timedelta(minutes=event.waitlist_offer_minutes)
    db.flush()

    notify_user(
        db,
        user_id=next_entry.user_id,
        category="waitlist_offer",
        title=f"Seat available for {event.title}!",
        body=(
            f"A seat opened up for {event.title}. You have {event.waitlist_offer_minutes} minutes "
            f"to accept before it moves to the next student in line."
        ),
        data={"event_id": event.id, "waitlist_id": next_entry.id, "expires_at": next_entry.offer_expires_at.isoformat()},
        critical_email=True,
    )
    notify_event_hosts(
        db,
        event,
        "on_waitlist_movement",
        title=f"Waitlist offer sent — {event.title}",
        body=f"Position #{next_entry.position} was offered a freed seat ({event.waitlist_offer_minutes}m window).",
    )
    return next_entry


def sweep_expired_holds_and_offers_for_event(db: Session, event: Event) -> dict:
    """
    Must be called while holding FOR UPDATE lock on `event`.
    1. Releases expired 10-minute payment holds.
    2. Expires timed-out waitlist offers and cascades them to the next waiting student.
    """
    now = utcnow()
    expired_holds = db.scalars(
        select(Registration).where(
            Registration.event_id == event.id,
            Registration.status == "payment_in_progress",
            Registration.hold_expires_at <= now,
        )
    ).all()
    for reg in expired_holds:
        reg.status = "expired"
        pay = db.scalar(
            select(Payment).where(Payment.registration_id == reg.id, Payment.status == "created")
        )
        if pay:
            pay.status = "failed"
            pay.refund_reason = "Payment hold timed out after 10 minutes"
        if reg.user_id:
            notify_user(
                db,
                user_id=reg.user_id,
                category="payment_expired",
                title=f"Seat hold expired — {event.title}",
                body=f"Your payment was not completed within {settings.SEAT_HOLD_MINUTES} minutes, so the seat was released.",
                data={"event_id": event.id, "registration_id": reg.id},
            )
        notify_event_hosts(
            db,
            event,
            "on_failed_payment",
            title=f"Payment timed out — {event.title}",
            body="An uncompleted seat hold expired and was automatically released.",
        )

    expired_offers = db.scalars(
        select(WaitlistEntry).where(
            WaitlistEntry.event_id == event.id,
            WaitlistEntry.status == "offered",
            WaitlistEntry.offer_expires_at <= now,
        )
    ).all()
    for entry in expired_offers:
        entry.status = "expired"
        notify_user(
            db,
            user_id=entry.user_id,
            category="waitlist_expired",
            title=f"Waitlist offer expired — {event.title}",
            body=f"Your waitlist response window for {event.title} expired and the seat moved to the next person.",
            data={"event_id": event.id, "waitlist_id": entry.id},
        )

    db.flush()
    promoted = 0
    if expired_holds or expired_offers:
        while offer_seat_to_next_waitlisted(db, event) is not None:
            promoted += 1

    return {
        "expired_holds": len(expired_holds),
        "expired_offers": len(expired_offers),
        "promoted_waitlist": promoted,
    }


def create_razorpay_order(*, amount_paise: int, receipt: str) -> tuple[str, str]:
    """
    Create a real Razorpay Test Order when RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET are configured,
    otherwise return a deterministic local simulator order ID ('order_sim_...').
    Returns (provider, provider_order_id).
    """
    if settings.RAZORPAY_KEY_ID and settings.RAZORPAY_KEY_SECRET:
        try:
            r = httpx.post(
                "https://api.razorpay.com/v1/orders",
                auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
                json={"amount": amount_paise, "currency": "INR", "receipt": receipt[:40]},
                timeout=10.0,
            )
            if r.status_code in (200, 201):
                return "razorpay", r.json()["id"]
        except Exception:
            pass
    return "razorpay_sim", f"order_sim_{uuid.uuid4().hex[:14]}"


def process_refund_for_payment(db: Session, payment: Payment, *, reason: str, status_override: str = "refunded") -> str:
    """Issue Razorpay test refund if real keys are present, otherwise record test refund ID."""
    refund_id = f"rfnd_sim_{uuid.uuid4().hex[:12]}"
    if payment.provider == "razorpay" and payment.provider_payment_id and settings.RAZORPAY_KEY_ID and settings.RAZORPAY_KEY_SECRET:
        try:
            r = httpx.post(
                f"https://api.razorpay.com/v1/payments/{payment.provider_payment_id}/refund",
                auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
                json={"amount": payment.amount_paise, "notes": {"reason": reason[:200]}},
                timeout=10.0,
            )
            if r.status_code in (200, 201):
                refund_id = r.json().get("id", refund_id)
        except Exception:
            pass
    payment.status = status_override
    payment.refund_id = refund_id
    payment.refund_reason = reason
    return refund_id


def finalize_verified_payment(
    db: Session,
    *,
    provider_order_id: str,
    provider_payment_id: str,
    payment_method: str = "upi",
    webhook_event_id: str | None = None,
    webhook_event_type: str = "payment.captured",
    webhook_payload: dict | None = None,
) -> dict:
    """
    Idempotently confirms a server-verified payment (from checkout verify or Razorpay webhook).
    Handles:
    1. Duplicate webhooks -> strictly ONE registration / capture.
    2. Normal confirmation inside the 10-minute seat hold -> confirms registration + issues QR.
    3. Late payment after hold expired -> claims a seat if free, otherwise triggers AUTOMATIC REFUND!
    """
    if webhook_event_id:
        existing_wh = db.scalar(
            select(PaymentWebhookEvent).where(PaymentWebhookEvent.provider_event_id == webhook_event_id)
        )
        if existing_wh:
            pay = db.scalar(select(Payment).where(Payment.provider_order_id == provider_order_id))
            return {
                "idempotent_replay": True,
                "payment_status": pay.status if pay else "processed",
                "registration_id": pay.registration_id if pay else None,
            }
        try:
            with db.begin_nested():
                db.add(
                    PaymentWebhookEvent(
                        provider_event_id=webhook_event_id,
                        event_type=webhook_event_type,
                        payload=webhook_payload or {},
                    )
                )
                db.flush()
        except IntegrityError:
            pay = db.scalar(select(Payment).where(Payment.provider_order_id == provider_order_id))
            return {
                "idempotent_replay": True,
                "payment_status": pay.status if pay else "processed",
                "registration_id": pay.registration_id if pay else None,
            }

    payment = db.scalar(
        select(Payment).where(Payment.provider_order_id == provider_order_id).with_for_update()
    )
    if not payment:
        return {"error": "Order not found"}

    # Already finalized (idempotent check)
    if payment.status in ("captured", "refunded", "auto_refunded_seat_unavailable"):
        return {
            "idempotent_replay": True,
            "payment_status": payment.status,
            "registration_id": payment.registration_id,
            "fest_pass_purchase_id": payment.fest_pass_purchase_id,
        }

    # --- Case 1: Fest Pass payment ---
    if payment.fest_pass_purchase_id:
        purchase = db.scalar(
            select(FestPassPurchase).where(FestPassPurchase.id == payment.fest_pass_purchase_id).with_for_update()
        )
        fpass = db.scalar(select(FestPass).where(FestPass.id == purchase.fest_pass_id).with_for_update()) if purchase else None
        if not purchase or not fpass:
            return {"error": "Fest pass purchase not found"}
        payment.provider_payment_id = provider_payment_id
        payment.payment_method = payment_method
        if fpass.sold_count >= fpass.total_quantity:
            rfnd = process_refund_for_payment(
                db,
                payment,
                reason="Fest pass sold out before late payment settled",
                status_override="auto_refunded_seat_unavailable",
            )
            purchase.status = "refunded"
            return {"idempotent_replay": False, "payment_status": payment.status, "refund_id": rfnd, "fest_pass_purchase_id": purchase.id}
        payment.status = "captured"
        purchase.status = "confirmed"
        fpass.sold_count += 1
        qr, sig = sign_qr_ticket(
            registration_id=purchase.id,
            event_id=purchase.fest_id,
            user_id=purchase.user_id,
            college_id=purchase.college_id,
            verification_id=None,
            ticket_kind="fest_pass",
        )
        purchase.qr_code_payload = qr
        purchase.qr_signature = sig
        notify_user(
            db,
            user_id=purchase.user_id,
            category="payment_confirmed",
            title=f"Fest Pass Confirmed — {fpass.name}",
            body=f"Your payment of ₹{payment.amount_paise / 100:.2f} for {fpass.name} is confirmed!",
            data={"fest_pass_purchase_id": purchase.id, "fest_id": purchase.fest_id},
            critical_email=True,
        )
        return {"idempotent_replay": False, "payment_status": "captured", "fest_pass_purchase_id": purchase.id, "confirmed": True}

    # --- Case 2: Event Registration payment ---
    reg = db.scalar(select(Registration).where(Registration.id == payment.registration_id).with_for_update())
    event = db.scalar(select(Event).where(Event.id == payment.event_id).with_for_update())
    if not reg or not event:
        return {"error": "Registration or event not found"}

    payment.provider_payment_id = provider_payment_id
    payment.payment_method = payment_method

    now = utcnow()
    hold_still_valid = reg.status == "payment_in_progress" and (reg.hold_expires_at is None or reg.hold_expires_at > now)

    if not hold_still_valid:
        # Late payment arrived AFTER seat hold was released/expired!
        # Sweep other expired holds first, then see if a seat is free now.
        sweep_expired_holds_and_offers_for_event(db, event)
        stats = compute_seat_stats(db, event)
        if event.status != "published" or stats["available_seats"] < reg.seat_units:
            refund_id = process_refund_for_payment(
                db,
                payment,
                reason="Late payment arrived after seat hold expired and no seats remain; automatic refund issued.",
                status_override="auto_refunded_seat_unavailable",
            )
            reg.status = "refunded"
            if reg.user_id:
                notify_user(
                    db,
                    user_id=reg.user_id,
                    category="auto_refund",
                    title=f"Automatic Refund Issued — {event.title}",
                    body=(
                        f"Your payment of ₹{payment.amount_paise / 100:.2f} arrived after your 10-minute seat hold expired "
                        f"and no seats were left. Automatic refund ({refund_id}) has been initiated."
                    ),
                    data={"event_id": event.id, "payment_id": payment.id, "refund_id": refund_id},
                    critical_email=True,
                )
            return {
                "idempotent_replay": False,
                "confirmed": False,
                "auto_refunded": True,
                "refund_id": refund_id,
                "payment_status": payment.status,
                "registration_id": reg.id,
            }

    # Seat is secured! Confirm payment and registration.
    payment.status = "captured"
    reg.status = "confirmed"
    reg.hold_expires_at = None
    issue_ticket_qr(db, reg, event)

    # Mark team & team member payment status if team registration
    if reg.team_id:
        team = db.get(Team, reg.team_id)
        if team:
            if event.team_payment_mode == "leader_pays":
                team.status = "registered"
                for tm in db.scalars(select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")).all():
                    tm.payment_status = "paid" if tm.user_id == reg.user_id else "covered_by_leader"
            else:
                tm = db.get(TeamMember, (team.id, reg.user_id))
                if tm:
                    tm.payment_status = "paid"
                all_members = db.scalars(select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")).all()
                if all(m.payment_status == "paid" for m in all_members) and len(all_members) >= event.team_min_size:
                    team.status = "registered"

    db.flush()

    if reg.user_id:
        notify_user(
            db,
            user_id=reg.user_id,
            category="payment_confirmed",
            title=f"Booking Confirmed — {event.title}",
            body=f"Payment of ₹{payment.amount_paise / 100:.2f} verified! Your ticket is now in your CampusLine Wallet.",
            data={"event_id": event.id, "registration_id": reg.id},
            critical_email=True,
        )

    notify_event_hosts(
        db,
        event,
        "on_payment",
        title=f"Payment received — {event.title}",
        body=f"₹{payment.amount_paise / 100:.2f} captured via {payment_method.upper()} ({provider_payment_id}).",
    )
    notify_event_hosts(
        db,
        event,
        "on_registration",
        title=f"New confirmed registration — {event.title}",
        body=f"Registration confirmed for {event.title}.",
    )

    stats_after = compute_seat_stats(db, event)
    if stats_after["available_seats"] == 0:
        notify_event_hosts(
            db,
            event,
            "on_seats_full",
            title=f"Seats full — {event.title}",
            body=f"All {stats_after['usable_seats']} seats for {event.title} are now filled!",
        )

    return {
        "idempotent_replay": False,
        "confirmed": True,
        "payment_status": "captured",
        "registration_id": reg.id,
        "qr_code_payload": reg.qr_code_payload,
    }


def fail_payment_and_release_seat(db: Session, *, provider_order_id: str, reason: str = "Payment failed") -> dict:
    payment = db.scalar(select(Payment).where(Payment.provider_order_id == provider_order_id).with_for_update())
    if not payment:
        return {"error": "Order not found"}
    if payment.status == "captured":
        return {"message": "Payment already captured", "payment_status": "captured"}
    payment.status = "failed"
    payment.refund_reason = reason

    if payment.registration_id and payment.event_id:
        event = db.scalar(select(Event).where(Event.id == payment.event_id).with_for_update())
        reg = db.scalar(select(Registration).where(Registration.id == payment.registration_id).with_for_update())
        if reg and reg.status == "payment_in_progress":
            reg.status = "payment_failed"
            reg.hold_expires_at = None
            db.flush()
            if event:
                offer_seat_to_next_waitlisted(db, event)
                notify_event_hosts(
                    db,
                    event,
                    "on_failed_payment",
                    title=f"Payment failed — {event.title}",
                    body=f"A payment failed ({reason}); the seat was immediately released.",
                )
    return {"payment_status": "failed", "seat_released": True}
