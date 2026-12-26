"""
Background Job Worker for CampusLine.
Processes:
1. 10-minute payment seat hold expirations -> frees seats & promotes waitlist
2. Waitlist offer timeouts -> cascades seat offer to the next student in line
3. Incomplete team deadline enforcement
4. Calendar event & deadline reminders (24h, 1h, reg_close_at)
5. Graduated student account disablement & club role removal
"""

import logging
import time
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal
from app.core.deps import notify_user
from app.core.security import utcnow
from app.models.events import Event, Payment, Registration, Team, TeamMember, WaitlistEntry
from app.models.safety import NotificationPreference, SentReminder
from app.services.graduation import run_graduation_sweep
from app.services.seat_engine import process_refund_for_payment, sweep_expired_holds_and_offers_for_event

logging.basicConfig(level=logging.INFO, format="%(asctime)s [worker] %(levelname)s %(message)s")
logger = logging.getLogger("campusline.worker")


def process_incomplete_teams(db: Session) -> int:
    now = utcnow()
    events = db.scalars(
        select(Event).where(
            Event.participation_type == "team",
            Event.status == "published",
            Event.team_incomplete_deadline_at.is_not(None),
            Event.team_incomplete_deadline_at <= now,
        )
    ).all()
    handled = 0
    for ev in events:
        teams = db.scalars(
            select(Team).where(Team.event_id == ev.id, Team.status == "forming").with_for_update()
        ).all()
        for team in teams:
            members = db.scalars(
                select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
            ).all()
            if len(members) >= ev.team_min_size:
                continue
            if ev.team_incomplete_policy == "auto_cancel_refund":
                team.status = "cancelled"
                team.is_listed_for_teammates = False
                regs = db.scalars(
                    select(Registration).where(
                        Registration.team_id == team.id, Registration.status.in_(("confirmed", "payment_in_progress"))
                    )
                ).all()
                for reg in regs:
                    pay = db.scalar(select(Payment).where(Payment.registration_id == reg.id, Payment.status == "captured"))
                    if pay:
                        process_refund_for_payment(db, pay, reason="Incomplete team auto-cancelled past deadline")
                        reg.status = "refunded"
                    else:
                        reg.status = "cancelled"
                for m in members:
                    notify_user(
                        db,
                        user_id=m.user_id,
                        category="team_cancelled",
                        title=f"Incomplete Team Cancelled — {ev.title}",
                        body=f"Team '{team.name}' did not reach minimum size ({ev.team_min_size}) by deadline and was cancelled.",
                        critical_email=True,
                    )
                handled += 1
    return handled


def process_reminders(db: Session) -> int:
    now = utcnow()
    sent_count = 0
    upcoming_events = db.scalars(
        select(Event).where(
            Event.status == "published",
            Event.start_at > now,
            Event.start_at <= now + timedelta(hours=25),
        )
    ).all()

    for ev in upcoming_events:
        hours_left = (ev.start_at - now).total_seconds() / 3600.0
        reminder_key = None
        if 0 < hours_left <= 1.25:
            reminder_key = "1h_before"
        elif 23.0 <= hours_left <= 24.5:
            reminder_key = "24h_before"
        if not reminder_key:
            continue

        regs = db.scalars(
            select(Registration).where(
                Registration.event_id == ev.id, Registration.status == "confirmed", Registration.user_id.is_not(None)
            )
        ).all()
        for r in regs:
            pref = db.get(NotificationPreference, r.user_id)
            if reminder_key == "24h_before" and pref and not pref.reminder_24h:
                continue
            if reminder_key == "1h_before" and pref and not pref.reminder_1h:
                continue
            if db.get(SentReminder, (r.user_id, ev.id, reminder_key)):
                continue
            db.add(SentReminder(user_id=r.user_id, event_id=ev.id, reminder_key=reminder_key))
            notify_user(
                db,
                user_id=r.user_id,
                category="event_reminder",
                title=f"Reminder: {ev.title} starts soon!",
                body=f"{ev.title} at {ev.venue} starts in about {'1 hour' if reminder_key == '1h_before' else '24 hours'}.",
                data={"event_id": ev.id},
            )
            sent_count += 1
    return sent_count


def run_worker_tick(db: Session) -> dict:
    """Single deterministic worker sweep — called both by the background runner and automated tests."""
    now = utcnow()
    # Find all events that have expired seat holds OR expired waitlist offers
    event_ids_holds = set(
        db.scalars(
            select(Registration.event_id).where(
                Registration.status == "payment_in_progress", Registration.hold_expires_at <= now
            )
        ).all()
    )
    event_ids_wl = set(
        db.scalars(
            select(WaitlistEntry.event_id).where(
                WaitlistEntry.status == "offered", WaitlistEntry.offer_expires_at <= now
            )
        ).all()
    )
    affected_ids = sorted(event_ids_holds | event_ids_wl)

    total_expired_holds = 0
    total_expired_offers = 0
    total_promoted = 0

    for eid in affected_ids:
        ev = db.scalar(select(Event).where(Event.id == eid).with_for_update())
        if not ev:
            continue
        res = sweep_expired_holds_and_offers_for_event(db, ev)
        total_expired_holds += res["expired_holds"]
        total_expired_offers += res["expired_offers"]
        total_promoted += res["promoted_waitlist"]

    teams_handled = process_incomplete_teams(db)
    reminders_sent = process_reminders(db)
    db.commit()

    grad = run_graduation_sweep(db)
    return {
        "expired_holds": total_expired_holds,
        "expired_offers": total_expired_offers,
        "promoted_waitlist": total_promoted,
        "incomplete_teams_handled": teams_handled,
        "reminders_sent": reminders_sent,
        "graduated_disabled": grad["disabled_count"],
    }


def main() -> None:
    logger.info("CampusLine background worker started (interval=%ss)", settings.WORKER_POLL_INTERVAL_SECONDS)
    while True:
        db = SessionLocal()
        try:
            summary = run_worker_tick(db)
            if any(summary.values()):
                logger.info("Worker tick summary: %s", summary)
        except Exception as exc:
            logger.exception("Worker tick error: %s", exc)
            db.rollback()
        finally:
            db.close()
        time.sleep(settings.WORKER_POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    main()
