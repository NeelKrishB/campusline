import base64
import hashlib
import uuid
from pathlib import Path

from cryptography.fernet import Fernet

from app.core.config import settings


def _get_fernet() -> Fernet:
    raw_key = settings.FILE_ENCRYPTION_KEY.encode("utf-8")
    # Derive a guaranteed valid 32-byte url-safe base64 Fernet key via SHA-256
    digest = hashlib.sha256(raw_key).digest()
    fernet_key = base64.urlsafe_b64encode(digest)
    return Fernet(fernet_key)


def save_encrypted_file(data: bytes, subfolder: str = "id_docs", ext: str = "jpg") -> str:
    """Encrypt bytes at rest using Fernet (AES-CBC + HMAC-SHA256) in private vault."""
    vault = settings.vault_path / subfolder
    vault.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}.{ext}.enc"
    rel_path = f"{subfolder}/{filename}"
    full_path = settings.vault_path / rel_path
    token = _get_fernet().encrypt(data)
    full_path.write_bytes(token)
    return rel_path


def read_encrypted_file(rel_path: str) -> bytes:
    """Decrypt bytes from private vault. Never expose vault directory directly via HTTP."""
    safe_path = (settings.vault_path / rel_path).resolve()
    vault_root = settings.vault_path.resolve()
    if not str(safe_path).startswith(str(vault_root)):
        raise ValueError("Invalid vault path")
    if not safe_path.exists():
        raise FileNotFoundError(rel_path)
    encrypted = safe_path.read_bytes()
    return _get_fernet().decrypt(encrypted)
