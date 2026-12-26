from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
LOCAL_ENV = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=[str(ROOT_ENV), str(LOCAL_ENV)],
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    DEV_MODE: bool = True
    API_HOST: str = "0.0.0.0"
    API_PORT: int = 8000
    FRONTEND_URL: str = "http://localhost:8081"
    ALLOWED_ORIGINS: str = "*"

    DATABASE_URL: str = "postgresql+psycopg://campusline:campusline_dev@localhost:5432/campusline"
    TEST_DATABASE_URL: str = "postgresql+psycopg://campusline:campusline_dev@localhost:5432/campusline_test"

    JWT_SECRET_KEY: str = "campusline-dev-jwt-secret-change-in-production-9f8a7b6c5d4e"
    QR_SIGNING_SECRET: str = "campusline-dev-qr-hmac-secret-change-in-production-3a2b1c"
    FILE_ENCRYPTION_KEY: str = "campusline-dev-file-encryption-secret"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    FOUNDER_NEEL_EMAIL: str = "neel@campusline.dev"
    FOUNDER_NEEL_PASSWORD: str = "NeelFounder!2026"
    FOUNDER_SRUTHI_EMAIL: str = "sruthi@campusline.dev"
    FOUNDER_SRUTHI_PASSWORD: str = "SruthiFounder!2026"
    FOUNDER_ADMIN_EMAIL: str = "admin@campusline.dev"
    FOUNDER_ADMIN_PASSWORD: str = "AdminFounder!2026"

    PRIVATE_VAULT_DIR: str = "./private_vault"

    RAZORPAY_KEY_ID: str = ""
    RAZORPAY_KEY_SECRET: str = ""
    RAZORPAY_WEBHOOK_SECRET: str = "campusline-dev-razorpay-webhook-secret"

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = "CampusLine <noreply@campusline.dev>"

    WORKER_POLL_INTERVAL_SECONDS: int = 15
    SEAT_HOLD_MINUTES: int = 10

    @property
    def cors_origins(self) -> list[str]:
        if self.ALLOWED_ORIGINS.strip() == "*":
            return ["*"]
        return [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]

    @property
    def vault_path(self) -> Path:
        p = Path(self.PRIVATE_VAULT_DIR)
        if not p.is_absolute():
            p = Path(__file__).resolve().parents[2] / p
        p.mkdir(parents=True, exist_ok=True)
        return p


settings = Settings()
