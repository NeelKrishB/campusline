from datetime import datetime, timezone
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.email import send_email
from app.core.security import decode_access_token, utcnow
from app.models.accounts import College, User, UserSession
from app.models.clubs import ClubMembership
from app.models.fests import FestRole
from app.models.safety import AuditLog, Notification, NotificationPreference

bearer_scheme = HTTPBearer(auto_error=False)


def log_audit(
    db: Session,
    *,
    actor_user_id: str | None,
    action: str,
    target_type: str,
    target_id: str,
    metadata: dict | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_user_id=actor_user_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        metadata_json=metadata or {},
    )
    db.add(entry)
    return entry


def notify_user(
    db: Session,
    *,
    user_id: str,
    category: str,
    title: str,
    body: str,
    data: dict | None = None,
    critical_email: bool = False,
    action_url: str | None = None,
) -> Notification:
    n = Notification(
        user_id=user_id,
        category=category,
        title=title,
        body=body,
        data=data or {},
    )
    db.add(n)
    if critical_email:
        user = db.get(User, user_id)
        pref = db.get(NotificationPreference, user_id)
        if user and (pref is None or pref.email_critical_enabled):
            send_email(
                db,
                to_email=user.email,
                subject=f"[CampusLine] {title}",
                body_text=body,
                category=category,
                action_url=action_url,
            )
    return n


def notify_all_founders(
    db: Session,
    *,
    category: str,
    title: str,
    body: str,
    data: dict | None = None,
) -> None:
    founders = db.scalars(select(User).where(User.role == "founder", User.is_disabled.is_(False))).all()
    for f in founders:
        notify_user(db, user_id=f.id, category=category, title=title, body=body, data=data)


def _check_student_graduation(db: Session, user: User) -> bool:
    """Disable graduated students automatically if their graduation date (June 1 of grad year) passed."""
    if user.role != "student" or not user.student_profile or user.is_disabled:
        return False
    now = utcnow()
    cutoff = datetime(user.student_profile.graduation_year, 6, 1, tzinfo=timezone.utc)
    if now >= cutoff:
        user.is_disabled = True
        user.disabled_reason = f"Graduated ({user.student_profile.graduation_year})"
        # Revoke sessions and remove club & fest roles
        sessions = db.scalars(
            select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        ).all()
        for s in sessions:
            s.revoked_at = now
        memberships = db.scalars(
            select(ClubMembership).where(ClubMembership.user_id == user.id, ClubMembership.status == "active")
        ).all()
        for m in memberships:
            m.status = "removed"
        fest_roles = db.scalars(
            select(FestRole).where(FestRole.user_id == user.id, FestRole.status == "active")
        ).all()
        for fr in fest_roles:
            fr.status = "removed"
        log_audit(
            db,
            actor_user_id=None,
            action="student_graduated_auto_disable",
            target_type="user",
            target_id=user.id,
            metadata={"graduation_year": user.student_profile.graduation_year},
        )
        db.commit()
        return True
    return False


def get_current_user_and_session(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> tuple[User, UserSession]:
    if not creds or not creds.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    try:
        payload = decode_access_token(creds.credentials)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired access token")

    user_id = payload.get("sub")
    session_id = payload.get("sid")
    if not user_id or not session_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed token")

    session_obj = db.get(UserSession, session_id)
    if not session_obj or session_obj.user_id != user_id or session_obj.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or revoked")
    if session_obj.expires_at <= utcnow():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")

    user = db.scalar(
        select(User)
        .options(
            joinedload(User.college),
            joinedload(User.student_profile),
            joinedload(User.faculty_profile),
        )
        .where(User.id == user_id)
    )
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account not found")

    if _check_student_graduation(db, user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account disabled after graduation.",
        )

    if user.is_disabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account disabled: {user.disabled_reason or 'Contact founders'}",
        )
    return user, session_obj


def get_current_user(pair: tuple[User, UserSession] = Depends(get_current_user_and_session)) -> User:
    return pair[0]


def require_founder(user: User = Depends(get_current_user)) -> User:
    if user.role != "founder":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Founder access required")
    return user


def require_college_user(user: User = Depends(get_current_user)) -> User:
    if user.role == "founder" or not user.college_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="College account required")
    return user


def require_verified_college_user(user: User = Depends(require_college_user)) -> User:
    if user.verification_status != "verified":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Live college ID verification required (current status: {user.verification_status})",
        )
    return user


def require_student(user: User = Depends(require_verified_college_user)) -> User:
    if user.role != "student":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Students only")
    return user


def require_faculty(user: User = Depends(require_verified_college_user)) -> User:
    if user.role != "faculty_management":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Faculty or Management only")
    return user


def serialize_user_summary(user: User) -> dict:
    data = {
        "id": user.id,
        "college_id": user.college_id,
        "college_name": user.college.name if user.college else None,
        "college_domain": user.college.domain if user.college else None,
        "college_timezone": user.college.timezone if user.college else "UTC",
        "email": user.email,
        "role": user.role,
        "name": user.name,
        "avatar_url": user.avatar_url,
        "is_disabled": user.is_disabled,
        "disabled_reason": user.disabled_reason,
        "verification_status": user.verification_status,
        "verification_note": user.verification_note,
        "created_at": user.created_at.isoformat(),
    }
    if user.student_profile:
        sp = user.student_profile
        data["student_profile"] = {
            "reg_number": sp.reg_number,
            "batch": sp.batch,
            "graduation_year": sp.graduation_year,
            "stream": sp.stream,
            "stream_other": sp.stream_other,
            "specialization": sp.specialization,
            "class_section": sp.class_section,
            "headline": sp.headline,
            "bio": sp.bio,
            "skills": sp.skills,
            "certifications": sp.certifications,
            "experience": sp.experience,
            "internships": sp.internships,
        }
    if user.faculty_profile:
        fp = user.faculty_profile
        data["faculty_profile"] = {
            "title": fp.title,
            "title_other": fp.title_other,
            "employee_id": fp.employee_id,
            "faculty_type": fp.faculty_type,
            "department": fp.department,
            "designation": fp.designation,
            "designation_other": fp.designation_other,
            "headline": fp.headline,
            "bio": fp.bio,
        }
    return data
