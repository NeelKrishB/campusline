from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.deps import get_current_user, require_verified_college_user, serialize_user_summary
from app.models.accounts import User
from app.models.clubs import Club, ClubMembership
from app.models.events import AttendanceRecord, Event, EventBookmark, Registration
from app.models.safety import Notification, NotificationPreference

router = APIRouter(prefix="/api", tags=["calendar-profile-notifications"])


class ProfileUpdateRequest(BaseModel):
    avatar_url: str | None = None
    headline: str | None = Field(default=None, max_length=220)
    bio: str | None = Field(default=None, max_length=2000)
    skills: list[str] | None = None
    certifications: list[dict] | None = None
    experience: list[dict] | None = None
    internships: list[dict] | None = None


class NotificationPrefsUpdate(BaseModel):
    push_enabled: bool = True
    email_critical_enabled: bool = True
    reminder_24h: bool = True
    reminder_1h: bool = True
    deadline_reminders: bool = True
    expo_push_token: str | None = None


@router.get("/calendar")
def get_calendar_feed(
    view: str = Query(default="college", pattern="^(college|personal)$"),
    include_my_clubs: bool = Query(default=False),
    include_bookmarked: bool = Query(default=False),
    tag: str | None = Query(default=None),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Apple Calendar-style feed:
    - College view: all college events + deadlines + host key dates.
    - Personal view: registered events by default, plus toggles for my clubs' events & bookmarked events.
    """
    events = db.scalars(
        select(Event)
        .where(Event.college_id == user.college_id, Event.status.in_(("published", "postponed")))
        .order_by(Event.start_at.asc())
    ).all()
    clubs = {c.id: c for c in db.scalars(select(Club).where(Club.college_id == user.college_id)).all()}
    my_reg_ids = set(
        db.scalars(
            select(Registration.event_id).where(
                Registration.user_id == user.id, Registration.status == "confirmed"
            )
        ).all()
    )
    my_club_ids = set(
        db.scalars(
            select(ClubMembership.club_id).where(
                ClubMembership.user_id == user.id, ClubMembership.status == "active"
            )
        ).all()
    )
    my_bm_ids = set(
        db.scalars(select(EventBookmark.event_id).where(EventBookmark.user_id == user.id)).all()
    )

    items = []
    for ev in events:
        if tag and tag not in (ev.tags or []):
            continue
        is_reg = ev.id in my_reg_ids
        is_club = ev.club_id in my_club_ids
        is_bm = ev.id in my_bm_ids

        if view == "personal":
            include = is_reg or (include_my_clubs and is_club) or (include_bookmarked and is_bm)
            if not include:
                continue

        club = clubs.get(ev.club_id)
        color = club.accent_color if club else "#D97706"
        source_badge = "Registered" if is_reg else ("My Club" if is_club else ("Bookmarked" if is_bm else "College"))

        # Main event entry
        items.append(
            {
                "id": f"ev:{ev.id}",
                "event_id": ev.id,
                "kind": "event",
                "title": ev.title,
                "club_name": club.name if club else "",
                "venue": ev.venue,
                "start_at": ev.start_at.isoformat(),
                "end_at": ev.end_at.isoformat(),
                "color": color,
                "source_badge": source_badge,
                "tags": ev.tags,
            }
        )
        # Registration deadline entry
        items.append(
            {
                "id": f"dl:{ev.id}",
                "event_id": ev.id,
                "kind": "deadline",
                "title": f"Registration closes — {ev.title}",
                "club_name": club.name if club else "",
                "venue": "CampusLine",
                "start_at": ev.reg_close_at.isoformat(),
                "end_at": ev.reg_close_at.isoformat(),
                "color": "#EF4444",
                "source_badge": "Deadline",
                "tags": ev.tags,
            }
        )
        # Host-defined key dates (e.g. Country Matrix Release, Rulebook Release)
        for idx, kd in enumerate(ev.key_dates or []):
            if kd.get("date"):
                items.append(
                    {
                        "id": f"kd:{ev.id}:{idx}",
                        "event_id": ev.id,
                        "kind": "key_date",
                        "title": f"{kd.get('label', 'Key Date')} — {ev.title}",
                        "club_name": club.name if club else "",
                        "venue": kd.get("note", ""),
                        "start_at": kd["date"],
                        "end_at": kd["date"],
                        "color": "#8B5CF6",
                        "source_badge": "Key Date",
                        "tags": ev.tags,
                    }
                )

    items.sort(key=lambda x: x["start_at"])
    return {
        "view": view,
        "college_timezone": user.college.timezone if user.college else "Asia/Kolkata",
        "items": items,
    }


def _enrich_profile(db: Session, target: User) -> dict:
    base = serialize_user_summary(target)
    memberships = db.scalars(
        select(ClubMembership).where(ClubMembership.user_id == target.id, ClubMembership.status == "active")
    ).all()
    club_ids = [m.club_id for m in memberships]
    clubs = {c.id: c.name for c in db.scalars(select(Club).where(Club.id.in_(club_ids))).all()} if club_ids else {}

    regs = db.scalars(
        select(Registration).where(Registration.user_id == target.id, Registration.status == "confirmed")
    ).all()
    ev_ids = [r.event_id for r in regs]
    events = {e.id: e for e in db.scalars(select(Event).where(Event.id.in_(ev_ids))).all()} if ev_ids else {}
    attended_reg_ids = set(
        db.scalars(
            select(AttendanceRecord.registration_id).where(
                AttendanceRecord.user_id == target.id, AttendanceRecord.decision == "accepted"
            )
        ).all()
    )

    base["club_roles"] = [
        {
            "club_id": m.club_id,
            "club_name": clubs.get(m.club_id, ""),
            "role": m.role,
            "custom_title": m.custom_title,
        }
        for m in memberships
    ]
    base["participation"] = [
        {
            "event_id": r.event_id,
            "event_title": events[r.event_id].title,
            "start_at": events[r.event_id].start_at.isoformat(),
            "attended": r.id in attended_reg_ids,
        }
        for r in regs
        if r.event_id in events
    ]
    return base


@router.get("/profiles/me")
def get_my_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _enrich_profile(db, user)


@router.patch("/profiles/me")
def update_my_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.avatar_url is not None:
        user.avatar_url = payload.avatar_url
    if user.student_profile:
        sp = user.student_profile
        if payload.headline is not None:
            sp.headline = payload.headline
        if payload.bio is not None:
            sp.bio = payload.bio
        if payload.skills is not None:
            sp.skills = payload.skills
        if payload.certifications is not None:
            sp.certifications = payload.certifications
        if payload.experience is not None:
            sp.experience = payload.experience
        if payload.internships is not None:
            sp.internships = payload.internships
    elif user.faculty_profile:
        fp = user.faculty_profile
        if payload.headline is not None:
            fp.headline = payload.headline
        if payload.bio is not None:
            fp.bio = payload.bio
    db.commit()
    return _enrich_profile(db, user)


@router.get("/profiles/{user_id}")
def get_user_profile(
    user_id: str,
    viewer: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Strictly same-college LinkedIn-style profile view."""
    target = db.scalar(
        select(User)
        .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
        .where(User.id == user_id, User.college_id == viewer.college_id, User.is_disabled.is_(False))
    )
    if not target:
        raise HTTPException(status_code=404, detail="Profile not found")
    return _enrich_profile(db, target)


@router.get("/notifications")
def list_notifications(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc()).limit(60)
    ).all()
    return [
        {
            "id": n.id,
            "category": n.category,
            "title": n.title,
            "body": n.body,
            "data": n.data,
            "is_read": n.is_read,
            "created_at": n.created_at.isoformat(),
        }
        for n in rows
    ]


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(
    notif_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    n = db.scalar(select(Notification).where(Notification.id == notif_id, Notification.user_id == user.id))
    if n:
        n.is_read = True
        db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user.id, Notification.is_read.is_(False))
    ).all()
    for n in rows:
        n.is_read = True
    db.commit()
    return {"marked": len(rows)}


@router.get("/notifications/preferences")
def get_notification_preferences(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pref = db.get(NotificationPreference, user.id)
    if not pref:
        return NotificationPrefsUpdate().model_dump()
    return {
        "push_enabled": pref.push_enabled,
        "email_critical_enabled": pref.email_critical_enabled,
        "reminder_24h": pref.reminder_24h,
        "reminder_1h": pref.reminder_1h,
        "deadline_reminders": pref.deadline_reminders,
        "expo_push_token": pref.expo_push_token,
    }


@router.put("/notifications/preferences")
def update_notification_preferences(
    payload: NotificationPrefsUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    pref = db.get(NotificationPreference, user.id)
    if not pref:
        pref = NotificationPreference(user_id=user.id, **payload.model_dump())
        db.add(pref)
    else:
        for k, v in payload.model_dump().items():
            setattr(pref, k, v)
    db.commit()
    return payload.model_dump()
