# CampusLine — Plain-Language Code Guide (For Judge Q&A)

> Keep this handy during judging! Every backend and frontend file explained simply so Neel & Sruthi can confidently answer "How did you build X?" or "What happens if two people click Y at the same time?"

---

## 1. Backend (`backend/app/`)

### Core Infrastructure (`backend/app/core/`)
- **`config.py`**: Reads settings from `.env` (database URL, JWT secret, encryption key, Founder passwords, Razorpay & SMTP keys). Nothing secret is hardcoded.
- **`database.py`**: Connects FastAPI to PostgreSQL using SQLAlchemy 2.0 sessions.
- **`security.py`**: Handles password hashing (`bcrypt`), login JWT tokens, deterministic HMAC-SHA256 QR ticket signing (`sign_qr_ticket` / `verify_qr_ticket` — non-rotating theatre-ticket style), and Razorpay HMAC-SHA256 payment & webhook signature checks.
- **`storage.py`**: Private vault for College ID cards and selfies. Before saving any image to disk, it encrypts the bytes using Fernet (AES + HMAC) so even someone browsing the server hard drive cannot see the photos.
- **`deps.py`**: Server-side security guards checked on EVERY request (`get_current_user`, `require_founder`, `require_student`, `require_faculty`, `require_verified_college_user`). Also checks graduation cutoff and writes immutable audit logs.
- **`email.py`**: Sends real SMTP email if configured, and always logs a copy into the `dev_emails` table so you can test email verification & password reset live without needing email API keys.

### Database Models (`backend/app/models/`)
- **`accounts.py`**: `College` (approved domains + timezone), `PendingRegistration` (email verification buffer — `User` isn't created until the link is clicked!), `User`, `StudentProfile`, `FacultyProfile`, `UserSession` (revocable persistent login), `IdVerification`, and `IdImageAccessLog` (logs every view of an encrypted ID image).
- **`clubs.py`**: `Club`, `ClubMembership` (scoped strictly to ONE club!), `ClubApplication`, `ClubHandover` (prevents last faculty coordinator from stranding a club), and `ClubVisit` (puts recently visited clubs on top of the Ticket Counter).
- **`forums.py`**: `Forum` (`public`, `private_visible`, `private_hidden`), `ForumMember`, `ForumInviteLink` (expiring & revocable), `ForumMessage` (with unique `client_msg_id` so offline retries never duplicate messages), plus `ChatConversation` / `ChatMessage` for college DMs & groups.
- **`events.py`**: `Event`, `Team`, `TeamMember`, `TeammateListing`, `TeammateRequest`, `Registration` (with a PostgreSQL partial unique index blocking double-taps!), `Payment`, `PaymentWebhookEvent` (unique webhook event ID for idempotency!), `WaitlistEntry`, `SheetVersion`, and `AttendanceRecord` (with a PostgreSQL partial unique index blocking double QR scans in the same session!).
- **`fests.py`**: `Fest`, `FestRole`, `FestHandover`, `FestClubPermission` (limits sub-events per club), `FestPass` (`all_access`, `fixed_tier`, `choose_any_n`), and `FestPassPurchase`.
- **`safety.py`**: `AccountReport`, `UserBlock`, `MessageReport` (stores ONLY explicitly reported messages so Founders can never read unreported private chats!), `AuditLog`, `Notification`, `NotificationPreference`, and `SentReminder`.

### Services & Background Worker (`backend/app/services/` & `backend/app/workers/`)
- **`seat_engine.py`** *(Judges love this file!)*:
  - Uses PostgreSQL `SELECT ... FROM events WHERE id = :id FOR UPDATE` to lock the event row during seat checks.
  - When two students try to pay for the last seat simultaneously, the second transaction waits milliseconds for the lock, sees `available_seats == 0` (because the first student's 10-minute `payment_in_progress` hold already claimed it), and cleanly returns `409 Payment in progress`.
  - If a late webhook arrives after the 10-minute hold expired: it re-checks free seats under lock, confirms if a seat is available, or triggers an **automatic refund** (`auto_refunded_seat_unavailable`) if full!
- **`id_checks.py`**: Runs Pillow + NumPy Laplacian sharpness (blur), specular glare %, card framing crop, 2D FFT screen/printout moiré heuristic, and Tesseract OCR (name & college check), outputting a structured diagnostic report for the Founder Review Queue.
- **`ws_manager.py`**: Manages live WebSocket rooms for train carriage forums & DMs. When someone is removed from a forum, `ws_manager.kick_user(...)` immediately closes their live socket with code `4003`.
- **`workers/runner.py`**: Periodic background worker that releases expired 10-minute payment holds, cascades timed-out waitlist offers to #2 in line, handles incomplete team deadlines, sends 24h/1h reminders, and disables graduated student accounts.

### Routers (`backend/app/routers/`)
- **`auth.py`** · **`verification.py`** · **`founder.py`** · **`clubs.py`** · **`forums.py`** · **`chats.py`** · **`events.py`** · **`fests.py`** · **`sheets.py`** · **`qr_od.py`** · **`teammates.py`** · **`student_hub.py`** — each maps cleanly to one product domain and enforces college isolation (`college_id == user.college_id`) + role checks on every route.

---

## 2. Mobile & Web App (`mobile/src/`)

- **`theme/ThemeContext.tsx`**: Curated Day (sunlit travel paper) & Night (starlit twilight navy) themes following the phone setting + manual toggle.
- **`api/client.ts`**: Handles JWT storage (`SecureStore` on phones, `localStorage` on web), automatic refresh-token rotation, offline Wallet caching, and converting UTC timestamps into the college's timezone (`Intl.DateTimeFormat`).
- **`components/art/`** *(Our Travel Visuals — 100% original interactive SVG + Animated graphics, ZERO videos)*:
  - `CityRiverBackdrop.tsx`: Multi-layer London Eye riverside cityscape with drifting day clouds & gliding riverboats, or lit night skyline windows & river reflections, plus 2.5D parallax coupled to wheel rotation.
  - `FrontFerrisWheelArt.tsx`: Full front-view wheel shown when no events match filters.
  - `ParachuteBookingOverlay.tsx`: 3.6-second post-server-confirmation animation (pod door opens → traveler parachutes down over city → lands with "Booking Confirmed" → folds into Wallet ticket).
  - `TicketCounterArt.tsx`: Grand station counter with illustrated attendant tearing off a perforated club ticket (~1s, skippable).
  - `PlatformTrainTopView.tsx`: Top-down 30% train on rails + 70% platform floor with `Forums` and `Events` tiles.
  - `TrainCarriageArt.tsx`: Mahogany carriage interior with passing window scenery + non-blocking paper aeroplane flight on Send.
- **`screens/`**: `AuthScreen`, `VerificationScreen`, `EventsFerrisWheelScreen`, `EventDetailModal`, `WalletScreen`, `ClubsTicketCounterScreen`, `TrainChatModal`, `ChatsScreen`, `CalendarScreen`, `ProfileScreen`, `TeammatesModal`, `FestsModal`, `CreateEventModal`, `FounderDashboardScreen`.

---

## 3. Common Judge Questions & Crisp Answers

- **"What if a user hides/hacks the frontend button to read a hidden forum or register twice?"**
  - Every check is enforced server-side in FastAPI + PostgreSQL. Hidden forums return `404` even to the club's own Faculty Coordinator if not invited. Duplicate registrations are blocked both in code and by a PostgreSQL partial unique index (`uq_active_user_event_reg`).
- **"What if Razorpay sends the same webhook twice?"**
  - `payment_webhook_events.provider_event_id` has a database UNIQUE constraint, and `finalize_verified_payment` locks the payment row `FOR UPDATE` and returns idempotently if already captured.
- **"What if a student cancels or abandons checkout?"**
  - Failed checkout releases the seat immediately and offers it to Waitlist #1. Abandoned checkout releases automatically after 10 minutes via the background worker (and also lazily inside the next registration lock!).
- **"What if a coordinator restores an old version of the registration sheet?"**
  - Restore creates a *new* version number and only restores editable fields (notes/form answers/unpaid manual entries) — real payments, refunds, and QR attendance records are strictly protected and never overwritten or erased.
