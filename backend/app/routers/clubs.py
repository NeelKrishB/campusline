import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.deps import (
    log_audit,
    notify_user,
    require_faculty,
    require_student,
    require_verified_college_user,
)
from app.core.security import utcnow
from app.models.accounts import User
from app.models.clubs import Club, ClubApplication, ClubHandover, ClubMembership, ClubVisit

router = APIRouter(prefix="/api/clubs", tags=["clubs"])


def _slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s or "club"


def get_club_same_college_or_404(db: Session, club_id: str, college_id: str) -> Club:
    club = db.scalar(select(Club).where(Club.id == club_id, Club.college_id == college_id))
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")
    return club


def get_active_membership(db: Session, club_id: str, user_id: str) -> ClubMembership | None:
    return db.scalar(
        select(ClubMembership).where(
            ClubMembership.club_id == club_id,
            ClubMembership.user_id == user_id,
            ClubMembership.status == "active",
        )
    )


def require_club_coordinator(db: Session, club_id: str, user: User) -> ClubMembership:
    m = get_active_membership(db, club_id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator"):
        raise HTTPException(status_code=403, detail="Club coordinator access required")
    return m


def require_faculty_coordinator(db: Session, club_id: str, user: User) -> ClubMembership:
    m = get_active_membership(db, club_id, user.id)
    if not m or m.role != "faculty_coordinator":
        raise HTTPException(status_code=403, detail="Faculty coordinator access required")
    return m


class ClubCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    tagline: str | None = Field(default=None, max_length=240)
    description: str = Field(default="", max_length=3000)
    category: str = Field(default="Tech", max_length=64)
    accent_color: str = Field(default="#D97706", max_length=24)
    join_mode: Literal["open", "application"] = "open"
    application_form_schema: list[dict] = Field(default_factory=list)


class ClubUpdate(BaseModel):
    name: str | None = None
    tagline: str | None = None
    description: str | None = None
    category: str | None = None
    accent_color: str | None = None
    join_mode: Literal["open", "application"] | None = None
    application_form_schema: list[dict] | None = None


class ClubPaymentToggle(BaseModel):
    payments_disabled: bool


class ClubApplyRequest(BaseModel):
    answers: dict = Field(default_factory=dict)


class ApplicationDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str | None = None


class AssignRoleRequest(BaseModel):
    user_id: str
    role: Literal["faculty_coordinator", "advisor", "student_coordinator", "member"]
    custom_title: str | None = Field(default=None, max_length=100)


class HandoverCreateRequest(BaseModel):
    to_user_id: str


class HandoverRespondRequest(BaseModel):
    decision: Literal["accepted", "declined"]


@router.get("")
def list_clubs(
    q: str = Query(default=""),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    stmt = select(Club).where(Club.college_id == user.college_id)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where((Club.name.ilike(like)) | (Club.tagline.ilike(like)) | (Club.category.ilike(like)))
    clubs = db.scalars(stmt).all()

    club_ids = [c.id for c in clubs]
    visits = {
        v.club_id: v.last_visited_at
        for v in db.scalars(select(ClubVisit).where(ClubVisit.user_id == user.id)).all()
    }
    my_memberships = {
        m.club_id: m
        for m in db.scalars(
            select(ClubMembership).where(ClubMembership.user_id == user.id, ClubMembership.status == "active")
        ).all()
    }
    my_pending_apps = {
        a.club_id: a.status
        for a in db.scalars(
            select(ClubApplication).where(ClubApplication.user_id == user.id, ClubApplication.status == "pending")
        ).all()
    }
    member_counts = dict(
        db.execute(
            select(ClubMembership.club_id, func.count(ClubMembership.id))
            .where(ClubMembership.club_id.in_(club_ids), ClubMembership.status == "active")
            .group_by(ClubMembership.club_id)
        ).all()
    ) if club_ids else {}

    result = []
    for c in clubs:
        m = my_memberships.get(c.id)
        v_at = visits.get(c.id)
        result.append(
            {
                "id": c.id,
                "name": c.name,
                "slug": c.slug,
                "tagline": c.tagline,
                "description": c.description,
                "category": c.category,
                "accent_color": c.accent_color,
                "join_mode": c.join_mode,
                "application_form_schema": c.application_form_schema,
                "payments_disabled": c.payments_disabled,
                "member_count": member_counts.get(c.id, 0),
                "my_role": m.role if m else None,
                "my_custom_title": m.custom_title if m else None,
                "my_application_status": my_pending_apps.get(c.id),
                "last_visited_at": v_at.isoformat() if v_at else None,
                "created_at": c.created_at.isoformat(),
            }
        )

    # Recently visited clubs sit on top, then newest/alphabetical
    result.sort(key=lambda x: (x["last_visited_at"] is None, -(visits[x["id"]].timestamp()) if x["id"] in visits else 0, x["name"].lower()))
    return result


@router.post("", status_code=status.HTTP_201_CREATED)
def create_club(
    payload: ClubCreate,
    user: User = Depends(require_faculty),
    db: Session = Depends(get_db),
):
    base_slug = _slugify(payload.name)
    slug = base_slug
    counter = 2
    while db.scalar(select(Club).where(Club.college_id == user.college_id, Club.slug == slug)):
        slug = f"{base_slug}-{counter}"
        counter += 1

    club = Club(
        college_id=user.college_id,
        name=payload.name.strip(),
        slug=slug,
        tagline=payload.tagline,
        description=payload.description,
        category=payload.category,
        accent_color=payload.accent_color,
        join_mode=payload.join_mode,
        application_form_schema=payload.application_form_schema,
        created_by=user.id,
    )
    db.add(club)
    db.flush()

    db.add(
        ClubMembership(
            club_id=club.id,
            user_id=user.id,
            role="faculty_coordinator",
            custom_title="Faculty Coordinator",
            status="active",
        )
    )
    log_audit(db, actor_user_id=user.id, action="club_created", target_type="club", target_id=club.id)
    db.commit()
    return {
        "id": club.id,
        "name": club.name,
        "slug": club.slug,
        "join_mode": club.join_mode,
        "my_role": "faculty_coordinator",
    }


@router.post("/{club_id}/visit")
def record_club_visit(
    club_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    get_club_same_college_or_404(db, club_id, user.college_id)
    visit = db.get(ClubVisit, (user.id, club_id))
    if visit:
        visit.last_visited_at = utcnow()
    else:
        db.add(ClubVisit(user_id=user.id, club_id=club_id, last_visited_at=utcnow()))
    db.commit()
    return {"ok": True}


@router.get("/{club_id}")
def get_club_detail(
    club_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    my_m = get_active_membership(db, club.id, user.id)
    member_count = db.scalar(
        select(func.count(ClubMembership.id)).where(ClubMembership.club_id == club.id, ClubMembership.status == "active")
    )
    my_app = db.scalar(
        select(ClubApplication)
        .where(ClubApplication.club_id == club.id, ClubApplication.user_id == user.id)
        .order_by(ClubApplication.created_at.desc())
    )

    resp = {
        "id": club.id,
        "name": club.name,
        "slug": club.slug,
        "tagline": club.tagline,
        "description": club.description,
        "category": club.category,
        "accent_color": club.accent_color,
        "join_mode": club.join_mode,
        "application_form_schema": club.application_form_schema,
        "payments_disabled": club.payments_disabled,
        "member_count": member_count,
        "my_role": my_m.role if my_m else None,
        "my_custom_title": my_m.custom_title if my_m else None,
        "my_application": (
            {"id": my_app.id, "status": my_app.status, "review_note": my_app.review_note}
            if my_app
            else None
        ),
    }

    # Private club details (full member roster, pending applications, handovers) ONLY visible to roles in THIS club
    if my_m is not None:
        memberships = db.scalars(
            select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.status == "active")
        ).all()
        uids = [m.user_id for m in memberships]
        users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}
        resp["members"] = [
            {
                "user_id": m.user_id,
                "name": users[m.user_id].name if m.user_id in users else "",
                "email": users[m.user_id].email if m.user_id in users else "",
                "account_role": users[m.user_id].role if m.user_id in users else "",
                "role": m.role,
                "custom_title": m.custom_title,
                "joined_at": m.joined_at.isoformat(),
            }
            for m in memberships
        ]
        if my_m.role in ("faculty_coordinator", "student_coordinator", "advisor"):
            resp["pending_applications_count"] = db.scalar(
                select(func.count(ClubApplication.id)).where(
                    ClubApplication.club_id == club.id, ClubApplication.status == "pending"
                )
            )
            handovers = db.scalars(
                select(ClubHandover).where(ClubHandover.club_id == club.id, ClubHandover.status == "pending")
            ).all()
            resp["pending_handovers"] = [
                {
                    "id": h.id,
                    "from_user_id": h.from_user_id,
                    "to_user_id": h.to_user_id,
                    "status": h.status,
                    "created_at": h.created_at.isoformat(),
                }
                for h in handovers
            ]

    return resp


@router.patch("/{club_id}")
def update_club(
    club_id: str,
    payload: ClubUpdate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_club_coordinator(db, club.id, user)
    for field, val in payload.model_dump(exclude_none=True).items():
        setattr(club, field, val)
    db.commit()
    return {"id": club.id, "name": club.name, "join_mode": club.join_mode, "payments_disabled": club.payments_disabled}


@router.patch("/{club_id}/payments")
def toggle_club_payments(
    club_id: str,
    payload: ClubPaymentToggle,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Only faculty coordinators of the club can disable/enable club-wide payments."""
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_faculty_coordinator(db, club.id, user)
    club.payments_disabled = payload.payments_disabled
    log_audit(
        db,
        actor_user_id=user.id,
        action="club_payments_toggled",
        target_type="club",
        target_id=club.id,
        metadata={"payments_disabled": payload.payments_disabled},
    )
    db.commit()
    return {"club_id": club.id, "payments_disabled": club.payments_disabled}


@router.post("/{club_id}/join")
def join_open_club(
    club_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    if club.join_mode != "open":
        raise HTTPException(status_code=400, detail="This club requires a membership application.")

    existing = db.scalar(select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == user.id))
    if existing:
        if existing.status == "active":
            return {"message": "Already a member", "role": existing.role}
        existing.status = "active"
        existing.role = "member"
        existing.custom_title = None
    else:
        db.add(ClubMembership(club_id=club.id, user_id=user.id, role="member", status="active"))
    db.commit()
    return {"message": f"Joined {club.name}", "role": "member"}


@router.post("/{club_id}/apply", status_code=201)
def apply_to_club(
    club_id: str,
    payload: ClubApplyRequest,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    if get_active_membership(db, club.id, user.id):
        raise HTTPException(status_code=409, detail="You are already a member of this club")

    pending = db.scalar(
        select(ClubApplication).where(
            ClubApplication.club_id == club.id,
            ClubApplication.user_id == user.id,
            ClubApplication.status == "pending",
        )
    )
    if pending:
        raise HTTPException(status_code=409, detail="You already have a pending application")

    app_row = ClubApplication(club_id=club.id, user_id=user.id, answers=payload.answers, status="pending")
    db.add(app_row)
    db.flush()

    coords = db.scalars(
        select(ClubMembership).where(
            ClubMembership.club_id == club.id,
            ClubMembership.status == "active",
            ClubMembership.role.in_(("faculty_coordinator", "student_coordinator")),
        )
    ).all()
    for c in coords:
        notify_user(
            db,
            user_id=c.user_id,
            category="club_application",
            title=f"New application — {club.name}",
            body=f"{user.name} applied to join {club.name}.",
            data={"club_id": club.id, "application_id": app_row.id},
        )
    db.commit()
    return {"id": app_row.id, "status": app_row.status}


@router.get("/{club_id}/applications")
def list_club_applications(
    club_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    m = get_active_membership(db, club.id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
        raise HTTPException(status_code=403, detail="Only club coordinators or advisors of this club can view applications")

    apps = db.scalars(
        select(ClubApplication).where(ClubApplication.club_id == club.id).order_by(ClubApplication.created_at.desc())
    ).all()
    uids = {a.user_id for a in apps}
    users = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(uids))).all()
    } if uids else {}

    return [
        {
            "id": a.id,
            "user_id": a.user_id,
            "applicant_name": users[a.user_id].name if a.user_id in users else "",
            "applicant_email": users[a.user_id].email if a.user_id in users else "",
            "reg_number": users[a.user_id].student_profile.reg_number if a.user_id in users and users[a.user_id].student_profile else None,
            "stream": users[a.user_id].student_profile.stream if a.user_id in users and users[a.user_id].student_profile else None,
            "answers": a.answers,
            "status": a.status,
            "review_note": a.review_note,
            "created_at": a.created_at.isoformat(),
        }
        for a in apps
    ]


@router.post("/{club_id}/applications/{app_id}/decision")
def decide_club_application(
    club_id: str,
    app_id: str,
    payload: ApplicationDecisionRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_club_coordinator(db, club.id, user)  # advisors are view-only -> 403

    app_row = db.scalar(select(ClubApplication).where(ClubApplication.id == app_id, ClubApplication.club_id == club.id))
    if not app_row:
        raise HTTPException(status_code=404, detail="Application not found")
    if app_row.status != "pending":
        raise HTTPException(status_code=400, detail="Application already decided")

    app_row.status = payload.decision
    app_row.reviewed_by = user.id
    app_row.review_note = payload.review_note
    app_row.reviewed_at = utcnow()

    if payload.decision == "approved":
        existing = db.scalar(
            select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == app_row.user_id)
        )
        if existing:
            existing.status = "active"
            existing.role = "member"
        else:
            db.add(ClubMembership(club_id=club.id, user_id=app_row.user_id, role="member", status="active"))

    notify_user(
        db,
        user_id=app_row.user_id,
        category="club_application",
        title=f"Application {payload.decision} — {club.name}",
        body=f"Your membership application for {club.name} was {payload.decision}. {payload.review_note or ''}".strip(),
        data={"club_id": club.id, "decision": payload.decision},
    )
    db.commit()
    return {"id": app_row.id, "status": app_row.status}


@router.post("/{club_id}/roles")
def assign_club_role(
    club_id: str,
    payload: AssignRoleRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Only Faculty Coordinators can appoint/change faculty coordinators, advisors, or student coordinators.
    Student coordinators cannot appoint faculty roles or remove coordinators.
    """
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_faculty_coordinator(db, club.id, user)

    target = db.scalar(select(User).where(User.id == payload.user_id, User.college_id == user.college_id, User.is_disabled.is_(False)))
    if not target:
        raise HTTPException(status_code=404, detail="User not found in your college")

    if payload.role in ("faculty_coordinator", "advisor") and target.role != "faculty_management":
        raise HTTPException(status_code=400, detail="Faculty coordinators and advisors must be faculty/management accounts")
    if payload.role in ("student_coordinator", "member") and target.role != "student":
        raise HTTPException(status_code=400, detail="Student coordinators and members must be student accounts")

    existing = db.scalar(select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == target.id))
    if existing:
        existing.role = payload.role
        existing.custom_title = payload.custom_title
        existing.status = "active"
    else:
        db.add(
            ClubMembership(
                club_id=club.id,
                user_id=target.id,
                role=payload.role,
                custom_title=payload.custom_title,
                status="active",
            )
        )
    notify_user(
        db,
        user_id=target.id,
        category="club_role",
        title=f"New role in {club.name}",
        body=f"You were appointed as {payload.custom_title or payload.role.replace('_', ' ').title()} in {club.name}.",
        data={"club_id": club.id, "role": payload.role},
    )
    db.commit()
    return {"club_id": club.id, "user_id": target.id, "role": payload.role, "custom_title": payload.custom_title}


@router.delete("/{club_id}/roles/{target_user_id}")
def remove_club_member_or_role(
    club_id: str,
    target_user_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    my_m = require_club_coordinator(db, club.id, user)

    target_m = get_active_membership(db, club.id, target_user_id)
    if not target_m:
        raise HTTPException(status_code=404, detail="Active club membership not found")

    # Student coordinators CANNOT remove coordinators or advisors
    if my_m.role == "student_coordinator" and target_m.role != "member":
        raise HTTPException(status_code=403, detail="Student coordinators cannot remove coordinators or advisors")

    # Cannot remove the last faculty coordinator
    if target_m.role == "faculty_coordinator":
        fac_coords = db.scalars(
            select(ClubMembership)
            .where(
                ClubMembership.club_id == club.id,
                ClubMembership.role == "faculty_coordinator",
                ClubMembership.status == "active",
            )
            .with_for_update()
        ).all()
        if len(fac_coords) <= 1:
            raise HTTPException(
                status_code=409,
                detail="Cannot remove the only faculty coordinator. Complete a faculty handover first.",
            )

    target_m.status = "removed"
    db.commit()
    return {"message": "Member removed from club"}


@router.post("/{club_id}/leave")
def leave_club(
    club_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    my_m = get_active_membership(db, club.id, user.id)
    if not my_m:
        raise HTTPException(status_code=400, detail="You are not an active member of this club")

    if my_m.role == "faculty_coordinator":
        # Lock club row to avoid race condition where two last coordinators leave concurrently
        db.scalar(select(Club).where(Club.id == club.id).with_for_update())
        active_fac_coords = db.scalars(
            select(ClubMembership).where(
                ClubMembership.club_id == club.id,
                ClubMembership.role == "faculty_coordinator",
                ClubMembership.status == "active",
            )
        ).all()
        if len(active_fac_coords) <= 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="The only faculty coordinator cannot leave until another faculty or management user accepts a handover.",
            )

    my_m.status = "removed"
    db.commit()
    return {"message": f"You have left {club.name}"}


@router.post("/{club_id}/handover", status_code=201)
def initiate_handover(
    club_id: str,
    payload: HandoverCreateRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_faculty_coordinator(db, club.id, user)

    if payload.to_user_id == user.id:
        raise HTTPException(status_code=400, detail="Cannot hand over to yourself")
    recipient = db.scalar(
        select(User).where(
            User.id == payload.to_user_id,
            User.college_id == user.college_id,
            User.role == "faculty_management",
            User.is_disabled.is_(False),
        )
    )
    if not recipient:
        raise HTTPException(status_code=404, detail="Recipient must be an active faculty/management user of your college")

    handover = ClubHandover(
        club_id=club.id,
        from_user_id=user.id,
        to_user_id=recipient.id,
        status="pending",
    )
    db.add(handover)
    db.flush()
    notify_user(
        db,
        user_id=recipient.id,
        category="club_handover",
        title=f"Faculty Coordinator Handover Request — {club.name}",
        body=f"{user.name} wants to hand over Faculty Coordinator responsibility for {club.name} to you.",
        data={"club_id": club.id, "handover_id": handover.id},
        critical_email=True,
    )
    db.commit()
    return {"id": handover.id, "status": handover.status, "to_user_id": recipient.id}


@router.get("/handovers/incoming")
def list_my_incoming_handovers(
    user: User = Depends(require_faculty),
    db: Session = Depends(get_db),
):
    rows = db.scalars(
        select(ClubHandover).where(ClubHandover.to_user_id == user.id, ClubHandover.status == "pending")
    ).all()
    club_ids = {r.club_id for r in rows}
    from_ids = {r.from_user_id for r in rows}
    clubs = {c.id: c.name for c in db.scalars(select(Club).where(Club.id.in_(club_ids))).all()} if club_ids else {}
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(from_ids))).all()} if from_ids else {}
    return [
        {
            "id": r.id,
            "club_id": r.club_id,
            "club_name": clubs.get(r.club_id, ""),
            "from_user_id": r.from_user_id,
            "from_user_name": users.get(r.from_user_id, ""),
            "status": r.status,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.post("/{club_id}/handover/{handover_id}/respond")
def respond_to_handover(
    club_id: str,
    handover_id: str,
    payload: HandoverRespondRequest,
    user: User = Depends(require_faculty),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    db.scalar(select(Club).where(Club.id == club.id).with_for_update())

    handover = db.scalar(
        select(ClubHandover).where(
            ClubHandover.id == handover_id,
            ClubHandover.club_id == club.id,
            ClubHandover.to_user_id == user.id,
        )
    )
    if not handover or handover.status != "pending":
        raise HTTPException(status_code=404, detail="Pending handover not found")

    handover.status = payload.decision
    handover.responded_at = utcnow()

    if payload.decision == "accepted":
        existing_new = db.scalar(
            select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == user.id)
        )
        if existing_new:
            existing_new.role = "faculty_coordinator"
            existing_new.status = "active"
        else:
            db.add(
                ClubMembership(
                    club_id=club.id,
                    user_id=user.id,
                    role="faculty_coordinator",
                    custom_title="Faculty Coordinator",
                    status="active",
                )
            )
        old_m = get_active_membership(db, club.id, handover.from_user_id)
        if old_m:
            old_m.status = "removed"

    notify_user(
        db,
        user_id=handover.from_user_id,
        category="club_handover",
        title=f"Handover {payload.decision} — {club.name}",
        body=f"{user.name} {payload.decision} your Faculty Coordinator handover for {club.name}.",
        data={"club_id": club.id, "handover_id": handover.id, "status": handover.status},
    )
    db.commit()
    return {"id": handover.id, "status": handover.status}
