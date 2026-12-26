import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.database import SessionLocal
from app.routers import auth, chats, clubs, events, fests, forums, founder, qr_od, sheets, student_hub, teammates, verification
from app.workers.runner import run_worker_tick


async def _dev_background_loop() -> None:
    """When running single-process on a laptop without a separate worker terminal, run sweeps smoothly."""
    while True:
        await asyncio.sleep(settings.WORKER_POLL_INTERVAL_SECONDS)
        db = SessionLocal()
        try:
            run_worker_tick(db)
        except Exception:
            db.rollback()
        finally:
            db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = None
    if settings.DEV_MODE and settings.APP_ENV != "test":
        task = asyncio.create_task(_dev_background_loop())
    try:
        yield
    finally:
        if task:
            task.cancel()


app = FastAPI(
    title="CampusLine API",
    description="Self-hosted FastAPI + PostgreSQL backend for college clubs, forums, events, fests, payments, and OD attendance.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(verification.router)
app.include_router(founder.router)
app.include_router(clubs.router)
app.include_router(forums.router)
app.include_router(chats.router)
app.include_router(events.router)
app.include_router(fests.router)
app.include_router(sheets.router)
app.include_router(qr_od.router)
app.include_router(teammates.router)
app.include_router(student_hub.router)


@app.get("/api/health")
def health():
    return {"status": "ok", "app": "CampusLine", "dev_mode": settings.DEV_MODE}
