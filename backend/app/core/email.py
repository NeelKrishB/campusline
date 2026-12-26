import smtplib
from email.message import EmailMessage
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.safety import DevEmail


def send_email(
    db: Session,
    *,
    to_email: str,
    subject: str,
    body_text: str,
    category: str = "general",
    action_url: str | None = None,
) -> DevEmail:
    """
    Send email via SMTP when configured, and persist a copy in dev_emails so local
    development and hackathon demos have a built-in Dev Email Inbox without needing keys.
    """
    record = DevEmail(
        to_email=to_email.lower(),
        subject=subject,
        body_text=body_text,
        action_url=action_url,
        category=category,
    )
    db.add(record)
    db.flush()

    if settings.SMTP_HOST:
        try:
            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = settings.SMTP_FROM
            msg["To"] = to_email
            msg.set_content(body_text)
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
                server.starttls()
                if settings.SMTP_USER:
                    server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                server.send_message(msg)
        except Exception:
            # Do not crash core transaction if SMTP fails; email stays logged for retry
            pass

    return record
