# CampusLine

> **One scenic travel-themed mobile & web app replacing college WhatsApp groups, Google Forms, and fragile spreadsheets for clubs, fests, payments, QR check-in, and OD sheets.**

Built for **Neel & Sruthi** · Hackathon Theme: *Replacing Campus Workflows (Clubs & Events)*.

---

## 1. The Problem & Why Current Campus Tools Fail

| Current Tool | Where It Breaks Down in College Clubs & Fests | How CampusLine Fixes It |
|---|---|---|
| **WhatsApp Groups** | Outsiders join forwarded links; spam drowns announcements; removed members still see old chats; no distinction between public, volunteer, and hidden core teams; no verified college identity. | Approved college email domains (`@snuchennai.edu.in`) + live camera ID & selfie verification + 3-tier club forums (`Public`, `Private Visible` with expiring/revocable links, and strictly isolated `Private Hidden`) with instant WebSocket kick on removal. |
| **Google Forms** | No seat limits under concurrency (two people pay for the last seat); no real UPI/Razorpay server verification; duplicate submissions; fake screenshots of UPI receipts; manual team formation in chat. | PostgreSQL `SELECT ... FOR UPDATE` row locks + 10-minute `Payment in progress` seat holds + server-side HMAC-SHA256 Razorpay verification & idempotent webhooks + automatic refunds for late payments + built-in students-only **Look for Teammates**. |
| **Google Sheets** | Accidental edits wipe payment records; no audit trail; exporting On-Duty (OD) lists requires manual cross-checking of ID cards; students with dead phones get stuck; duplicate QR/entry fraud. | Versioned registration sheet with **Safe Restore** (never erases real payments, refunds, or attendance, and never oversells seats) + fixed signed QR tickets linked to each student's encrypted College ID + atomic single-use-per-session OD check-in with CSV/Excel export. |

---

## 2. Architecture & Tech Stack (Zero BaaS — 100% Self-Hosted)

No Firebase, Supabase, or third-party BaaS is used anywhere.

- **Mobile & Web App (`mobile/`)**: **Expo SDK 58 (React Native 0.88.2 + React 19.3 + TypeScript)** — single codebase for **iPhone (Xcode 27 / iOS 27 UIScene lifecycle)**, **Android (APK / Android Studio / Gradle 9.4)**, and **Web**.
  - Full iOS 27 UIKit Scene Lifecycle adoption (`AppDelegate.swift` conforming to `ExpoAppDelegate, ExpoReactNativeFactoryProvider`, `SceneDelegate.swift` subclassing `ExpoAppSceneDelegate`, and `UIApplicationSceneManifest` in `Info.plist`).
  - **Cinematic Real-Time 3D Engine (`expo-gl` + `three` + `GLTFLoader`)**: Full 3D London Eye + Thames + Westminster/Big Ben world, 3D Parachutist booking confirmation, 3D Grand Station Ticket Counter & rigged attendant, 3D Railway Platform & Express Train, and 3D Train Carriage Interior with 3D paper-aeroplane chat — powered by 5 original **Blender 4.0.2** `.blend` + `.glb` rigged assets (`mobile/assets/3d/`).
  - Genuine offline scannable QR codes (`qrcode` + SVG) & offline-cached Apple Wallet tickets (`AsyncStorage` + `expo-secure-store`).
- **Backend API (`backend/`)**: **FastAPI (Python 3.12)** + **PostgreSQL 16** + **SQLAlchemy 2.0** + **Alembic** migrations + **WebSockets**.
- **Background Job Worker (`backend/app/workers/runner.py`)**: Releases expired 10-minute seat holds, cascades timed-out waitlist offers to the next student, enforces incomplete team deadlines, sends 24h/1h/deadline reminders, and disables graduated student accounts.
- **Private Encrypted File Storage (`backend/app/core/storage.py`)**: College ID photos and live selfies are encrypted at rest with **Fernet (AES + HMAC-SHA256)** outside any public folder, streamed only after server-side authorization, and every view writes an immutable row in `id_image_access_logs`.
- **Open-Source Live ID Pipeline (`backend/app/services/id_checks.py`)**: Pillow + NumPy (Laplacian blur, specular glare, crop/aspect ratio, 2D FFT screen/printout moiré heuristic) + **Tesseract OCR** for name & college checks, routing uncertain cases to the **Founder Review Queue**.

Full schema, permission table, API list, and screen map live in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Plain-English explanation of every module for judge Q&A lives in [`docs/PLAIN_LANGUAGE_CODE_GUIDE.md`](docs/PLAIN_LANGUAGE_CODE_GUIDE.md).

---

## 3. Demo Accounts (Sample Data Only)

All timestamps are stored in UTC on PostgreSQL and displayed in the college's timezone (`Asia/Kolkata`).

| Role | Email | Password | Highlights to Try |
|---|---|---|---|
| **Student** | `priya@snuchennai.edu.in` | `Campus@123` | Spin Ferris Wheel, register & watch Parachute Drop, Apple Wallet offline QR, Look for Teammates, Ticket Counter, Train Chat |
| **Student Coordinator (Club Head)** | `arjun@snuchennai.edu.in` | `Campus@123` | Create events, edit/restore Sheet Versions, scan QR & export OD Excel, manage Hidden Forum |
| **Faculty Coordinator** | `dr.ananya@snuchennai.edu.in` | `Campus@123` | Create clubs ("New Ticket"), disable payments club-wide, appoint student titles, test last-coordinator handover lock, create Fests & Passes |
| **Faculty Advisor (View-Only)** | `prof.karthik@snuchennai.edu.in` | `Campus@123` | View CodeCraft private visible forum & applications (mutations blocked 403), accept incoming handover |
| **Founders (Seeded from `.env`)** | `neel@campusline.dev` / `sruthi@campusline.dev` / `admin@campusline.dev` | `NeelFounder!2026` / `SruthiFounder!2026` / `AdminFounder!2026` | Approve Kavya in ID Review Queue, inspect reported messages ONLY, manage domains, run Graduation Sweep, view Audit Log |
| **Second College (Isolation Demo)** | `dev@demo.edu.in` | `Campus@123` | Sees ONLY Demo College clubs & events — completely isolated from SNU Chennai |

---

## 4. Quick Setup on Your Laptop (Mac & Windows)

### Option A — Fastest: Docker Compose (Mac or Windows)
1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Start PostgreSQL + FastAPI + Worker + Seed Data:
   ```bash
   docker compose up --build
   ```
4. Open **`http://localhost:8000`** in your browser (or build the web bundle first via `cd mobile && npm install && npm run build:web`, or run `cd mobile && npx expo start --web`).

### Option B — Native on Mac (Xcode 27 + iPhone running iOS 27+)
```bash
# 1. Start backend + PostgreSQL + seed data
./scripts/start_mac.sh

# 2. In a second terminal, install JS dependencies + CocoaPods and run on iPhone (no EAS needed!)
cd mobile
npm ci
cd ios
pod install --repo-update
cd ..
npx expo run:ios --device
```
> If you prefer launching from Xcode directly, open `mobile/ios/CampusLine.xcworkspace` (never `.xcodeproj`), select your Apple Development Signing Team under **Signing & Capabilities**, choose your connected iPhone, and press **Run (⌘R)**. If you ever edit `mobile/app.json`, re-sync native projects with `npx expo prebuild --platform ios --clean` before `pod install`.
> **Tip for iPhone over Wi-Fi**: Find your Mac's local Wi-Fi IP (`ipconfig getifaddr en0`, e.g. `192.168.1.12`), tap **Server** at top-left of the CampusLine Login screen on your iPhone, and enter `http://192.168.1.12:8000`.

### Option C — Native on Windows HP (Android Studio + Android APK)
```powershell
# 1. Start backend + PostgreSQL + seed data
.\scripts\start_windows.ps1

# 2. Build & install Android APK locally (no EAS needed!)
cd mobile
npm ci
cd android
.\gradlew.bat assembleRelease
# APK output: mobile\android\app\build\outputs\apk\release\app-release.apk
```
> You can also run `npx expo run:android` with your Android phone plugged in via USB debugging, or install the prebuilt APK directly on your Android phone and point the **Server** URL on the Login screen to `http://<YOUR_LAPTOP_WIFI_IP>:8000`. If you modify `mobile/app.json`, run `npx expo prebuild --platform android --clean` first.

### Optional: Real Credentials (`.env`)
Everything works out-of-the-box without external keys using the built-in signed Razorpay Test Checkout Simulator and Built-in Dev Email Inbox. When you want real test services, simply edit `.env`:
- **Razorpay Test Mode**: Set `RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET=...`, `RAZORPAY_WEBHOOK_SECRET=...`.
- **Real SMTP Email**: Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`.
- **Cloud Live Link**: Push repo to GitHub and connect `render.yaml` on Render (or any Docker host) — `alembic upgrade head && python -m app.seed` runs automatically.

---

## 5. Automated Verification & Tests

Run the full 16-test PostgreSQL concurrency & security suite:
```bash
cd backend
.venv/bin/pytest -v
```
Tests verify every Section 14 must-pass rule against real PostgreSQL row locks:
1. Two users concurrently paying for the last seat → strictly one proceeds (`201` vs `409`).
2. Repeated Razorpay webhooks → strictly one registration & payment ledger row.
3. Failed or abandoned payment → seat freed; late payment after expiry → auto-refunded if full.
4. Waitlist offer expires → worker cascades offer to next person in line.
5. Concurrent dual-scanner QR check-in → only one accepts; ID card view audit-logged.
6. Hidden forum & other club's private data → unreachable even via direct API calls (`404`/`403`).
7. Last faculty coordinator → blocked from leaving (`409`) until handover is accepted.
8. Restoring a registration sheet version → creates new version while keeping payments & attendance intact.
9. Multi-college isolation → College A cannot read College B's events, clubs, profiles, or people search.

---

## 6. Known Limits & Honest Engineering Notes

- **ID / Face Matching**: Uses lightweight open-source heuristics (Laplacian blur, specular glare, aspect crop, 2D FFT screen-moiré check, and Tesseract OCR) combined with human Founder verification in the Review Queue rather than heavy GPU biometric models, keeping laptop RAM low and openly avoiding false confidence against printed/AI fakes.
- **WebSockets Scaling**: The current in-memory `ConnectionManager` supports single-node laptop/hackathon deployments; horizontal multi-worker cloud scaling would swap the pub/sub bus to Redis.
- **Push Notifications**: Expo Push tokens are stored in `notification_preferences` and critical events (payments, cancellations, waitlist offers) also dispatch email alerts; sending live APNs/FCM pushes requires adding an Expo push relay call in production.
- **Local Laptop Access**: When running on your laptop, phones must be on the same Wi-Fi network (or exposed via a free tunnel like `cloudflared tunnel --url http://localhost:8000` for judges on mobile data).

---

## 7. Open-Source Credits & Licences

- **FastAPI** (MIT), **SQLAlchemy** (MIT), **Alembic** (MIT), **Pydantic** (MIT), **PostgreSQL** (PostgreSQL Licence), **psycopg** (LGPL-3.0)
- **Pillow** (MIT-CMU), **NumPy** (BSD-3-Clause), **Tesseract OCR / pytesseract** (Apache-2.0), **cryptography** (Apache-2.0/BSD), **openpyxl** (MIT), **bcrypt** (Apache-2.0), **PyJWT** (MIT)
- **Expo / React Native** (MIT), **react-native-svg** (MIT), **qrcode** (MIT), **@expo/vector-icons** (MIT)

---

## 8. Disclosure of AI Coding Tools

In full transparency for hackathon judging: **Google Antigravity (AI coding assistant)** was used to help design, scaffold, implement, and test the CampusLine backend, database migrations, travel-themed SVG UI scenes, automated pytest concurrency suite, and documentation. All requirements, feature decisions, user workflows, and architectural choices were specified and directed by Neel and Sruthi.
