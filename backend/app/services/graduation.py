from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.deps import log_audit
from app.core.security import utcnow
from app.models.accounts import StudentProfile, User, UserSession
from app.models.clubs import ClubMembership
from app.models.fests import FestRole


def run_graduation_sweep(db: Session, *, actor_user_id: str | None = None, as_of_date: datetime | None = None) -> dict:
    """
    Disable accounts of graduated students and remove all of their club and fest roles.
    A student is considered graduated on or after June 1 of their graduation_year.
    """
    now = as_of_date or utcnow()
    students = db.scalars(
        select(User)
        .options(joinedload(User.student_profile))
        .join(StudentProfile, StudentProfile.user_id == User.id)
        .where(User.role == "student", User.is_disabled.is_(False))
    ).all()

    disabled_ids: list[str] = []
    removed_roles_count = 0

    for student in students:
        sp = student.student_profile
        if not sp:
            continue
        cutoff = datetime(sp.graduation_year, 6, 1, tzinfo=timezone.utc)
        if now >= cutoff:
            student.is_disabled = True
            student.disabled_reason = f"Graduated ({sp.graduation_year})"
            disabled_ids.append(student.id)

            sessions = db.scalars(
                select(UserSession).where(UserSession.user_id == student.id, UserSession.revoked_at.is_(None))
            ).all()
            for s in sessions:
                s.revoked_at = utcnow()

            memberships = db.scalars(
                select(ClubMembership).where(ClubMembership.user_id == student.id, ClubMembership.status == "active")
            ).all()
            for m in memberships:
                m.status = "removed"
                removed_roles_count += 1

            fest_roles = db.scalars(
                select(FestRole).where(FestRole.user_id == student.id, FestRole.status == "active")
            ).all()
            for fr in fest_roles:
                fr.status = "removed"
                removed_roles_count += 1

    if disabled_ids:
        log_audit(
            db,
            actor_user_id=actor_user_id,
            action="graduation_sweep",
            target_type="system",
            target_id="graduation",
            metadata={"disabled_count": len(disabled_ids), "removed_roles_count": removed_roles_count},
        )
        db.commit()

    return {
        "disabled_count": len(disabled_ids),
        "disabled_user_ids": disabled_ids,
        "removed_roles_count": removed_roles_count,
    }
