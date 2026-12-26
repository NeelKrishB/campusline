from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import log_audit, notify_user, require_founder, serialize_user_summary
from app.core.security import utcnow
from app.models.accounts import College, FacultyProfile, IdImageAccessLog, IdVerification, StudentProfile, User, UserSession
from app.models.clubs import Club, ClubMembership
from app.models.fests import Fest, FestRole
from app.models.safety import AccountReport, AuditLog, DevEmail, MessageReport
from app.services.graduation import run_graduation_sweep

router = APIRouter(prefix="/api", tags=["founder"])


class CollegeCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    domain: str = Field(min_length=3, max_length=120)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    is_approved: bool = True


class CollegeUpdate(BaseModel):
    name: str | None = None
    timezone: str | None = None
    is_approved: bool | None = None


class VerificationDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected", "retake_required"]
    reason: str | None = Field(default=None, max_length=500)


class ReportResolveRequest(BaseModel):
    status: Literal["resolved", "dismissed"]
    resolution_note: str | None = Field(default=None, max_length=500)
    disable_reported_user: bool = False


class DisableUserRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=255)


class ReassignCoordinatorRequest(BaseModel):
    new_faculty_user_id: str
    remove_user_id: str | None = None
    reason: str = Field(min_length=3, max_length=300)


class GraduationRunRequest(BaseModel):
    as_of_year: int | None = None


@router.get("/founder/overview")
def founder_overview(founder: User = Depends(require_founder), db: Session = Depends(get_db)):
    return {
        "pending_verifications": db.scalar(
            select(func.count(IdVerification.id)).where(IdVerification.status == "pending_review")
        ),
        "open_account_reports": db.scalar(
            select(func.count(AccountReport.id)).where(AccountReport.status == "open")
        ),
        "open_message_reports": db.scalar(
            select(func.count(MessageReport.id)).where(MessageReport.status == "open")
        ),
        "approved_colleges": db.scalar(
            select(func.count(College.id)).where(College.is_approved.is_(True))
        ),
        "total_students": db.scalar(select(func.count(User.id)).where(User.role == "student")),
        "total_faculty": db.scalar(select(func.count(User.id)).where(User.role == "faculty_management")),
        "disabled_accounts": db.scalar(select(func.count(User.id)).where(User.is_disabled.is_(True))),
        "total_clubs": db.scalar(select(func.count(Club.id))),
        "total_fests": db.scalar(select(func.count(Fest.id))),
    }


@router.get("/founder/colleges")
def founder_list_colleges(founder: User = Depends(require_founder), db: Session = Depends(get_db)):
    colleges = db.scalars(select(College).order_by(College.created_at.desc())).all()
    return [
        {
            "id": c.id,
            "name": c.name,
            "domain": c.domain,
            "timezone": c.timezone,
            "is_approved": c.is_approved,
            "created_at": c.created_at.isoformat(),
        }
        for c in colleges
    ]


@router.post("/founder/colleges", status_code=201)
def founder_add_college(
    payload: CollegeCreate,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    domain = payload.domain.lower().strip().lstrip("@")
    if db.scalar(select(College).where(College.domain == domain)):
        raise HTTPException(status_code=409, detail="Domain already exists")
    college = College(
        name=payload.name.strip(),
        domain=domain,
        timezone=payload.timezone.strip(),
        is_approved=payload.is_approved,
    )
    db.add(college)
    db.flush()
    log_audit(
        db,
        actor_user_id=founder.id,
        action="college_domain_added",
        target_type="college",
        target_id=college.id,
        metadata={"domain": domain, "name": college.name, "timezone": college.timezone},
    )
    db.commit()
    return {"id": college.id, "name": college.name, "domain": college.domain, "timezone": college.timezone, "is_approved": college.is_approved}


@router.patch("/founder/colleges/{college_id}")
def founder_update_college(
    college_id: str,
    payload: CollegeUpdate,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    college = db.get(College, college_id)
    if not college:
        raise HTTPException(status_code=404, detail="College not found")
    if payload.name is not None:
        college.name = payload.name.strip()
    if payload.timezone is not None:
        college.timezone = payload.timezone.strip()
    if payload.is_approved is not None:
        college.is_approved = payload.is_approved
    log_audit(
        db,
        actor_user_id=founder.id,
        action="college_domain_updated",
        target_type="college",
        target_id=college.id,
        metadata=payload.model_dump(exclude_none=True),
    )
    db.commit()
    return {"id": college.id, "name": college.name, "domain": college.domain, "timezone": college.timezone, "is_approved": college.is_approved}


@router.get("/founder/verifications")
def founder_list_verifications(
    status_filter: str = Query(default="pending_review"),
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    stmt = select(IdVerification).order_by(IdVerification.submitted_at.asc())
    if status_filter != "all":
        stmt = stmt.where(IdVerification.status == status_filter)
    rows = db.scalars(stmt).all()
    user_ids = {r.user_id for r in rows}
    users = {
        u.id: u
        for u in db.scalars(
            select(User)
            .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
            .where(User.id.in_(user_ids))
        ).all()
    } if user_ids else {}

    return [
        {
            "id": r.id,
            "status": r.status,
            "liveness_prompt": r.liveness_prompt,
            "heuristic_report": r.heuristic_report,
            "review_reason": r.review_reason,
            "submitted_at": r.submitted_at.isoformat(),
            "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
            "id_card_image_url": f"/api/verification/{r.id}/image/id_card",
            "selfie_image_url": f"/api/verification/{r.id}/image/selfie",
            "user": serialize_user_summary(users[r.user_id]) if r.user_id in users else None,
        }
        for r in rows
    ]


@router.post("/founder/verifications/{verification_id}/decision")
def founder_decide_verification(
    verification_id: str,
    payload: VerificationDecisionRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    ver = db.get(IdVerification, verification_id)
    if not ver:
        raise HTTPException(status_code=404, detail="Verification not found")
    if payload.decision in ("rejected", "retake_required") and not (payload.reason or "").strip():
        raise HTTPException(status_code=422, detail="A reason is required when rejecting or requesting a retake.")

    target_user = db.get(User, ver.user_id)
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    ver.status = payload.decision
    ver.reviewed_by = founder.id
    ver.review_reason = payload.reason
    ver.reviewed_at = utcnow()

    target_user.verification_status = "verified" if payload.decision == "approved" else payload.decision
    target_user.verification_note = payload.reason

    log_audit(
        db,
        actor_user_id=founder.id,
        action=f"id_verification_{payload.decision}",
        target_type="id_verification",
        target_id=ver.id,
        metadata={"user_id": target_user.id, "reason": payload.reason},
    )

    msg_map = {
        "approved": ("ID Verified!", "Your live college ID verification was approved. Welcome aboard CampusLine!"),
        "rejected": ("ID Verification Rejected", f"Your ID check was rejected: {payload.reason}"),
        "retake_required": ("ID Retake Requested", f"Please retake your live ID & selfie photo: {payload.reason}"),
    }
    title, body = msg_map[payload.decision]
    notify_user(
        db,
        user_id=target_user.id,
        category="verification",
        title=title,
        body=body,
        data={"verification_id": ver.id, "decision": payload.decision},
        critical_email=True,
    )
    db.commit()
    return {"id": ver.id, "status": ver.status, "user_verification_status": target_user.verification_status}


@router.get("/founder/reports/accounts")
def founder_list_account_reports(
    status_filter: str = Query(default="open"),
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    stmt = select(AccountReport).order_by(AccountReport.created_at.desc())
    if status_filter != "all":
        stmt = stmt.where(AccountReport.status == status_filter)
    reports = db.scalars(stmt).all()
    uids = {r.reporter_id for r in reports} | {r.reported_user_id for r in reports}
    users = {u.id: u for u in db.scalars(select(User).options(joinedload(User.college)).where(User.id.in_(uids))).all()} if uids else {}

    return [
        {
            "id": r.id,
            "reason": r.reason,
            "details": r.details,
            "status": r.status,
            "resolution_note": r.resolution_note,
            "created_at": r.created_at.isoformat(),
            "reporter": {"id": r.reporter_id, "name": users[r.reporter_id].name, "email": users[r.reporter_id].email} if r.reporter_id in users else None,
            "reported_user": serialize_user_summary(users[r.reported_user_id]) if r.reported_user_id in users else None,
        }
        for r in reports
    ]


@router.post("/founder/reports/accounts/{report_id}/resolve")
def founder_resolve_account_report(
    report_id: str,
    payload: ReportResolveRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    rep = db.get(AccountReport, report_id)
    if not rep:
        raise HTTPException(status_code=404, detail="Report not found")
    rep.status = payload.status
    rep.resolved_by = founder.id
    rep.resolution_note = payload.resolution_note
    rep.resolved_at = utcnow()

    if payload.disable_reported_user:
        target = db.get(User, rep.reported_user_id)
        if target and target.role != "founder":
            target.is_disabled = True
            target.disabled_reason = payload.resolution_note or f"Account report: {rep.reason}"
            sessions = db.scalars(
                select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))
            ).all()
            for s in sessions:
                s.revoked_at = utcnow()

    log_audit(
        db,
        actor_user_id=founder.id,
        action="account_report_resolved",
        target_type="account_report",
        target_id=rep.id,
        metadata={"status": payload.status, "disabled_user": payload.disable_reported_user},
    )
    db.commit()
    return {"id": rep.id, "status": rep.status}


@router.get("/founder/reports/messages")
def founder_list_message_reports(
    status_filter: str = Query(default="open"),
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    """
    Founders can ONLY read messages that someone explicitly reported.
    There is intentionally no endpoint for founders to read unreported private chats.
    """
    stmt = select(MessageReport).order_by(MessageReport.created_at.desc())
    if status_filter != "all":
        stmt = stmt.where(MessageReport.status == status_filter)
    reports = db.scalars(stmt).all()
    uids = {r.reporter_id for r in reports} | {r.reported_sender_id for r in reports}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}

    return [
        {
            "id": r.id,
            "source_type": r.source_type,
            "message_id": r.message_id,
            "message_snapshot_text": r.message_snapshot_text,
            "message_sent_at": r.message_sent_at.isoformat(),
            "reason": r.reason,
            "details": r.details,
            "status": r.status,
            "resolution_note": r.resolution_note,
            "created_at": r.created_at.isoformat(),
            "reporter": {"id": r.reporter_id, "name": users[r.reporter_id].name} if r.reporter_id in users else None,
            "reported_sender": {"id": r.reported_sender_id, "name": users[r.reported_sender_id].name, "email": users[r.reported_sender_id].email}
            if r.reported_sender_id in users
            else None,
        }
        for r in reports
    ]


@router.post("/founder/reports/messages/{report_id}/resolve")
def founder_resolve_message_report(
    report_id: str,
    payload: ReportResolveRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    rep = db.get(MessageReport, report_id)
    if not rep:
        raise HTTPException(status_code=404, detail="Message report not found")
    rep.status = payload.status
    rep.resolved_by = founder.id
    rep.resolution_note = payload.resolution_note
    rep.resolved_at = utcnow()
    if payload.disable_reported_user:
        target = db.get(User, rep.reported_sender_id)
        if target and target.role != "founder":
            target.is_disabled = True
            target.disabled_reason = payload.resolution_note or f"Reported chat message: {rep.reason}"
            for s in db.scalars(select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))).all():
                s.revoked_at = utcnow()

    log_audit(
        db,
        actor_user_id=founder.id,
        action="message_report_resolved",
        target_type="message_report",
        target_id=rep.id,
        metadata={"status": payload.status, "disabled_user": payload.disable_reported_user},
    )
    db.commit()
    return {"id": rep.id, "status": rep.status}


@router.get("/founder/users")
def founder_search_users(
    q: str = Query(default=""),
    college_id: str | None = Query(default=None),
    role: str | None = Query(default=None),
    stream: str | None = Query(default=None),
    batch: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    is_disabled: bool | None = Query(default=None),
    limit: int = Query(default=100, le=500),
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    stmt = (
        select(User)
        .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .outerjoin(FacultyProfile, FacultyProfile.user_id == User.id)
        .where(User.role != "founder")
    )
    if college_id:
        stmt = stmt.where(User.college_id == college_id)
    if role:
        stmt = stmt.where(User.role == role)
    if stream:
        stmt = stmt.where(StudentProfile.stream == stream)
    if batch:
        stmt = stmt.where(StudentProfile.batch == batch)
    if verification_status:
        stmt = stmt.where(User.verification_status == verification_status)
    if is_disabled is not None:
        stmt = stmt.where(User.is_disabled.is_(is_disabled))
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                User.name.ilike(like),
                User.email.ilike(like),
                StudentProfile.reg_number.ilike(like),
                FacultyProfile.employee_id.ilike(like),
                FacultyProfile.department.ilike(like),
            )
        )
    users = db.scalars(stmt.order_by(User.created_at.desc()).limit(limit)).all()
    return [serialize_user_summary(u) for u in users]


@router.post("/founder/users/{user_id}/disable")
def founder_disable_user(
    user_id: str,
    payload: DisableUserRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if not target or target.role == "founder":
        raise HTTPException(status_code=404, detail="User not found")
    target.is_disabled = True
    target.disabled_reason = payload.reason
    for s in db.scalars(select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))).all():
        s.revoked_at = utcnow()
    log_audit(
        db,
        actor_user_id=founder.id,
        action="user_disabled",
        target_type="user",
        target_id=target.id,
        metadata={"reason": payload.reason},
    )
    db.commit()
    return {"id": target.id, "is_disabled": True, "disabled_reason": target.disabled_reason}


@router.post("/founder/users/{user_id}/restore")
def founder_restore_user(
    user_id: str,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if not target or target.role == "founder":
        raise HTTPException(status_code=404, detail="User not found")
    target.is_disabled = False
    target.disabled_reason = None
    log_audit(
        db,
        actor_user_id=founder.id,
        action="user_restored",
        target_type="user",
        target_id=target.id,
    )
    db.commit()
    return {"id": target.id, "is_disabled": False}


@router.post("/founder/graduation/run")
def founder_trigger_graduation_sweep(
    payload: GraduationRunRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    as_of = datetime(payload.as_of_year, 7, 1, tzinfo=timezone.utc) if payload.as_of_year else None
    return run_graduation_sweep(db, actor_user_id=founder.id, as_of_date=as_of)


@router.get("/founder/clubs")
def founder_list_clubs(founder: User = Depends(require_founder), db: Session = Depends(get_db)):
    clubs = db.scalars(select(Club).order_by(Club.created_at.desc())).all()
    colleges = {c.id: c.name for c in db.scalars(select(College)).all()}
    return [
        {
            "id": cl.id,
            "name": cl.name,
            "college_id": cl.college_id,
            "college_name": colleges.get(cl.college_id),
            "join_mode": cl.join_mode,
        }
        for cl in clubs
    ]


@router.post("/founder/clubs/{club_id}/reassign-coordinator")
def founder_reassign_club_coordinator(
    club_id: str,
    payload: ReassignCoordinatorRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    club = db.get(Club, club_id)
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")
    new_fac = db.get(User, payload.new_faculty_user_id)
    if not new_fac or new_fac.role != "faculty_management" or new_fac.college_id != club.college_id:
        raise HTTPException(status_code=400, detail="New coordinator must be a faculty/management user of the same college")

    existing = db.scalar(
        select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == new_fac.id)
    )
    if existing:
        existing.role = "faculty_coordinator"
        existing.status = "active"
    else:
        db.add(ClubMembership(club_id=club.id, user_id=new_fac.id, role="faculty_coordinator", status="active"))

    if payload.remove_user_id and payload.remove_user_id != new_fac.id:
        old = db.scalar(
            select(ClubMembership).where(ClubMembership.club_id == club.id, ClubMembership.user_id == payload.remove_user_id)
        )
        if old:
            old.status = "removed"

    log_audit(
        db,
        actor_user_id=founder.id,
        action="founder_reassign_club_coordinator",
        target_type="club",
        target_id=club.id,
        metadata={"new_faculty_user_id": new_fac.id, "remove_user_id": payload.remove_user_id, "reason": payload.reason},
    )
    notify_user(
        db,
        user_id=new_fac.id,
        category="club_role",
        title=f"Assigned as Faculty Coordinator — {club.name}",
        body=f"CampusLine founders assigned you as Faculty Coordinator for {club.name}. Reason: {payload.reason}",
        data={"club_id": club.id},
    )
    db.commit()
    return {"message": "Club faculty coordinator reassigned", "club_id": club.id, "new_faculty_user_id": new_fac.id}


@router.post("/founder/fests/{fest_id}/reassign-coordinator")
def founder_reassign_fest_coordinator(
    fest_id: str,
    payload: ReassignCoordinatorRequest,
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    fest = db.get(Fest, fest_id)
    if not fest:
        raise HTTPException(status_code=404, detail="Fest not found")
    new_fac = db.get(User, payload.new_faculty_user_id)
    if not new_fac or new_fac.role != "faculty_management" or new_fac.college_id != fest.college_id:
        raise HTTPException(status_code=400, detail="New coordinator must be faculty/management from the same college")

    existing = db.scalar(select(FestRole).where(FestRole.fest_id == fest.id, FestRole.user_id == new_fac.id))
    if existing:
        existing.role = "faculty_coordinator"
        existing.status = "active"
    else:
        db.add(FestRole(fest_id=fest.id, user_id=new_fac.id, role="faculty_coordinator", status="active"))

    if payload.remove_user_id and payload.remove_user_id != new_fac.id:
        old = db.scalar(select(FestRole).where(FestRole.fest_id == fest.id, FestRole.user_id == payload.remove_user_id))
        if old:
            old.status = "removed"

    log_audit(
        db,
        actor_user_id=founder.id,
        action="founder_reassign_fest_coordinator",
        target_type="fest",
        target_id=fest.id,
        metadata={"new_faculty_user_id": new_fac.id, "reason": payload.reason},
    )
    db.commit()
    return {"message": "Fest faculty coordinator reassigned", "fest_id": fest.id, "new_faculty_user_id": new_fac.id}


@router.get("/founder/audit-logs")
def founder_audit_logs(
    limit: int = Query(default=100, le=300),
    founder: User = Depends(require_founder),
    db: Session = Depends(get_db),
):
    logs = db.scalars(select(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit)).all()
    id_views = db.scalars(select(IdImageAccessLog).order_by(IdImageAccessLog.viewed_at.desc()).limit(limit)).all()
    uids = (
        {l.actor_user_id for l in logs if l.actor_user_id}
        | {v.viewer_user_id for v in id_views}
        | {v.target_user_id for v in id_views}
    )
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}

    return {
        "audit_logs": [
            {
                "id": l.id,
                "actor": users.get(l.actor_user_id, "System"),
                "action": l.action,
                "target_type": l.target_type,
                "target_id": l.target_id,
                "metadata": l.metadata_json,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
        "id_image_access_logs": [
            {
                "id": v.id,
                "viewer": users.get(v.viewer_user_id, v.viewer_user_id),
                "target_user": users.get(v.target_user_id, v.target_user_id),
                "image_kind": v.image_kind,
                "context": v.context,
                "context_ref_id": v.context_ref_id,
                "viewed_at": v.viewed_at.isoformat(),
            }
            for v in id_views
        ],
    }


@router.get("/dev/emails")
def list_dev_emails(
    email: str | None = Query(default=None),
    limit: int = Query(default=30, le=100),
    db: Session = Depends(get_db),
):
    if not settings.DEV_MODE:
        raise HTTPException(status_code=404, detail="Dev email inbox disabled in production")
    stmt = select(DevEmail).order_by(DevEmail.sent_at.desc()).limit(limit)
    if email:
        stmt = stmt.where(DevEmail.to_email == email.lower().strip())
    rows = db.scalars(stmt).all()
    return [
        {
            "id": r.id,
            "to_email": r.to_email,
            "subject": r.subject,
            "body_text": r.body_text,
            "action_url": r.action_url,
            "category": r.category,
            "sent_at": r.sent_at.isoformat(),
        }
        for r in rows
    ]
