import os

os.environ["APP_ENV"] = "test"
os.environ["DEV_MODE"] = "true"
os.environ["DATABASE_URL"] = "postgresql+psycopg://campusline:campusline_dev@localhost:5432/campusline_test"

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.database import Base, SessionLocal, engine
from app.main import app
from app.seed import seed_all


@pytest.fixture(scope="session", autouse=True)
def setup_test_db():
    # Clean and re-seed test database once per session
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        seed_all(db)
    finally:
        db.close()
    yield


@pytest.fixture()
def client():
    with TestClient(app) as c:
        yield c
