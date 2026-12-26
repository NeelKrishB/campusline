#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
fi

echo "==> Starting PostgreSQL (make sure Postgres 16 is running locally or via Docker)"
cd backend
if [ ! -d ".venv" ]; then
  python3 -m venv .venv
fi
.venv/bin/pip install -r requirements.txt -q
.venv/bin/alembic upgrade head
.venv/bin/python -m app.seed

LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "localhost")
echo ""
echo "=========================================================="
echo " CampusLine API + Web is starting!"
echo " Laptop Browser : http://localhost:8000"
echo " Phones on Wi-Fi: http://${LAN_IP}:8000"
echo " API Docs       : http://localhost:8000/docs"
echo "=========================================================="
echo ""
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
