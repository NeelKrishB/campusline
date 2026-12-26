import csv
import io
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from openpyxl import Workbook
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.deps import require_verified_college_user
from app.core.security import utcnow, verify_qr_ticket
from app.models.accounts import College, IdVerification, StudentProfile, User
from app.models.clubs import Club
from app.models.events import AttendanceRecord, Event, Payment, Registration
from app.models.fests import Fest, FestPass, FestPassPurchase
from app.routers.clubs import get_active_membership, require_club_coordinator

router = APIRouter(prefix="/api", tags=["wallet-qr-od"])


def _compute_session_key(db: Session, event: Event, tz_name: str) -> str:
    if event.fest_id:
        fest = db.get(Fest, event.fest_id)
        if fest and fest.od_mode == "per_day":
            try:
                local_dt = utcnow().astimezone(ZoneInfo(tz_name))
            except Exception:
                local_dt = utcnow()
            return f"day:{local_dt.strftime('%Y-%m-%d')}"
        return f"event:{event.id}"
    return "main"


class QRScanPreviewRequest(BaseModel):
    qr_payload: str = Field(min_length=5)
    session_key: str | None = None


class QRScanDecideRequest(BaseModel):
    registration_id: str
    decision: Literal["accepted", "rejected"]
    reject_reason: str | None = Field(default=None, max_length=400)
    scan_method: Literal["qr", "manual"] = "qr"
    session_key: str | None = None


@router.get("/wallet/tickets")
def list_my_wallet_tickets(
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Returns Apple-Wallet-ready event tickets & fest passes (cacheable offline on device)."""
    regs = db.scalars(
        select(Registration)
        .where(Registration.user_id == user.id)
        .order_by(Registration.created_at.desc())
    ).all()
    event_ids = {r.event_id for r in regs}
    events = {e.id: e for e in db.scalars(select(Event).where(Event.id.in_(event_ids))).all()} if event_ids else {}
    club_ids = {e.club_id for e in events.values()}
    clubs = {c.id: c for c in db.scalars(select(Club).where(Club.id.in_(club_ids))).all()} if club_ids else {}

    reg_ids = [r.id for r in regs]
    accepted_att = set(
        db.scalars(
            select(AttendanceRecord.registration_id).where(
                AttendanceRecord.registration_id.in_(reg_ids), AttendanceRecord.decision == "accepted"
            )
        ).all()
    ) if reg_ids else set()
    payments = {
        p.registration_id: p
        for p in db.scalars(select(Payment).where(Payment.registration_id.in_(reg_ids))).all()
    } if reg_ids else {}

    tz = user.college.timezone if user.college else "Asia/Kolkata"
    tickets = []
    for r in regs:
        ev = events.get(r.event_id)
        if not ev:
            continue
        club = clubs.get(ev.club_id)
        pay = payments.get(r.id)
        if r.status == "refunded":
            wallet_status = "refunded"
        elif r.status in ("cancelled", "expired", "payment_failed"):
            wallet_status = "cancelled"
        elif r.id in accepted_att:
            wallet_status = "used"
        elif r.status == "confirmed":
            wallet_status = "valid"
        else:
            wallet_status = "pending_payment"

        tickets.append(
            {
                "ticket_kind": "event",
                "registration_id": r.id,
                "event_id": ev.id,
                "event_title": ev.title,
                "club_name": club.name if club else "",
                "accent_color": club.accent_color if club else "#D97706",
                "venue": ev.venue,
                "start_at": ev.start_at.isoformat(),
                "end_at": ev.end_at.isoformat(),
                "college_timezone": tz,
                "wallet_status": wallet_status,
                "registration_status": r.status,
                "qr_enabled": ev.qr_enabled or ev.od_enabled,
                "od_enabled": ev.od_enabled,
                "qr_code_payload": r.qr_code_payload if wallet_status in ("valid", "used") else None,
                "holder_name": user.name,
                "holder_reg_number": user.student_profile.reg_number if user.student_profile else None,
                "amount_paise": pay.amount_paise if pay else 0,
                "refund_id": pay.refund_id if pay else None,
            }
        )

    # Also include Fest Pass tickets!
    passes_owned = db.scalars(
        select(FestPassPurchase)
        .where(FestPassPurchase.user_id == user.id)
        .order_by(FestPassPurchase.created_at.desc())
    ).all()
    if passes_owned:
        f_ids = {p.fest_id for p in passes_owned}
        fp_ids = {p.fest_pass_id for p in passes_owned}
        fests = {f.id: f for f in db.scalars(select(Fest).where(Fest.id.in_(f_ids))).all()}
        fpasses = {fp.id: fp for fp in db.scalars(select(FestPass).where(FestPass.id.in_(fp_ids))).all()}
        for pp in passes_owned:
            fest = fests.get(pp.fest_id)
            fp = fpasses.get(pp.fest_pass_id)
            if not fest or not fp:
                continue
            tickets.append(
                {
                    "ticket_kind": "fest_pass",
                    "purchase_id": pp.id,
                    "fest_id": fest.id,
                    "event_title": f"{fest.name} — {fp.name}",
                    "club_name": "College Fest Pass",
                    "accent_color": "#7C3AED",
                    "venue": "All Fest Venues",
                    "start_at": fest.start_at.isoformat(),
                    "end_at": fest.end_at.isoformat(),
                    "college_timezone": tz,
                    "wallet_status": "valid" if pp.status == "confirmed" else pp.status,
                    "qr_enabled": True,
                    "od_enabled": True,
                    "qr_code_payload": pp.qr_code_payload if pp.status == "confirmed" else None,
                    "holder_name": user.name,
                    "selected_event_ids": pp.selected_event_ids,
                    "pass_type": fp.pass_type,
                    "max_choices": fp.max_choices,
                }
            )

    return tickets


@router.post("/events/{event_id}/scan/preview")
def preview_qr_scan(
    event_id: str,
    payload: QRScanPreviewRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Validates a fixed signed QR ticket and returns participant profile + encrypted ID card URL on top
    so the coordinator can visually confirm identity before clicking Accept or Reject.
    """
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    tz = user.college.timezone if user.college else "Asia/Kolkata"
    session_key = payload.session_key or _compute_session_key(db, ev, tz)

    decoded = verify_qr_ticket(payload.qr_payload)
    if not decoded:
        return {"scan_status": "invalid_code", "message": "Invalid or tampered QR code signature."}

    if decoded.get("cid") != user.college_id:
        return {"scan_status": "invalid_code", "message": "QR belongs to a different college."}
    if decoded.get("eid") != ev.id:
        return {"scan_status": "wrong_event", "message": "This ticket QR belongs to a different event."}

    reg = db.get(Registration, decoded.get("rid"))
    if not reg or reg.event_id != ev.id:
        return {"scan_status": "invalid_code", "message": "Registration record not found."}
    if reg.status != "confirmed":
        return {"scan_status": "cancelled_ticket", "message": f"Ticket is not valid (status: {reg.status})."}

    already = db.scalar(
        select(AttendanceRecord).where(
            AttendanceRecord.registration_id == reg.id,
            AttendanceRecord.session_key == session_key,
            AttendanceRecord.decision == "accepted",
        )
    )

    attendee = (
        db.scalar(select(User).options(joinedload(User.student_profile)).where(User.id == reg.user_id))
        if reg.user_id
        else None
    )
    ver_id = decoded.get("vid")
    if not ver_id and attendee:
        ver = db.scalar(
            select(IdVerification)
            .where(IdVerification.user_id == attendee.id, IdVerification.status == "approved")
            .order_by(IdVerification.submitted_at.desc())
        )
        ver_id = ver.id if ver else None

    return {
        "scan_status": "already_used" if already else "valid_ready",
        "message": (
            f"Ticket already accepted for session '{session_key}' at {already.scanned_at.isoformat()}."
            if already
            else "Valid ticket — verify college ID card below and tap Accept or Reject."
        ),
        "session_key": session_key,
        "registration_id": reg.id,
        "id_card_image_url": f"/api/verification/{ver_id}/image/id_card?event_id={ev.id}" if ver_id else None,
        "participant": {
            "user_id": attendee.id if attendee else None,
            "name": attendee.name if attendee else reg.manual_attendee_name,
            "email": attendee.email if attendee else reg.manual_attendee_email,
            "reg_number": attendee.student_profile.reg_number if attendee and attendee.student_profile else reg.manual_attendee_reg_no,
            "batch": attendee.student_profile.batch if attendee and attendee.student_profile else None,
            "stream": attendee.student_profile.stream if attendee and attendee.student_profile else None,
            "class_section": attendee.student_profile.class_section if attendee and attendee.student_profile else None,
        },
    }


@router.post("/events/{event_id}/scan/decide")
def decide_attendance_scan(
    event_id: str,
    payload: QRScanDecideRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Atomically accepts or rejects a scanned ticket (or manual check-in).
    Locks the registration row FOR UPDATE and enforces the partial unique index
    `uq_accepted_attendance_session` so two concurrent scanners can NEVER both accept it.
    """
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    if payload.decision == "rejected" and not (payload.reject_reason or "").strip():
        raise HTTPException(status_code=422, detail="Please enter a reason when rejecting a ticket.")

    reg = db.scalar(
        select(Registration).where(Registration.id == payload.registration_id, Registration.event_id == ev.id).with_for_update()
    )
    if not reg:
        raise HTTPException(status_code=404, detail="Registration not found")
    if reg.status != "confirmed":
        raise HTTPException(status_code=409, detail=f"Cannot accept a {reg.status} ticket.")

    tz = user.college.timezone if user.college else "Asia/Kolkata"
    session_key = payload.session_key or _compute_session_key(db, ev, tz)

    if payload.decision == "accepted":
        existing = db.scalar(
            select(AttendanceRecord).where(
                AttendanceRecord.registration_id == reg.id,
                AttendanceRecord.session_key == session_key,
                AttendanceRecord.decision == "accepted",
            )
        )
        if existing:
            raise HTTPException(status_code=409, detail="QR ticket already accepted for this attendance session.")

    rec = AttendanceRecord(
        event_id=ev.id,
        fest_id=ev.fest_id,
        registration_id=reg.id,
        user_id=reg.user_id,
        session_key=session_key,
        decision=payload.decision,
        reject_reason=payload.reject_reason,
        scanned_by=user.id,
        scan_method=payload.scan_method,
    )
    db.add(rec)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="QR ticket was just accepted by another scanner.")

    return {
        "id": rec.id,
        "decision": rec.decision,
        "session_key": rec.session_key,
        "added_to_od_sheet": rec.decision == "accepted" and ev.od_enabled,
        "scanned_at": rec.scanned_at.isoformat(),
    }


@router.get("/events/{event_id}/scan/manual-search")
def manual_checkin_search(
    event_id: str,
    q: str = Query(default=""),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Fallback manual search for coordinators when a student's phone is dead."""
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    regs = db.scalars(
        select(Registration).where(Registration.event_id == ev.id, Registration.status == "confirmed")
    ).all()
    uids = {r.user_id for r in regs if r.user_id}
    users = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(uids))).all()
    } if uids else {}

    tz = user.college.timezone if user.college else "Asia/Kolkata"
    session_key = _compute_session_key(db, ev, tz)
    accepted_ids = set(
        db.scalars(
            select(AttendanceRecord.registration_id).where(
                AttendanceRecord.event_id == ev.id,
                AttendanceRecord.session_key == session_key,
                AttendanceRecord.decision == "accepted",
            )
        ).all()
    )

    ql = q.strip().lower()
    out = []
    for r in regs:
        u = users.get(r.user_id) if r.user_id else None
        sp = u.student_profile if u else None
        name = u.name if u else (r.manual_attendee_name or "")
        reg_no = sp.reg_number if sp else (r.manual_attendee_reg_no or "")
        email = u.email if u else (r.manual_attendee_email or "")
        if ql and ql not in name.lower() and ql not in reg_no.lower() and ql not in email.lower():
            continue
        ver = (
            db.scalar(
                select(IdVerification)
                .where(IdVerification.user_id == u.id, IdVerification.status == "approved")
                .order_by(IdVerification.submitted_at.desc())
            )
            if u
            else None
        )
        out.append(
            {
                "registration_id": r.id,
                "name": name,
                "email": email,
                "reg_number": reg_no,
                "stream": sp.stream if sp else None,
                "batch": sp.batch if sp else None,
                "class_section": sp.class_section if sp else None,
                "already_checked_in": r.id in accepted_ids,
                "session_key": session_key,
                "id_card_image_url": f"/api/verification/{ver.id}/image/id_card?event_id={ev.id}" if ver else None,
            }
        )
    return out


def _build_od_rows(db: Session, ev: Event, tz_name: str) -> list[dict]:
    records = db.scalars(
        select(AttendanceRecord)
        .where(AttendanceRecord.event_id == ev.id, AttendanceRecord.decision == "accepted")
        .order_by(AttendanceRecord.scanned_at.asc())
    ).all()
    reg_ids = {r.registration_id for r in records}
    regs = {r.id: r for r in db.scalars(select(Registration).where(Registration.id.in_(reg_ids))).all()} if reg_ids else {}
    uids = {r.user_id for r in records if r.user_id} | {r.scanned_by for r in records}
    users = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(uids))).all()
    } if uids else {}

    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = ZoneInfo("UTC")

    rows = []
    for rec in records:
        u = users.get(rec.user_id) if rec.user_id else None
        sp = u.student_profile if u else None
        reg = regs.get(rec.registration_id)
        scanner = users.get(rec.scanned_by)
        local_dt = rec.scanned_at.astimezone(tz)
        rows.append(
            {
                "attendance_id": rec.id,
                "name": u.name if u else (reg.manual_attendee_name if reg else ""),
                "reg_number": sp.reg_number if sp else (reg.manual_attendee_reg_no if reg else ""),
                "batch": sp.batch if sp else "",
                "stream": sp.stream if sp else "",
                "class_section": sp.class_section if sp else "",
                "date": local_dt.strftime("%Y-%m-%d"),
                "time": local_dt.strftime("%H:%M:%S %Z"),
                "session_key": rec.session_key,
                "scan_method": rec.scan_method,
                "verified_by": scanner.name if scanner else "",
            }
        )
    return rows


@router.get("/events/{event_id}/od-sheet")
def get_od_sheet(
    event_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    m = get_active_membership(db, ev.club_id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
        raise HTTPException(status_code=403, detail="Unauthorized")
    tz = user.college.timezone if user.college else "Asia/Kolkata"
    return {"event_id": ev.id, "event_title": ev.title, "od_enabled": ev.od_enabled, "rows": _build_od_rows(db, ev, tz)}


@router.get("/events/{event_id}/od-sheet/export")
def export_od_sheet(
    event_id: str,
    format: str = Query(default="csv", pattern="^(csv|xlsx)$"),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    m = get_active_membership(db, ev.club_id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
        raise HTTPException(status_code=403, detail="Unauthorized")
    tz = user.college.timezone if user.college else "Asia/Kolkata"
    rows = _build_od_rows(db, ev, tz)
    headers = ["Name", "Registration Number", "Batch", "Stream", "Class", "Date", "Time", "Session", "Method", "Verified By"]
    matrix = [
        [r["name"], r["reg_number"], r["batch"], r["stream"], r["class_section"], r["date"], r["time"], r["session_key"], r["scan_method"], r["verified_by"]]
        for r in rows
    ]
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(headers)
        w.writerows(matrix)
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="od_sheet_{ev.id[:8]}.csv"'},
        )
    wb = Workbook()
    ws = wb.active
    ws.title = "OD Sheet"
    ws.append(headers)
    for row in matrix:
        ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="od_sheet_{ev.id[:8]}.xlsx"'},
    )
