from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user, get_current_user_and_session, serialize_user_summary
from app.core.email import send_email
from app.core.security import (
    create_access_token,
    generate_secure_token,
    hash_password,
    hash_token,
    utcnow,
    verify_password,
)
from app.models.accounts import (
    College,
    FacultyProfile,
    PasswordResetToken,
    PendingRegistration,
    StudentProfile,
    User,
    UserSession,
)
from app.models.safety import NotificationPreference

router = APIRouter(prefix="/api", tags=["auth"])

ALLOWED_STREAMS = {
    "CSE",
    "AI & DS",
    "IoT",
    "Cyber Security",
    "IT",
    "ECE",
    "EEE",
    "Mechanical",
    "Civil",
    "Chemical",
    "Biotech",
    "Commerce",
    "Economics",
    "Law",
    "Other",
}

ALLOWED_TITLES = {"Dr.", "Prof.", "Mr.", "Ms.", "Mx.", "Other", None, ""}
ALLOWED_DESIGNATIONS = {
    "Assistant Professor",
    "Associate Professor",
    "Professor",
    "HoD",
    "Dean",
    "Registrar",
    "Student Affairs",
    "Other",
}


class StudentRegisterFields(BaseModel):
    reg_number: str = Field(min_length=2, max_length=64)
    batch: str = Field(min_length=2, max_length=32)
    graduation_year: int = Field(ge=2020, le=2045)
    stream: str
    stream_other: str | None = Field(default=None, max_length=120)
    specialization: str | None = Field(default=None, max_length=120)
    class_section: str | None = Field(default=None, max_length=64)

    @field_validator("stream")
    @classmethod
    def validate_stream(cls, v: str) -> str:
        if v not in ALLOWED_STREAMS:
            raise ValueError(f"stream must be one of {sorted(ALLOWED_STREAMS)}")
        return v


class FacultyRegisterFields(BaseModel):
    title: str | None = None
    title_other: str | None = Field(default=None, max_length=64)
    employee_id: str = Field(min_length=2, max_length=64)
    faculty_type: Literal["faculty", "management"]
    department: str = Field(min_length=2, max_length=120)
    designation: str
    designation_other: str | None = Field(default=None, max_length=120)

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str | None) -> str | None:
        if v not in ALLOWED_TITLES:
            raise ValueError("Invalid faculty title")
        return v or None

    @field_validator("designation")
    @classmethod
    def validate_designation(cls, v: str) -> str:
        if v not in ALLOWED_DESIGNATIONS:
            raise ValueError(f"designation must be one of {sorted(ALLOWED_DESIGNATIONS)}")
        return v


class RegisterRequest(BaseModel):
    account_type: Literal["student", "faculty_management"]
    name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    student: StudentRegisterFields | None = None
    faculty: FacultyRegisterFields | None = None


class VerifyEmailRequest(BaseModel):
    token: str = Field(min_length=10)
    device_info: str | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    device_info: str | None = None


class RefreshRequest(BaseModel):
    refresh_token: str


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)


def _issue_session(db: Session, user: User, device_info: str | None = None) -> dict:
    raw_refresh = generate_secure_token(36)
    session_obj = UserSession(
        user_id=user.id,
        refresh_token_hash=hash_token(raw_refresh),
        device_info=(device_info or "unknown")[:255],
        expires_at=utcnow() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    )
    db.add(session_obj)
    db.flush()

    access_token = create_access_token(
        user_id=user.id,
        role=user.role,
        college_id=user.college_id,
        session_id=session_obj.id,
    )
    return {
        "access_token": access_token,
        "refresh_token": raw_refresh,
        "token_type": "bearer",
        "expires_in_minutes": settings.ACCESS_TOKEN_EXPIRE_MINUTES,
        "session_id": session_obj.id,
    }


@router.get("/colleges/approved")
def list_approved_colleges(db: Session = Depends(get_db)):
    colleges = db.scalars(
        select(College).where(College.is_approved.is_(True)).order_by(College.name.asc())
    ).all()
    return [
        {
            "id": c.id,
            "name": c.name,
            "domain": c.domain,
            "timezone": c.timezone,
        }
        for c in colleges
    ]


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Invalid email")
    domain = email.split("@", 1)[1]

    college = db.scalar(
        select(College).where(College.domain == domain, College.is_approved.is_(True))
    )
    if not college:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Email domain '@{domain}' is not an approved college domain. Personal emails are not permitted.",
        )

    existing_user = db.scalar(select(User).where(User.email == email))
    if existing_user:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this college email already exists.")

    if payload.account_type == "student":
        if not payload.student:
            raise HTTPException(status_code=422, detail="Student details are required")
        if payload.student.stream == "Other" and not (payload.student.stream_other or "").strip():
            raise HTTPException(status_code=422, detail="Please specify your stream when selecting Other")
        profile_data = payload.student.model_dump()
    else:
        if not payload.faculty:
            raise HTTPException(status_code=422, detail="Faculty/Management details are required")
        if payload.faculty.designation == "Other" and not (payload.faculty.designation_other or "").strip():
            raise HTTPException(status_code=422, detail="Please specify your designation when selecting Other")
        profile_data = payload.faculty.model_dump()

    raw_token = generate_secure_token(32)
    expires = utcnow() + timedelta(minutes=30)

    # Replace any existing unconsumed pending registration for this email
    existing_pending = db.scalar(select(PendingRegistration).where(PendingRegistration.email == email))
    if existing_pending:
        db.delete(existing_pending)
        db.flush()

    pending = PendingRegistration(
        college_id=college.id,
        email=email,
        password_hash=hash_password(payload.password),
        account_type=payload.account_type,
        name=payload.name.strip(),
        profile_payload=profile_data,
        token_hash=hash_token(raw_token),
        expires_at=expires,
    )
    db.add(pending)
    db.flush()

    verify_url = f"{settings.FRONTEND_URL}/verify-email?token={raw_token}"
    send_email(
        db,
        to_email=email,
        subject="Verify your CampusLine college email",
        body_text=(
            f"Hi {payload.name},\n\n"
            f"Click the single-use link below within 30 minutes to create your CampusLine account for {college.name}:\n"
            f"{verify_url}\n\n"
            f"Verification token: {raw_token}\n"
        ),
        category="email_verification",
        action_url=verify_url,
    )
    db.commit()

    resp = {
        "message": "Verification email sent. Your account will be created once you click the single-use verification link.",
        "email": email,
        "college": college.name,
        "expires_at": expires.isoformat(),
    }
    if settings.DEV_MODE:
        resp["dev_verification_token"] = raw_token
    return resp


@router.post("/auth/verify-email")
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)):
    t_hash = hash_token(payload.token.strip())
    pending = db.scalar(
        select(PendingRegistration).where(PendingRegistration.token_hash == t_hash).with_for_update()
    )
    if not pending:
        raise HTTPException(status_code=400, detail="Invalid verification link")
    if pending.consumed_at is not None:
        raise HTTPException(status_code=400, detail="Verification link has already been used")
    if pending.expires_at <= utcnow():
        raise HTTPException(status_code=400, detail="Verification link has expired. Please register again.")

    if db.scalar(select(User).where(User.email == pending.email)):
        pending.consumed_at = utcnow()
        db.commit()
        raise HTTPException(status_code=409, detail="Account already created")

    user = User(
        college_id=pending.college_id,
        email=pending.email,
        password_hash=pending.password_hash,
        role=pending.account_type,
        name=pending.name,
        verification_status="unverified",
    )
    db.add(user)
    db.flush()

    if pending.account_type == "student":
        p = pending.profile_payload
        db.add(
            StudentProfile(
                user_id=user.id,
                reg_number=p["reg_number"],
                batch=p["batch"],
                graduation_year=p["graduation_year"],
                stream=p["stream"],
                stream_other=p.get("stream_other"),
                specialization=p.get("specialization"),
                class_section=p.get("class_section"),
            )
        )
    else:
        p = pending.profile_payload
        db.add(
            FacultyProfile(
                user_id=user.id,
                title=p.get("title"),
                title_other=p.get("title_other"),
                employee_id=p["employee_id"],
                faculty_type=p["faculty_type"],
                department=p["department"],
                designation=p["designation"],
                designation_other=p.get("designation_other"),
            )
        )

    db.add(NotificationPreference(user_id=user.id))
    pending.consumed_at = utcnow()
    db.flush()

    session_data = _issue_session(db, user, payload.device_info)
    db.commit()

    full_user = db.scalar(
        select(User)
        .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
        .where(User.id == user.id)
    )
    return {
        **session_data,
        "user": serialize_user_summary(full_user),
    }


@router.post("/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.scalar(
        select(User)
        .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
        .where(User.email == email)
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")

    if user.is_disabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account disabled: {user.disabled_reason or 'Contact founders'}",
        )

    session_data = _issue_session(db, user, payload.device_info)
    db.commit()
    return {
        **session_data,
        "user": serialize_user_summary(user),
    }


@router.post("/auth/refresh")
def refresh_session(payload: RefreshRequest, db: Session = Depends(get_db)):
    r_hash = hash_token(payload.refresh_token)
    session_obj = db.scalar(select(UserSession).where(UserSession.refresh_token_hash == r_hash).with_for_update())
    if not session_obj or session_obj.revoked_at is not None or session_obj.expires_at <= utcnow():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token invalid or expired")

    user = db.scalar(
        select(User)
        .options(joinedload(User.college), joinedload(User.student_profile), joinedload(User.faculty_profile))
        .where(User.id == session_obj.user_id)
    )
    if not user or user.is_disabled:
        session_obj.revoked_at = utcnow()
        db.commit()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account unavailable")

    new_raw_refresh = generate_secure_token(36)
    session_obj.refresh_token_hash = hash_token(new_raw_refresh)
    session_obj.expires_at = utcnow() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    db.commit()

    access_token = create_access_token(
        user_id=user.id,
        role=user.role,
        college_id=user.college_id,
        session_id=session_obj.id,
    )
    return {
        "access_token": access_token,
        "refresh_token": new_raw_refresh,
        "token_type": "bearer",
        "expires_in_minutes": settings.ACCESS_TOKEN_EXPIRE_MINUTES,
        "user": serialize_user_summary(user),
    }


@router.post("/auth/logout")
def logout(
    pair: tuple[User, UserSession] = Depends(get_current_user_and_session),
    db: Session = Depends(get_db),
):
    _, session_obj = pair
    session_obj.revoked_at = utcnow()
    db.commit()
    return {"message": "Logged out successfully"}


@router.post("/auth/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.scalar(select(User).where(User.email == email))
    resp: dict = {"message": "If an account exists for that email, a password reset link has been sent."}
    if user and not user.is_disabled:
        raw_token = generate_secure_token(32)
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=hash_token(raw_token),
                expires_at=utcnow() + timedelta(minutes=30),
            )
        )
        reset_url = f"{settings.FRONTEND_URL}/reset-password?token={raw_token}"
        send_email(
            db,
            to_email=user.email,
            subject="Reset your CampusLine password",
            body_text=f"Reset your password (expires in 30 min): {reset_url}\nToken: {raw_token}",
            category="password_reset",
            action_url=reset_url,
        )
        db.commit()
        if settings.DEV_MODE:
            resp["dev_reset_token"] = raw_token
    return resp


@router.post("/auth/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    t_hash = hash_token(payload.token.strip())
    rec = db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == t_hash).with_for_update()
    )
    if not rec or rec.consumed_at is not None or rec.expires_at <= utcnow():
        raise HTTPException(status_code=400, detail="Invalid or expired password reset token")

    user = db.get(User, rec.user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")

    user.password_hash = hash_password(payload.new_password)
    rec.consumed_at = utcnow()
    # Revoke all active sessions on password reset
    sessions = db.scalars(
        select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
    ).all()
    for s in sessions:
        s.revoked_at = utcnow()
    db.commit()
    return {"message": "Password reset successful. Please log in with your new password."}


@router.get("/auth/me")
def get_me(user: User = Depends(get_current_user)):
    return serialize_user_summary(user)
