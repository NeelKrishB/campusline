import base64
import hashlib
import hmac
import json
import random
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user, notify_all_founders, require_college_user
from app.core.security import utcnow
from app.core.storage import read_encrypted_file, save_encrypted_file
from app.models.accounts import IdImageAccessLog, IdVerification, User
from app.models.clubs import ClubMembership
from app.models.events import Event, Registration
from app.services.id_checks import analyze_id_and_selfie

router = APIRouter(prefix="/api/verification", tags=["verification"])

LIVENESS_PROMPTS = [
    "Look straight ahead, smile, and hold up 2 fingers",
    "Tilt your head slightly left and give a thumbs-up",
    "Look at the camera, blink once, and hold up 3 fingers",
    "Turn your face slightly right and smile clearly",
]


def _sign_challenge(user_id: str, prompt: str, exp_ts: int) -> str:
    body = json.dumps({"u": user_id, "p": prompt, "e": exp_ts}, sort_keys=True, separators=(",", ":"))
    sig = hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()
    b64 = base64.urlsafe_b64encode(body.encode("utf-8")).decode("ascii")
    return f"{b64}.{sig}"


def _verify_challenge(token: str, user_id: str) -> str:
    try:
        b64, sig = token.split(".", 1)
        body = base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8")
        expected = hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), body.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, sig):
            raise ValueError("Bad signature")
        obj = json.loads(body)
        if obj["u"] != user_id or obj["e"] < int(utcnow().timestamp()):
            raise ValueError("Expired or wrong user")
        return obj["p"]
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid or expired liveness challenge token. Please refresh camera prompt.")


def _decode_data_url(raw: str) -> bytes:
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1]
    try:
        data = base64.b64decode(raw)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload")
    if len(data) < 200 or len(data) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image size out of valid bounds")
    return data


class SubmitVerificationRequest(BaseModel):
    id_card_base64: str = Field(min_length=100)
    selfie_base64: str = Field(min_length=100)
    liveness_challenge_token: str
    capture_source: str = Field(default="live_camera")


@router.get("/challenge")
def get_liveness_challenge(user: User = Depends(require_college_user)):
    prompt = random.choice(LIVENESS_PROMPTS)
    exp = int((utcnow() + timedelta(minutes=10)).timestamp())
    return {
        "prompt": prompt,
        "challenge_token": _sign_challenge(user.id, prompt, exp),
        "expires_at_epoch": exp,
        "camera_only": True,
    }


@router.post("/submit", status_code=status.HTTP_201_CREATED)
def submit_verification(
    payload: SubmitVerificationRequest,
    user: User = Depends(require_college_user),
    db: Session = Depends(get_db),
):
    if payload.capture_source != "live_camera":
        raise HTTPException(
            status_code=400,
            detail="Gallery uploads are strictly forbidden. Capture ID card and selfie live with the in-app camera.",
        )

    prompt = _verify_challenge(payload.liveness_challenge_token, user.id)
    id_bytes = _decode_data_url(payload.id_card_base64)
    selfie_bytes = _decode_data_url(payload.selfie_base64)

    report = analyze_id_and_selfie(
        id_bytes=id_bytes,
        selfie_bytes=selfie_bytes,
        expected_name=user.name,
        expected_college_name=user.college.name if user.college else "",
        expected_college_domain=user.college.domain if user.college else "",
        liveness_prompt=prompt,
    )

    id_enc_path = save_encrypted_file(id_bytes, subfolder="id_cards", ext="jpg")
    selfie_enc_path = save_encrypted_file(selfie_bytes, subfolder="selfies", ext="jpg")

    ver = IdVerification(
        user_id=user.id,
        id_card_file_path=id_enc_path,
        selfie_file_path=selfie_enc_path,
        liveness_prompt=prompt,
        liveness_challenge_token=payload.liveness_challenge_token[:120],
        heuristic_report=report,
        status="pending_review",
    )
    db.add(ver)
    user.verification_status = "pending_review"
    user.verification_note = None
    db.flush()

    notify_all_founders(
        db,
        category="id_verification_queue",
        title="New ID Verification in Queue",
        body=f"{user.name} ({user.email}) submitted live ID & selfie for review.",
        data={"verification_id": ver.id, "user_id": user.id},
    )
    db.commit()

    return {
        "id": ver.id,
        "status": ver.status,
        "heuristic_report": report,
        "submitted_at": ver.submitted_at.isoformat(),
    }


@router.get("/status")
def get_my_verification_status(
    user: User = Depends(require_college_user),
    db: Session = Depends(get_db),
):
    latest = db.scalar(
        select(IdVerification)
        .where(IdVerification.user_id == user.id)
        .order_by(IdVerification.submitted_at.desc())
    )
    return {
        "verification_status": user.verification_status,
        "verification_note": user.verification_note,
        "latest_submission": (
            {
                "id": latest.id,
                "status": latest.status,
                "liveness_prompt": latest.liveness_prompt,
                "heuristic_report": latest.heuristic_report,
                "review_reason": latest.review_reason,
                "submitted_at": latest.submitted_at.isoformat(),
                "reviewed_at": latest.reviewed_at.isoformat() if latest.reviewed_at else None,
            }
            if latest
            else None
        ),
    }


@router.get("/{verification_id}/image/{kind}")
def get_encrypted_id_image(
    verification_id: str,
    kind: str,
    event_id: str | None = Query(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if kind not in ("id_card", "selfie"):
        raise HTTPException(status_code=400, detail="kind must be id_card or selfie")

    ver = db.get(IdVerification, verification_id)
    if not ver:
        raise HTTPException(status_code=404, detail="Verification record not found")

    context: str | None = None
    context_ref: str | None = None

    if user.role == "founder":
        context = "founder_review"
    elif user.id == ver.user_id:
        context = "self_view"
    elif event_id and kind == "id_card":
        # Event coordinators (faculty or student) may view the ID card during active QR/OD check-in
        ev = db.get(Event, event_id)
        if ev and ev.college_id == user.college_id:
            coord = db.scalar(
                select(ClubMembership).where(
                    ClubMembership.club_id == ev.club_id,
                    ClubMembership.user_id == user.id,
                    ClubMembership.status == "active",
                    ClubMembership.role.in_(("faculty_coordinator", "student_coordinator")),
                )
            )
            reg = db.scalar(
                select(Registration).where(
                    Registration.event_id == ev.id,
                    Registration.user_id == ver.user_id,
                    Registration.status == "confirmed",
                )
            )
            if coord and reg:
                context = "od_qr_scan"
                context_ref = ev.id

    if not context:
        raise HTTPException(status_code=403, detail="Unauthorized to view encrypted ID image")

    file_path = ver.id_card_file_path if kind == "id_card" else ver.selfie_file_path
    try:
        raw_bytes = read_encrypted_file(file_path)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Encrypted file not found")

    # Immutable access log every single time an ID image is viewed
    db.add(
        IdImageAccessLog(
            viewer_user_id=user.id,
            target_user_id=ver.user_id,
            verification_id=ver.id,
            image_kind=kind,
            context=context,
            context_ref_id=context_ref,
        )
    )
    db.commit()

    media_type = "image/png" if raw_bytes[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg"
    return Response(
        content=raw_bytes,
        media_type=media_type,
        headers={"Cache-Control": "no-store, private"},
    )
