from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import notify_user, require_faculty, require_student, require_verified_college_user
from app.core.security import sign_qr_ticket, utcnow
from app.models.accounts import User
from app.models.clubs import Club
from app.models.events import Event, Payment, Registration
from app.models.fests import Fest, FestClubPermission, FestHandover, FestPass, FestPassPurchase, FestRole
from app.services.seat_engine import (
    compute_seat_stats,
    create_razorpay_order,
    issue_ticket_qr,
    sweep_expired_holds_and_offers_for_event,
)

router = APIRouter(prefix="/api/fests", tags=["fests"])


def _get_fest_or_404(db: Session, fest_id: str, college_id: str) -> Fest:
    fest = db.scalar(select(Fest).where(Fest.id == fest_id, Fest.college_id == college_id))
    if not fest:
        raise HTTPException(status_code=404, detail="Fest not found")
    return fest


def _get_fest_role(db: Session, fest_id: str, user_id: str) -> FestRole | None:
    return db.scalar(
        select(FestRole).where(FestRole.fest_id == fest_id, FestRole.user_id == user_id, FestRole.status == "active")
    )


def _require_fest_coord(db: Session, fest_id: str, user: User) -> FestRole:
    r = _get_fest_role(db, fest_id, user.id)
    if not r or r.role not in ("faculty_coordinator", "student_coordinator"):
        raise HTTPException(status_code=403, detail="Fest coordinator permission required")
    return r


def _require_fest_fac_coord(db: Session, fest_id: str, user: User) -> FestRole:
    r = _get_fest_role(db, fest_id, user.id)
    if not r or r.role != "faculty_coordinator":
        raise HTTPException(status_code=403, detail="Fest faculty coordinator permission required")
    return r


class FestCreate(BaseModel):
    name: str = Field(min_length=2, max_length=180)
    tagline: str | None = Field(default=None, max_length=240)
    description: str = Field(default="", max_length=4000)
    start_at: datetime
    end_at: datetime
    od_mode: Literal["per_day", "per_sub_event"] = "per_sub_event"
    max_total_sub_events: int = Field(default=25, ge=1, le=200)


class FestRoleAssign(BaseModel):
    user_id: str
    role: Literal["faculty_coordinator", "advisor", "student_coordinator"]
    custom_title: str | None = None


class FestHandoverCreate(BaseModel):
    to_user_id: str


class FestHandoverRespond(BaseModel):
    decision: Literal["accepted", "declined"]


class FestClubPermRequest(BaseModel):
    club_id: str
    max_sub_events: int = Field(default=3, ge=1, le=50)


class FestPassCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str | None = None
    pass_type: Literal["all_access", "fixed_tier", "choose_any_n"]
    max_choices: int | None = Field(default=None, ge=1, le=50)
    included_event_ids: list[str] = Field(default_factory=list)
    fee_paise: int = Field(default=0, ge=0)
    total_quantity: int = Field(default=200, ge=1, le=50000)


class SelectPassEventsRequest(BaseModel):
    event_ids: list[str] = Field(min_length=1)


@router.get("")
def list_fests(
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fests = db.scalars(
        select(Fest).where(Fest.college_id == user.college_id).order_by(Fest.start_at.asc())
    ).all()
    my_roles = {
        r.fest_id: r.role
        for r in db.scalars(select(FestRole).where(FestRole.user_id == user.id, FestRole.status == "active")).all()
    }
    return [
        {
            "id": f.id,
            "name": f.name,
            "tagline": f.tagline,
            "description": f.description,
            "start_at": f.start_at.isoformat(),
            "end_at": f.end_at.isoformat(),
            "od_mode": f.od_mode,
            "max_total_sub_events": f.max_total_sub_events,
            "status": f.status,
            "my_role": my_roles.get(f.id),
        }
        for f in fests
    ]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_fest(
    payload: FestCreate,
    user: User = Depends(require_faculty),
    db: Session = Depends(get_db),
):
    if payload.end_at <= payload.start_at:
        raise HTTPException(status_code=422, detail="Fest end_at must be after start_at")
    fest = Fest(
        college_id=user.college_id,
        name=payload.name.strip(),
        tagline=payload.tagline,
        description=payload.description,
        start_at=payload.start_at,
        end_at=payload.end_at,
        od_mode=payload.od_mode,
        max_total_sub_events=payload.max_total_sub_events,
        status="published",
        created_by=user.id,
    )
    db.add(fest)
    db.flush()
    db.add(FestRole(fest_id=fest.id, user_id=user.id, role="faculty_coordinator", custom_title="Fest Faculty Coordinator"))
    db.commit()
    return {"id": fest.id, "name": fest.name, "od_mode": fest.od_mode, "my_role": "faculty_coordinator"}


@router.get("/{fest_id}")
def get_fest_detail(
    fest_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    my_r = _get_fest_role(db, fest.id, user.id)
    perms = db.scalars(select(FestClubPermission).where(FestClubPermission.fest_id == fest.id)).all()
    club_ids = {p.club_id for p in perms}
    clubs = {c.id: c.name for c in db.scalars(select(Club).where(Club.id.in_(club_ids))).all()} if club_ids else {}

    sub_events = db.scalars(
        select(Event).where(Event.fest_id == fest.id, Event.status != "draft").order_by(Event.start_at.asc())
    ).all()
    passes = db.scalars(select(FestPass).where(FestPass.fest_id == fest.id).order_by(FestPass.fee_paise.asc())).all()
    my_purchases = db.scalars(
        select(FestPassPurchase).where(
            FestPassPurchase.fest_id == fest.id,
            FestPassPurchase.user_id == user.id,
            FestPassPurchase.status.in_(("confirmed", "payment_in_progress")),
        )
    ).all()

    return {
        "id": fest.id,
        "name": fest.name,
        "tagline": fest.tagline,
        "description": fest.description,
        "start_at": fest.start_at.isoformat(),
        "end_at": fest.end_at.isoformat(),
        "od_mode": fest.od_mode,
        "max_total_sub_events": fest.max_total_sub_events,
        "status": fest.status,
        "my_role": my_r.role if my_r else None,
        "club_permissions": [
            {"club_id": p.club_id, "club_name": clubs.get(p.club_id, ""), "max_sub_events": p.max_sub_events}
            for p in perms
        ],
        "sub_events": [
            {
                "id": e.id,
                "club_id": e.club_id,
                "title": e.title,
                "start_at": e.start_at.isoformat(),
                "end_at": e.end_at.isoformat(),
                "venue": e.venue,
                "tags": e.tags,
                "seats": compute_seat_stats(db, e),
            }
            for e in sub_events
        ],
        "passes": [
            {
                "id": p.id,
                "name": p.name,
                "description": p.description,
                "pass_type": p.pass_type,
                "max_choices": p.max_choices,
                "included_event_ids": p.included_event_ids,
                "fee_paise": p.fee_paise,
                "total_quantity": p.total_quantity,
                "sold_count": p.sold_count,
                "remaining": max(0, p.total_quantity - p.sold_count),
            }
            for p in passes
        ],
        "my_pass_purchases": [
            {
                "id": pp.id,
                "fest_pass_id": pp.fest_pass_id,
                "status": pp.status,
                "selected_event_ids": pp.selected_event_ids,
                "qr_code_payload": pp.qr_code_payload,
            }
            for pp in my_purchases
        ],
    }


@router.post("/{fest_id}/roles")
def assign_fest_role(
    fest_id: str,
    payload: FestRoleAssign,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    _require_fest_fac_coord(db, fest.id, user)
    target = db.scalar(select(User).where(User.id == payload.user_id, User.college_id == user.college_id))
    if not target:
        raise HTTPException(status_code=404, detail="User not found in college")
    if payload.role in ("faculty_coordinator", "advisor") and target.role != "faculty_management":
        raise HTTPException(status_code=400, detail="Faculty coordinator/advisor requires a faculty/management account")
    existing = db.scalar(select(FestRole).where(FestRole.fest_id == fest.id, FestRole.user_id == target.id))
    if existing:
        existing.role = payload.role
        existing.custom_title = payload.custom_title
        existing.status = "active"
    else:
        db.add(FestRole(fest_id=fest.id, user_id=target.id, role=payload.role, custom_title=payload.custom_title))
    db.commit()
    return {"fest_id": fest.id, "user_id": target.id, "role": payload.role}


@router.post("/{fest_id}/leave")
def leave_fest(
    fest_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    my_r = _get_fest_role(db, fest.id, user.id)
    if not my_r:
        raise HTTPException(status_code=400, detail="Not part of fest team")
    if my_r.role == "faculty_coordinator":
        db.scalar(select(Fest).where(Fest.id == fest.id).with_for_update())
        fac_coords = db.scalars(
            select(FestRole).where(FestRole.fest_id == fest.id, FestRole.role == "faculty_coordinator", FestRole.status == "active")
        ).all()
        if len(fac_coords) <= 1:
            raise HTTPException(status_code=409, detail="The only fest faculty coordinator cannot leave without an accepted handover.")
    my_r.status = "removed"
    db.commit()
    return {"message": "Left fest team"}


@router.post("/{fest_id}/handover", status_code=201)
def create_fest_handover(
    fest_id: str,
    payload: FestHandoverCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    _require_fest_fac_coord(db, fest.id, user)
    recipient = db.scalar(
        select(User).where(User.id == payload.to_user_id, User.college_id == user.college_id, User.role == "faculty_management")
    )
    if not recipient:
        raise HTTPException(status_code=404, detail="Recipient faculty not found")
    h = FestHandover(fest_id=fest.id, from_user_id=user.id, to_user_id=recipient.id, status="pending")
    db.add(h)
    db.commit()
    return {"id": h.id, "status": h.status}


@router.post("/{fest_id}/handover/{handover_id}/respond")
def respond_fest_handover(
    fest_id: str,
    handover_id: str,
    payload: FestHandoverRespond,
    user: User = Depends(require_faculty),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    h = db.scalar(
        select(FestHandover).where(FestHandover.id == handover_id, FestHandover.fest_id == fest.id, FestHandover.to_user_id == user.id)
    )
    if not h or h.status != "pending":
        raise HTTPException(status_code=404, detail="Handover not found")
    h.status = payload.decision
    h.responded_at = utcnow()
    if payload.decision == "accepted":
        ex = db.scalar(select(FestRole).where(FestRole.fest_id == fest.id, FestRole.user_id == user.id))
        if ex:
            ex.role = "faculty_coordinator"
            ex.status = "active"
        else:
            db.add(FestRole(fest_id=fest.id, user_id=user.id, role="faculty_coordinator"))
        old = _get_fest_role(db, fest.id, h.from_user_id)
        if old:
            old.status = "removed"
    db.commit()
    return {"id": h.id, "status": h.status}


@router.post("/{fest_id}/club-permissions", status_code=201)
def grant_fest_club_permission(
    fest_id: str,
    payload: FestClubPermRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    _require_fest_coord(db, fest.id, user)
    club = db.scalar(select(Club).where(Club.id == payload.club_id, Club.college_id == user.college_id))
    if not club:
        raise HTTPException(status_code=404, detail="Club not found in college")

    existing = db.scalar(
        select(FestClubPermission).where(FestClubPermission.fest_id == fest.id, FestClubPermission.club_id == club.id)
    )
    if existing:
        existing.max_sub_events = payload.max_sub_events
    else:
        db.add(FestClubPermission(fest_id=fest.id, club_id=club.id, max_sub_events=payload.max_sub_events, granted_by=user.id))
    db.commit()
    return {"fest_id": fest.id, "club_id": club.id, "max_sub_events": payload.max_sub_events}


@router.post("/{fest_id}/passes", status_code=201)
def create_fest_pass(
    fest_id: str,
    payload: FestPassCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    _require_fest_coord(db, fest.id, user)
    if payload.pass_type == "choose_any_n" and not payload.max_choices:
        raise HTTPException(status_code=422, detail="choose_any_n pass requires max_choices")

    fp = FestPass(
        fest_id=fest.id,
        name=payload.name.strip(),
        description=payload.description,
        pass_type=payload.pass_type,
        max_choices=payload.max_choices,
        included_event_ids=payload.included_event_ids,
        fee_paise=payload.fee_paise,
        total_quantity=payload.total_quantity,
    )
    db.add(fp)
    db.commit()
    return {"id": fp.id, "name": fp.name, "pass_type": fp.pass_type, "fee_paise": fp.fee_paise}


@router.post("/{fest_id}/passes/{pass_id}/purchase", status_code=201)
def purchase_fest_pass(
    fest_id: str,
    pass_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    fest = _get_fest_or_404(db, fest_id, user.college_id)
    fpass = db.scalar(select(FestPass).where(FestPass.id == pass_id, FestPass.fest_id == fest.id).with_for_update())
    if not fpass:
        raise HTTPException(status_code=404, detail="Fest pass not found")
    if fpass.sold_count >= fpass.total_quantity:
        raise HTTPException(status_code=409, detail="This pass tier is sold out")

    if fpass.fee_paise == 0:
        fpass.sold_count += 1
        pp = FestPassPurchase(
            fest_pass_id=fpass.id,
            fest_id=fest.id,
            college_id=user.college_id,
            user_id=user.id,
            status="confirmed",
        )
        db.add(pp)
        db.flush()
        qr, sig = sign_qr_ticket(
            registration_id=pp.id,
            event_id=fest.id,
            user_id=user.id,
            college_id=user.college_id,
            verification_id=None,
            ticket_kind="fest_pass",
        )
        pp.qr_code_payload = qr
        pp.qr_signature = sig
        db.commit()
        return {"confirmed": True, "payment_required": False, "purchase_id": pp.id, "qr_code_payload": qr}

    pp = FestPassPurchase(
        fest_pass_id=fpass.id,
        fest_id=fest.id,
        college_id=user.college_id,
        user_id=user.id,
        status="payment_in_progress",
    )
    db.add(pp)
    db.flush()
    provider, order_id = create_razorpay_order(amount_paise=fpass.fee_paise, receipt=f"pass_{pp.id[:18]}")
    payment = Payment(
        college_id=user.college_id,
        fest_pass_purchase_id=pp.id,
        user_id=user.id,
        provider=provider,
        provider_order_id=order_id,
        amount_paise=fpass.fee_paise,
        status="created",
        payee_snapshot={"payee_name": fest.name, "payee_details": "Fest Treasury"},
    )
    db.add(payment)
    db.commit()
    return {
        "confirmed": False,
        "payment_required": True,
        "purchase_id": pp.id,
        "payment": {
            "id": payment.id,
            "provider": provider,
            "order_id": order_id,
            "amount_paise": fpass.fee_paise,
            "currency": "INR",
            "razorpay_key_id": settings.RAZORPAY_KEY_ID or "rzp_test_campusline_sim",
            "event_title": f"{fest.name} — {fpass.name}",
        },
    }


@router.post("/pass-purchases/{purchase_id}/select-events")
def select_fest_pass_sub_events(
    purchase_id: str,
    payload: SelectPassEventsRequest,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    """
    Allows a confirmed Fest Pass holder to claim sub-events:
    - Prevents exceeding pass tier limit (choose_any_n) or picking non-included events (fixed_tier).
    - Prevents overbooking any sub-event (locks each event row FOR UPDATE).
    - Detects and returns clear time-clash warnings between overlapping sub-events!
    """
    pp = db.scalar(
        select(FestPassPurchase)
        .where(FestPassPurchase.id == purchase_id, FestPassPurchase.user_id == user.id, FestPassPurchase.status == "confirmed")
        .with_for_update()
    )
    if not pp:
        raise HTTPException(status_code=404, detail="Confirmed fest pass not found")
    fpass = db.get(FestPass, pp.fest_pass_id)

    requested_ids = list(dict.fromkeys(payload.event_ids))
    already_selected = list(pp.selected_event_ids or [])
    new_ids = [eid for eid in requested_ids if eid not in already_selected]
    combined_ids = already_selected + new_ids

    if fpass.pass_type == "choose_any_n" and fpass.max_choices is not None:
        if len(combined_ids) > fpass.max_choices:
            raise HTTPException(
                status_code=400,
                detail=f"Pass '{fpass.name}' allows at most {fpass.max_choices} sub-events (you tried to select {len(combined_ids)}).",
            )
    if fpass.pass_type == "fixed_tier" and fpass.included_event_ids:
        invalid = [eid for eid in new_ids if eid not in fpass.included_event_ids]
        if invalid:
            raise HTTPException(status_code=403, detail="One or more selected sub-events are not included in your pass tier.")

    # Lock sub-events in sorted ID order to prevent deadlocks
    locked_events: list[Event] = []
    for eid in sorted(new_ids):
        ev = db.scalar(select(Event).where(Event.id == eid, Event.fest_id == pp.fest_id, Event.status == "published").with_for_update())
        if not ev:
            raise HTTPException(status_code=404, detail=f"Sub-event {eid} not found in this fest")
        sweep_expired_holds_and_offers_for_event(db, ev)
        stats = compute_seat_stats(db, ev)
        if stats["available_seats"] <= 0:
            raise HTTPException(status_code=409, detail=f"Sub-event '{ev.title}' is full and cannot be overbooked.")
        locked_events.append(ev)

    # Check time clashes across ALL combined sub-events
    all_events = db.scalars(select(Event).where(Event.id.in_(combined_ids))).all() if combined_ids else []
    clashes = []
    for i in range(len(all_events)):
        for j in range(i + 1, len(all_events)):
            a, b = all_events[i], all_events[j]
            if a.start_at < b.end_at and b.start_at < a.end_at:
                clashes.append(
                    {
                        "event_a_id": a.id,
                        "event_a_title": a.title,
                        "event_b_id": b.id,
                        "event_b_title": b.title,
                        "message": f"Time clash: '{a.title}' overlaps with '{b.title}'",
                    }
                )

    created_regs = []
    for ev in locked_events:
        existing = db.scalar(
            select(Registration).where(
                Registration.event_id == ev.id, Registration.user_id == user.id, Registration.status == "confirmed"
            )
        )
        if existing:
            continue
        reg = Registration(
            event_id=ev.id,
            college_id=user.college_id,
            user_id=user.id,
            fest_pass_purchase_id=pp.id,
            source="fest_pass",
            status="confirmed",
            seat_units=1,
            accepted_terms_snapshot={"source": "fest_pass", "pass_name": fpass.name},
        )
        db.add(reg)
        db.flush()
        issue_ticket_qr(db, reg, ev)
        created_regs.append(reg.id)

    pp.selected_event_ids = combined_ids
    db.commit()
    return {
        "purchase_id": pp.id,
        "selected_event_ids": combined_ids,
        "created_registration_ids": created_regs,
        "time_clashes": clashes,
    }
