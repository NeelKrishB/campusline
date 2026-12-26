import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

from app.core.config import settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=10)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_secure_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def create_access_token(user_id: str, role: str, college_id: str | None, session_id: str) -> str:
    now = utcnow()
    payload = {
        "sub": user_id,
        "role": role,
        "cid": college_id,
        "sid": session_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
        "type": "access",
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=["HS256"])


def sign_qr_ticket(
    *,
    registration_id: str,
    event_id: str,
    user_id: str | None,
    college_id: str,
    verification_id: str | None,
    ticket_kind: str = "event",
) -> tuple[str, str]:
    """
    Create a deterministic, fixed, tamper-proof signed QR ticket bound to the
    participant's college ID verification record (theatre-ticket style, non-rotating).
    Returns (encoded_payload_string, signature_hex).
    """
    payload_obj = {
        "v": 1,
        "k": ticket_kind,
        "rid": registration_id,
        "eid": event_id,
        "uid": user_id,
        "cid": college_id,
        "vid": verification_id,
    }
    canonical = json.dumps(payload_obj, sort_keys=True, separators=(",", ":"))
    sig = hmac.new(
        settings.QR_SIGNING_SECRET.encode("utf-8"),
        canonical.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    b64_payload = base64.urlsafe_b64encode(canonical.encode("utf-8")).decode("ascii")
    qr_string = f"CL1.{b64_payload}.{sig}"
    return qr_string, sig


def verify_qr_ticket(qr_string: str) -> dict[str, Any] | None:
    try:
        parts = qr_string.strip().split(".")
        if len(parts) != 3 or parts[0] != "CL1":
            return None
        b64_payload, provided_sig = parts[1], parts[2]
        canonical = base64.urlsafe_b64decode(b64_payload.encode("ascii")).decode("utf-8")
        expected_sig = hmac.new(
            settings.QR_SIGNING_SECRET.encode("utf-8"),
            canonical.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        return json.loads(canonical)
    except Exception:
        return None


def compute_razorpay_signature(order_id: str, payment_id: str, secret: str | None = None) -> str:
    key = (secret or settings.RAZORPAY_KEY_SECRET or settings.RAZORPAY_WEBHOOK_SECRET).encode("utf-8")
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def verify_razorpay_signature(order_id: str, payment_id: str, signature: str) -> bool:
    expected = compute_razorpay_signature(order_id, payment_id)
    return hmac.compare_digest(expected, signature)


def compute_webhook_signature(raw_body: bytes, secret: str | None = None) -> str:
    key = (secret or settings.RAZORPAY_WEBHOOK_SECRET).encode("utf-8")
    return hmac.new(key, raw_body, hashlib.sha256).hexdigest()


def verify_webhook_signature(raw_body: bytes, signature: str) -> bool:
    expected = compute_webhook_signature(raw_body)
    return hmac.compare_digest(expected, signature)
