import csv
import io
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from openpyxl import Workbook
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.deps import require_verified_college_user
from app.models.accounts import User
from app.models.events import AttendanceRecord, Event, Payment, Registration, SheetVersion
from app.routers.clubs import get_active_membership, require_club_coordinator
from app.services.seat_engine import compute_seat_stats, issue_ticket_qr, offer_seat_to_next_waitlisted, sweep_expired_holds_and_offers_for_event

router = APIRouter(prefix="/api/events", tags=["registration-sheets"])


def _build_sheet_rows(db: Session, event_id: str) -> list[dict]:
    regs = db.scalars(
        select(Registration).where(Registration.event_id == event_id).order_by(Registration.created_at.asc())
    ).all()
    uids = {r.user_id for r in regs if r.user_id}
    users = {
        u.id: u
        for u in db.scalars(
            select(User).options(joinedload(User.student_profile)).where(User.id.in_(uids))
        ).all()
    } if uids else {}

    payments = {
        p.registration_id: p
        for p in db.scalars(select(Payment).where(Payment.event_id == event_id, Payment.registration_id.is_not(None))).all()
    }
    att_map: dict[str, list[str]] = {}
    for a in db.scalars(
        select(AttendanceRecord).where(AttendanceRecord.event_id == event_id, AttendanceRecord.decision == "accepted")
    ).all():
        att_map.setdefault(a.registration_id, []).append(a.session_key)

    rows = []
    for r in regs:
        u = users.get(r.user_id) if r.user_id else None
        sp = u.student_profile if u else None
        p = payments.get(r.id)
        rows.append(
            {
                "registration_id": r.id,
                "source": r.source,
                "status": r.status,
                "seat_units": r.seat_units,
                "user_id": r.user_id,
                "name": u.name if u else (r.manual_attendee_name or ""),
                "email": u.email if u else (r.manual_attendee_email or ""),
                "reg_number": sp.reg_number if sp else (r.manual_attendee_reg_no or ""),
                "stream": sp.stream if sp else "",
                "batch": sp.batch if sp else "",
                "class_section": sp.class_section if sp else "",
                "form_answers": r.form_answers or {},
                "host_notes": r.host_notes or "",
                "payment_status": p.status if p else ("free" if r.source != "host_manual" else "manual_external"),
                "payment_amount_paise": p.amount_paise if p else 0,
                "payment_id": p.provider_payment_id if p else None,
                "refund_id": p.refund_id if p else None,
                "attendance_sessions": att_map.get(r.id, []),
                "created_at": r.created_at.isoformat(),
            }
        )
    return rows


def _save_sheet_version(
    db: Session,
    *,
    event: Event,
    editor_id: str,
    action: str,
    diff_summary: str,
    restored_from_version: int | None = None,
) -> SheetVersion:
    max_v = db.scalar(select(func.coalesce(func.max(SheetVersion.version_number), 0)).where(SheetVersion.event_id == event.id)) or 0
    rows = _build_sheet_rows(db, event.id)
    ver = SheetVersion(
        event_id=event.id,
        version_number=max_v + 1,
        edited_by=editor_id,
        action=action,
        restored_from_version=restored_from_version,
        diff_summary=diff_summary,
        snapshot_rows=rows,
    )
    db.add(ver)
    db.flush()
    return ver


class SheetRowEditRequest(BaseModel):
    form_answers: dict | None = None
    host_notes: str | None = None
    manual_attendee_name: str | None = None
    manual_attendee_reg_no: str | None = None
    manual_attendee_email: str | None = None


class ManualRegistrationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    reg_number: str | None = Field(default=None, max_length=64)
    email: str | None = Field(default=None, max_length=255)
    seat_units: int = Field(default=1, ge=1, le=20)
    form_answers: dict = Field(default_factory=dict)
    host_notes: str | None = None


class BlockSeatsRequest(BaseModel):
    blocked_seats: int = Field(ge=0)


@router.get("/{event_id}/sheet")
def get_registration_sheet(
    event_id: str,
    q: str = Query(default=""),
    status_filter: str | None = Query(default=None),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    m = get_active_membership(db, ev.club_id, user.id)
    if not m or m.role not in ("faculty_coordinator", "student_coordinator", "advisor"):
        raise HTTPException(status_code=403, detail="Only coordinators or advisors of this club can access the registration sheet")

    rows = _build_sheet_rows(db, ev.id)
    if status_filter:
        rows = [r for r in rows if r["status"] == status_filter]
    if q.strip():
        ql = q.strip().lower()
        rows = [
            r
            for r in rows
            if ql in r["name"].lower()
            or ql in r["email"].lower()
            or ql in r["reg_number"].lower()
            or ql in (r["host_notes"] or "").lower()
        ]

    return {
        "event_id": ev.id,
        "event_title": ev.title,
        "can_edit": m.role in ("faculty_coordinator", "student_coordinator"),
        "seats": compute_seat_stats(db, ev),
        "rows": rows,
    }


@router.patch("/{event_id}/sheet/rows/{reg_id}")
def edit_sheet_row(
    event_id: str,
    reg_id: str,
    payload: SheetRowEditRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    reg = db.scalar(select(Registration).where(Registration.id == reg_id, Registration.event_id == ev.id).with_for_update())
    if not reg:
        raise HTTPException(status_code=404, detail="Registration row not found")

    changes = []
    if payload.form_answers is not None:
        reg.form_answers = payload.form_answers
        changes.append("form_answers")
    if payload.host_notes is not None:
        reg.host_notes = payload.host_notes
        changes.append(f"host_notes='{payload.host_notes[:40]}'")
    if reg.source == "host_manual":
        if payload.manual_attendee_name is not None:
            reg.manual_attendee_name = payload.manual_attendee_name
            changes.append("manual_attendee_name")
        if payload.manual_attendee_reg_no is not None:
            reg.manual_attendee_reg_no = payload.manual_attendee_reg_no
            changes.append("manual_attendee_reg_no")
        if payload.manual_attendee_email is not None:
            reg.manual_attendee_email = payload.manual_attendee_email
            changes.append("manual_attendee_email")

    db.flush()
    ver = _save_sheet_version(
        db,
        event=ev,
        editor_id=user.id,
        action="edit",
        diff_summary=f"Edited row {reg.id[:8]}: {', '.join(changes) or 'no-op'}",
    )
    db.commit()
    return {"registration_id": reg.id, "version_number": ver.version_number, "version_id": ver.id}


@router.post("/{event_id}/sheet/manual", status_code=201)
def add_manual_registration(
    event_id: str,
    payload: ManualRegistrationRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Add an outside-the-app registration while enforcing seat limits atomically."""
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    sweep_expired_holds_and_offers_for_event(db, ev)
    stats = compute_seat_stats(db, ev)
    if stats["available_seats"] < payload.seat_units:
        raise HTTPException(status_code=409, detail="Not enough available seats to add external registration.")

    reg = Registration(
        event_id=ev.id,
        college_id=ev.college_id,
        user_id=None,
        source="host_manual",
        status="confirmed",
        seat_units=payload.seat_units,
        form_answers=payload.form_answers,
        manual_attendee_name=payload.name.strip(),
        manual_attendee_reg_no=payload.reg_number,
        manual_attendee_email=payload.email,
        host_notes=payload.host_notes,
        accepted_terms_snapshot={"source": "host_manual"},
    )
    db.add(reg)
    db.flush()
    issue_ticket_qr(db, reg, ev)
    ver = _save_sheet_version(
        db,
        event=ev,
        editor_id=user.id,
        action="manual_add",
        diff_summary=f"Added manual registration for {payload.name.strip()} ({payload.seat_units} seat)",
    )
    db.commit()
    return {"registration_id": reg.id, "version_number": ver.version_number, "qr_code_payload": reg.qr_code_payload}


@router.patch("/{event_id}/seats/block")
def block_or_unblock_seats(
    event_id: str,
    payload: BlockSeatsRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    sweep_expired_holds_and_offers_for_event(db, ev)
    stats = compute_seat_stats(db, ev)
    occupied = stats["confirmed_seats"] + stats["held_seats"] + stats["waitlist_offered_seats"]
    if payload.blocked_seats > ev.total_seats - occupied:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot block {payload.blocked_seats} seats; {occupied} seats are already occupied/held out of {ev.total_seats}.",
        )

    old_blocked = ev.blocked_seats
    ev.blocked_seats = payload.blocked_seats
    db.flush()

    # If unblocking freed seats, offer to waitlist if enabled
    if payload.blocked_seats < old_blocked:
        while offer_seat_to_next_waitlisted(db, ev) is not None:
            pass

    ver = _save_sheet_version(
        db,
        event=ev,
        editor_id=user.id,
        action="block_seats",
        diff_summary=f"Updated blocked seats from {old_blocked} to {payload.blocked_seats}",
    )
    db.commit()
    return {"blocked_seats": ev.blocked_seats, "seats": compute_seat_stats(db, ev), "version_number": ver.version_number}


@router.get("/{event_id}/sheet/versions")
def list_sheet_versions(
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

    versions = db.scalars(
        select(SheetVersion).where(SheetVersion.event_id == ev.id).order_by(SheetVersion.version_number.desc())
    ).all()
    uids = {v.edited_by for v in versions}
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}
    return [
        {
            "id": v.id,
            "version_number": v.version_number,
            "edited_by": users.get(v.edited_by, v.edited_by),
            "action": v.action,
            "restored_from_version": v.restored_from_version,
            "diff_summary": v.diff_summary,
            "row_count": len(v.snapshot_rows or []),
            "created_at": v.created_at.isoformat(),
        }
        for v in versions
    ]


@router.post("/{event_id}/sheet/versions/{version_id}/restore")
def restore_sheet_version(
    event_id: str,
    version_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """
    Safely restores an earlier sheet version by creating a NEW version.
    Invariants strictly enforced:
    1. NEVER deletes or modifies real payments, refunds, or attendance records.
    2. NEVER oversells total_seats - blocked_seats.
    3. Restores editable sheet fields (host_notes, form_answers, manual labels) cleanly.
    """
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id).with_for_update())
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    require_club_coordinator(db, ev.club_id, user)

    target_ver = db.scalar(
        select(SheetVersion).where(SheetVersion.id == version_id, SheetVersion.event_id == ev.id)
    )
    if not target_ver:
        raise HTTPException(status_code=404, detail="Sheet version not found")

    snap_by_reg_id = {row["registration_id"]: row for row in (target_ver.snapshot_rows or []) if row.get("registration_id")}
    current_regs = db.scalars(select(Registration).where(Registration.event_id == ev.id).with_for_update()).all()

    payments_by_reg = {
        p.registration_id: p
        for p in db.scalars(select(Payment).where(Payment.event_id == ev.id, Payment.registration_id.is_not(None))).all()
    }
    attended_reg_ids = set(
        db.scalars(
            select(AttendanceRecord.registration_id).where(
                AttendanceRecord.event_id == ev.id, AttendanceRecord.decision == "accepted"
            )
        ).all()
    )

    restored_fields_count = 0
    protected_records_count = 0

    for reg in current_regs:
        snap = snap_by_reg_id.get(reg.id)
        has_financial_or_att = (reg.id in payments_by_reg) or (reg.id in attended_reg_ids)
        if snap:
            # Restore editable metadata safely without touching status/payment/attendance
            reg.host_notes = snap.get("host_notes", "")
            reg.form_answers = snap.get("form_answers", {})
            if reg.source == "host_manual":
                reg.manual_attendee_name = snap.get("name", reg.manual_attendee_name)
                reg.manual_attendee_reg_no = snap.get("reg_number", reg.manual_attendee_reg_no)
                reg.manual_attendee_email = snap.get("email", reg.manual_attendee_email)
            restored_fields_count += 1
            if has_financial_or_att:
                protected_records_count += 1
        else:
            # Row created AFTER the restored version!
            # NEVER erase real payments, refunds, or attended rows!
            if has_financial_or_att or reg.source != "host_manual":
                protected_records_count += 1
            else:
                # Manual unpaid unattended row added after snapshot -> cancel safely
                if reg.status == "confirmed":
                    reg.status = "cancelled"

    db.flush()
    stats = compute_seat_stats(db, ev)
    if stats["confirmed_seats"] > stats["usable_seats"]:
        db.rollback()
        raise HTTPException(status_code=409, detail="Restore aborted: would exceed usable seat limit.")

    new_ver = _save_sheet_version(
        db,
        event=ev,
        editor_id=user.id,
        action="restore",
        restored_from_version=target_ver.version_number,
        diff_summary=(
            f"Restored editable sheet fields from v{target_ver.version_number} "
            f"({restored_fields_count} rows updated; {protected_records_count} payment/attendance records preserved)"
        ),
    )
    db.commit()
    return {
        "new_version_id": new_ver.id,
        "new_version_number": new_ver.version_number,
        "restored_from_version": target_ver.version_number,
        "restored_fields_count": restored_fields_count,
        "protected_records_count": protected_records_count,
    }


@router.get("/{event_id}/sheet/export")
def export_registration_sheet(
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

    rows = _build_sheet_rows(db, ev.id)
    headers = [
        "Registration ID", "Name", "Email", "Reg Number", "Stream", "Batch", "Class",
        "Source", "Status", "Seats", "Payment Status", "Amount (INR)", "Payment ID",
        "Refund ID", "Attendance Sessions", "Host Notes", "Registered At (UTC)",
    ]
    data_matrix = [
        [
            r["registration_id"], r["name"], r["email"], r["reg_number"], r["stream"], r["batch"], r["class_section"],
            r["source"], r["status"], r["seat_units"], r["payment_status"], f"{r['payment_amount_paise'] / 100:.2f}",
            r["payment_id"] or "", r["refund_id"] or "", ", ".join(r["attendance_sessions"]),
            r["host_notes"], r["created_at"],
        ]
        for r in rows
    ]

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(headers)
        writer.writerows(data_matrix)
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="sheet_{ev.id[:8]}.csv"'},
        )

    wb = Workbook()
    ws = wb.active
    ws.title = "Registrations"
    ws.append(headers)
    for row in data_matrix:
        ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return Response(
        content=out.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="sheet_{ev.id[:8]}.xlsx"'},
    )
