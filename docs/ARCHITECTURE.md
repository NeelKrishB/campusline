# CampusLine — Architecture Blueprint

> Prepared for Neel & Sruthi — Complete Data Model, Permission Matrix, API Contract, Screen Map, and Edge-Case Assumptions.

---

## 1. System Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────┐
│                   Expo App (React Native + TypeScript)               │
│            Single Codebase: iOS (Xcode) · Android (APK) · Web        │
│   Travel-Theme Illustrated 2.5D UI · Offline Ticket Wallet · WS      │
└───────────────────┬───────────────────────────────┬──────────────────┘
                    │ HTTPS / REST (JWT)            │ WebSocket (WSS)
┌───────────────────▼───────────────────────────────▼──────────────────┐
│                     FastAPI Backend (Python 3.12)                    │
│  Auth & Verification · Clubs & Forums · Events & Fests · Payments    │
│  QR/OD Engine · Versioned Sheets · Teammate Finder · Founder Admin   │
├──────────────────────┬────────────────────────┬──────────────────────┤
│   PostgreSQL 16      │  Background Job Worker │  Encrypted Storage   │
│  (ACID + FOR UPDATE  │  (Seat holds, Waitlist │  (AES-256 / Fernet   │
│   row locks + UTC)   │   expiry, Reminders,   │   ID/Selfie vault +  │
│                      │   Graduation sweep)    │   access audit log)  │
└──────────────────────┴────────────────────────┴──────────────────────┘
```

### Core Engineering Invariants
1. **Strict College Multi-Tenancy**: Every user (except cross-college Founders) belongs to exactly one `college_id`. Every query filters by `college_id == current_user.college_id` server-side. Cross-college resource lookups return `404 Not Found` (never leaking existence).
2. **UTC Everywhere on Server**: All timestamps are stored as `TIMESTAMP WITH TIME ZONE` in UTC. Every API response includes college timezone metadata (`college.timezone`, e.g., `Asia/Kolkata`), and the client displays all dates/times in the college's timezone.
3. **Server-Side Authorization Only**: Every mutating and private-read endpoint checks role, college ownership, club membership, forum visibility/invite status, and verification status on the server.
4. **Transactional Seat & Slot Safety**: Last-seat booking, waitlist promotion, late-payment reconciliation, teammate last-slot join, and QR attendance acceptance all execute inside PostgreSQL transactions using `SELECT ... FOR UPDATE` row locks + database unique constraints.

---

## 2. Relational Data Model (PostgreSQL)

### 2.1 Multi-College, Accounts & Verification
| Table | Key Columns & Constraints |
|---|---|
| `colleges` | `id (UUID PK)`, `name`, `domain (UNIQUE, lowercase)`, `timezone (IANA, e.g. Asia/Kolkata)`, `is_approved (bool)`, `created_at` |
| `pending_registrations` | `id`, `college_id (FK)`, `email (UNIQUE)`, `password_hash`, `account_type (student\|faculty_management)`, `profile_payload (JSONB)`, `token_hash (UNIQUE)`, `expires_at`, `consumed_at` |
| `users` | `id (UUID PK)`, `college_id (FK nullable for founders)`, `email (UNIQUE)`, `password_hash`, `role (student\|faculty_management\|founder)`, `name`, `avatar_url`, `is_disabled`, `disabled_reason`, `verification_status (unverified\|pending_review\|verified\|rejected\|retake_required)`, `verification_note`, `created_at` |
| `student_profiles` | `user_id (PK, FK)`, `reg_number`, `batch`, `graduation_year`, `stream`, `stream_other`, `specialization`, `class_section`, `headline`, `bio`, `skills (JSONB)`, `certifications (JSONB)`, `experience (JSONB)`, `internships (JSONB)` |
| `faculty_profiles` | `user_id (PK, FK)`, `title`, `title_other`, `employee_id`, `faculty_type (faculty\|management)`, `department`, `designation`, `designation_other` |
| `user_sessions` | `id`, `user_id (FK)`, `refresh_token_hash (UNIQUE)`, `device_info`, `expires_at`, `revoked_at`, `created_at` |
| `password_reset_tokens` | `id`, `user_id (FK)`, `token_hash (UNIQUE)`, `expires_at`, `consumed_at` |
| `id_verifications` | `id`, `user_id (FK)`, `id_card_file_path (encrypted)`, `selfie_file_path (encrypted)`, `liveness_prompt`, `heuristic_report (JSONB: blur, glare, crop, ocr_text, name_match, college_match, screen_spoof_score)`, `status (pending_review\|approved\|rejected\|retake_required)`, `reviewed_by (FK)`, `review_reason`, `submitted_at`, `reviewed_at` |
| `id_image_access_logs` | `id`, `viewer_user_id (FK)`, `target_user_id (FK)`, `verification_id (FK)`, `context (founder_review\|od_qr_scan\|self_view)`, `context_ref_id`, `viewed_at` |

### 2.2 Safety, Reporting & Founder Audit
| Table | Key Columns & Constraints |
|---|---|
| `account_reports` | `id`, `reporter_id (FK)`, `reported_user_id (FK)`, `college_id (FK)`, `reason`, `details`, `status (open\|resolved\|dismissed)`, `resolved_by`, `resolution_note`, `created_at` |
| `user_blocks` | `blocker_id (FK)`, `blocked_id (FK)`, `created_at`, `PK(blocker_id, blocked_id)` |
| `message_reports` | `id`, `reporter_id (FK)`, `source_type (forum\|dm\|group)`, `message_id`, `reported_sender_id (FK)`, `message_snapshot_text`, `message_sent_at`, `reason`, `status (open\|resolved\|dismissed)`, `resolved_by`, `resolution_note`, `created_at` |
| `audit_logs` | `id`, `actor_user_id (FK)`, `action`, `target_type`, `target_id`, `metadata (JSONB)`, `created_at` |
| `dev_emails` | `id`, `to_email`, `subject`, `body_text`, `body_html`, `action_url`, `category`, `sent_at` (used in dev mode & also logs outbound critical emails) |

### 2.3 Clubs, Roles, Applications & Handovers
| Table | Key Columns & Constraints |
|---|---|
| `clubs` | `id`, `college_id (FK)`, `name`, `slug`, `tagline`, `description`, `accent_color`, `join_mode (open\|application)`, `application_form_schema (JSONB)`, `payments_disabled (bool)`, `created_by (FK)`, `created_at` |
| `club_memberships` | `id`, `club_id (FK)`, `user_id (FK)`, `role (faculty_coordinator\|advisor\|student_coordinator\|member)`, `custom_title`, `status (active\|removed)`, `joined_at`, `UNIQUE(club_id, user_id)` |
| `club_applications` | `id`, `club_id (FK)`, `user_id (FK)`, `answers (JSONB)`, `status (pending\|approved\|rejected)`, `reviewed_by`, `review_note`, `created_at` |
| `club_handovers` | `id`, `club_id (FK)`, `from_user_id (FK)`, `to_user_id (FK)`, `status (pending\|accepted\|declined\|cancelled)`, `created_at`, `responded_at` |
| `club_visits` | `user_id (FK)`, `club_id (FK)`, `last_visited_at`, `PK(user_id, club_id)` (powers "recently visited clubs on top" on Ticket Counter) |

### 2.4 Forums & Chat (Forums, DMs, Groups)
| Table | Key Columns & Constraints |
|---|---|
| `forums` | `id`, `club_id (FK)`, `college_id (FK)`, `name`, `description`, `visibility (public\|private_visible\|private_hidden)`, `posting_mode (everyone\|admins_only)`, `created_by (FK)`, `created_at` |
| `forum_members` | `id`, `forum_id (FK)`, `user_id (FK)`, `is_forum_admin (bool)`, `can_manage_members (bool)`, `invited_by (FK)`, `status (active\|removed)`, `joined_at`, `removed_at`, `UNIQUE(forum_id, user_id)` |
| `forum_invite_links` | `id`, `forum_id (FK)`, `created_by (FK)`, `token (UNIQUE)`, `expires_at`, `max_uses`, `use_count`, `revoked_at`, `created_at` |
| `forum_messages` | `id`, `forum_id (FK)`, `sender_id (FK)`, `client_msg_id`, `content`, `created_at`, `UNIQUE(forum_id, sender_id, client_msg_id)` |
| `forum_read_states` | `forum_id (FK)`, `user_id (FK)`, `last_read_at`, `PK(forum_id, user_id)` |
| `chat_conversations` | `id`, `college_id (FK)`, `type (dm\|group)`, `name (nullable for DM)`, `created_by (FK)`, `created_at` |
| `chat_participants` | `conversation_id (FK)`, `user_id (FK)`, `is_admin (bool)`, `status (active\|left\|removed)`, `last_read_at`, `PK(conversation_id, user_id)` |
| `chat_messages` | `id`, `conversation_id (FK)`, `sender_id (FK)`, `client_msg_id`, `content`, `created_at`, `UNIQUE(conversation_id, sender_id, client_msg_id)` |

### 2.5 Fests, Passes & Events
| Table | Key Columns & Constraints |
|---|---|
| `fests` | `id`, `college_id (FK)`, `name`, `description`, `start_at`, `end_at`, `od_mode (per_day\|per_sub_event)`, `max_total_sub_events`, `status (draft\|published\|cancelled)`, `created_by (FK)` |
| `fest_roles` | `id`, `fest_id (FK)`, `user_id (FK)`, `role (faculty_coordinator\|advisor\|student_coordinator)`, `custom_title`, `status (active\|removed)`, `UNIQUE(fest_id, user_id)` |
| `fest_handovers` | `id`, `fest_id (FK)`, `from_user_id (FK)`, `to_user_id (FK)`, `status (pending\|accepted\|declined\|cancelled)` |
| `fest_club_permissions` | `id`, `fest_id (FK)`, `club_id (FK)`, `max_sub_events`, `granted_by (FK)`, `UNIQUE(fest_id, club_id)` |
| `fest_passes` | `id`, `fest_id (FK)`, `name` (e.g. Gold/Silver/Bronze), `pass_type (all_access\|fixed_tier\|choose_any_n)`, `max_choices (nullable)`, `included_event_ids (JSONB)`, `fee_paise`, `total_quantity`, `sold_count` |
| `fest_pass_purchases` | `id`, `fest_pass_id (FK)`, `fest_id (FK)`, `user_id (FK)`, `status (payment_in_progress\|confirmed\|cancelled\|refunded)`, `selected_event_ids (JSONB)`, `qr_token`, `payment_id (FK)`, `created_at` |
| `events` | `id`, `college_id (FK)`, `club_id (FK)`, `fest_id (FK nullable)`, `created_by (FK)`, `status (draft\|published\|postponed\|cancelled)`, `title`, `description`, `poster_url`, `tags (JSONB)`, `start_at`, `end_at`, `venue`, `reg_open_at`, `reg_close_at`, `participation_type (individual\|team)`, `team_min_size`, `team_max_size`, `total_seats`, `blocked_seats`, `seat_count_mode (people\|teams)`, `team_payment_mode (leader_pays\|per_member)`, `team_incomplete_deadline_at`, `team_incomplete_policy`, `fee_paise`, `payment_override_enabled (bool nullable)`, `payee_name`, `payee_details`, `custom_form_schema (JSONB)`, `key_dates (JSONB)`, `qr_enabled`, `od_enabled`, `external_reg_url`, `waitlist_enabled`, `waitlist_offer_minutes`, `resale_on_cancel_allowed`, `student_can_cancel`, `student_cancel_deadline_at`, `student_cancel_refundable`, `host_cancel_refundable`, `terms_accepted_by_host`, `created_at`, `updated_at` |
| `event_bookmarks` | `user_id (FK)`, `event_id (FK)`, `created_at`, `PK(user_id, event_id)` |
| `event_host_notification_prefs` | `event_id (FK)`, `user_id (FK)`, `on_registration`, `on_payment`, `on_failed_payment`, `on_cancellation`, `on_waitlist_movement`, `on_seats_full`, `daily_summary`, `PK(event_id, user_id)` |

### 2.6 Registrations, Teams, Payments, Waitlist, Sheets & OD
| Table | Key Columns & Constraints |
|---|---|
| `teams` | `id`, `event_id (FK)`, `name`, `leader_id (FK)`, `desired_size`, `is_listed_for_teammates`, `status (forming\|complete\|registered\|cancelled)`, `created_at` |
| `team_members` | `team_id (FK)`, `user_id (FK)`, `status (active\|left)`, `payment_status`, `joined_at`, `PK(team_id, user_id)` |
| `teammate_listings` | `id`, `event_id (FK)`, `user_id (FK)`, `team_id (FK nullable)`, `desired_size`, `note`, `is_active`, `created_at`, `UNIQUE(event_id, user_id)` |
| `teammate_requests` | `id`, `event_id (FK)`, `from_user_id (FK)`, `target_user_id (FK nullable)`, `target_team_id (FK nullable)`, `status (pending\|accepted\|declined\|joined\|closed)`, `created_at` |
| `registrations` | `id`, `event_id (FK)`, `college_id (FK)`, `user_id (FK nullable for manual external)`, `team_id (FK nullable)`, `source (app\|fest_pass\|host_manual)`, `status (payment_in_progress\|confirmed\|cancelled\|expired\|payment_failed\|refunded)`, `seat_units (int)`, `hold_expires_at`, `form_answers (JSONB)`, `accepted_terms_snapshot (JSONB)`, `manual_attendee_name`, `manual_attendee_reg_no`, `manual_attendee_email`, `host_notes`, `qr_code_payload`, `qr_signature`, `created_at`, `updated_at` |
| `payments` | `id`, `college_id (FK)`, `event_id (FK nullable)`, `fest_pass_purchase_id (FK nullable)`, `registration_id (FK nullable)`, `user_id (FK)`, `provider (razorpay\|razorpay_sim)`, `provider_order_id (UNIQUE)`, `provider_payment_id (UNIQUE nullable)`, `amount_paise`, `currency`, `status (created\|captured\|failed\|refunded\|auto_refunded_seat_unavailable)`, `refund_id`, `refund_reason`, `payee_snapshot (JSONB)`, `created_at`, `updated_at` |
| `payment_webhook_events` | `id`, `provider_event_id (UNIQUE)`, `event_type`, `payload (JSONB)`, `processed_at` (guarantees webhook idempotency) |
| `waitlist_entries` | `id`, `event_id (FK)`, `user_id (FK)`, `position`, `status (waiting\|offered\|accepted\|declined\|expired\|cancelled)`, `offer_expires_at`, `offered_seat_units`, `created_at` |
| `sheet_versions` | `id`, `event_id (FK)`, `version_number`, `edited_by (FK)`, `action (edit\|manual_add\|block_seats\|restore)`, `restored_from_version (nullable)`, `diff_summary`, `snapshot_rows (JSONB)`, `created_at` |
| `attendance_records` | `id`, `event_id (FK)`, `fest_id (FK nullable)`, `registration_id (FK)`, `user_id (FK nullable)`, `session_key`, `decision (accepted\|rejected)`, `reject_reason`, `scanned_by (FK)`, `scan_method (qr\|manual)`, `scanned_at`, `UNIQUE(registration_id, session_key)` (partial index where `decision = 'accepted'`) |

### 2.7 Notifications & Calendar Reminders
| Table | Key Columns & Constraints |
|---|---|
| `notifications` | `id`, `user_id (FK)`, `category`, `title`, `body`, `data (JSONB)`, `is_read`, `created_at` |
| `notification_preferences` | `user_id (PK, FK)`, `push_enabled`, `email_critical_enabled`, `reminder_24h`, `reminder_1h`, `deadline_reminders`, `expo_push_token` |
| `sent_reminders` | `user_id (FK)`, `event_id (FK)`, `reminder_key`, `sent_at`, `PK(user_id, event_id, reminder_key)` |

---

## 3. Server-Side Permission Matrix

| Capability | Student | Club Member | Student Coord | Advisor | Faculty Coord | Faculty/Mgmt (Non-member) | Founder |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Register with approved college domain | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ (seeded only) |
| View another college's clubs/events/users | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (dashboard) |
| Create a Club or Fest | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ |
| Manage Club Faculty/Advisor Roles | ❌ | ❌ | ❌ | ❌ | ✅ (own club) | ❌ | Reassign if stuck |
| Appoint/Remove Student Coordinators | ❌ | ❌ | ❌ | ❌ | ✅ (own club) | ❌ | ❌ |
| Disable/Enable Club Payments & Overrides | ❌ | ❌ | ❌ | ❌ | ✅ (own club) | ❌ | ❌ |
| Leave Club if ONLY Faculty Coordinator | — | — | — | — | ❌ (needs accepted handover) | — | Reassign |
| Approve Club Applications | ❌ | ❌ | ✅ (own club) | ❌ (view only) | ✅ (own club) | ❌ | ❌ |
| Create/Edit Club Events & Sheets | ❌ | ❌ | ✅ (own club) | ❌ (view only) | ✅ (own club) | ❌ | ❌ |
| Access Another Club's Drafts/Sheets/Private Forums | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Create Club Forums | ❌ | ❌ | ✅ (own club) | ❌ | ✅ (own club) | ❌ | ❌ |
| View `public` Forum (same college) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| View `private_visible` Forum | Only w/ invite | ✅ | ✅ | ✅ (view only) | ✅ | ❌ | ❌ |
| View `private_hidden` Forum | ❌ | Only if invited | Creator / Invited only | Only if invited | Creator / Invited only | ❌ | ❌ |
| Read Unreported Private DMs / Chats | Own only | Own only | Own only | Own only | Own only | Own only | ❌ NEVER |
| Read **Reported** Messages | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (reported only) |
| Access "Look for Teammates" | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Scan Event QR & View Student ID during Scan | ❌ | ❌ | ✅ (event club) | ❌ | ✅ (event club) | ❌ | ❌ |
| Approve/Reject ID Verifications & Domains | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

---

## 4. API Endpoint Summary

- **Auth & Users**: `POST /api/auth/register`, `POST /api/auth/verify-email`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/me`, `GET /api/colleges/approved`
- **Live ID Verification**: `GET /api/verification/challenge`, `POST /api/verification/submit`, `GET /api/verification/status`, `GET /api/verification/{id}/image/{kind}` (encrypted stream + audit log)
- **Founder Dashboard**: `GET /api/founder/overview`, `GET/POST/PATCH /api/founder/colleges`, `GET /api/founder/verifications`, `POST /api/founder/verifications/{id}/decision`, `GET /api/founder/reports/accounts`, `POST /api/founder/reports/accounts/{id}/resolve`, `GET /api/founder/reports/messages`, `POST /api/founder/reports/messages/{id}/resolve`, `GET /api/founder/users`, `POST /api/founder/users/{id}/disable`, `POST /api/founder/users/{id}/restore`, `POST /api/founder/graduation/run`, `POST /api/founder/clubs/{id}/reassign-coordinator`, `POST /api/founder/fests/{id}/reassign-coordinator`, `GET /api/founder/audit-logs`
- **Clubs & Roles**: `GET/POST /api/clubs`, `GET/PATCH /api/clubs/{id}`, `POST /api/clubs/{id}/visit`, `POST /api/clubs/{id}/join`, `POST /api/clubs/{id}/apply`, `GET /api/clubs/{id}/applications`, `POST /api/clubs/{id}/applications/{app_id}/decision`, `GET/POST/DELETE /api/clubs/{id}/roles`, `POST /api/clubs/{id}/leave`, `POST /api/clubs/{id}/handover`, `POST /api/clubs/{id}/handover/{hid}/respond`, `PATCH /api/clubs/{id}/payments`
- **Forums & Chats**: `GET/POST /api/clubs/{id}/forums`, `GET/PATCH /api/forums/{id}`, `GET/POST/DELETE /api/forums/{id}/members`, `POST /api/forums/{id}/invite-links`, `POST /api/forums/join-by-link/{token}`, `DELETE /api/forums/{id}/invite-links/{lid}`, `GET/POST /api/forums/{id}/messages`, `WS /ws/forums/{id}`, `GET /api/chats/users/search`, `GET/POST /api/chats`, `GET/POST /api/chats/{id}/messages`, `WS /ws/chats/{id}`, `POST /api/safety/block/{user_id}`, `DELETE /api/safety/block/{user_id}`, `POST /api/safety/report-account`, `POST /api/safety/report-message`
- **Events, Seats, Payments, Waitlist, Sheets**: `GET/POST /api/events`, `GET/PATCH /api/events/{id}`, `POST /api/events/{id}/publish`, `POST /api/events/{id}/postpone`, `POST /api/events/{id}/cancel`, `POST/DELETE /api/events/{id}/bookmark`, `POST /api/events/{id}/register`, `POST /api/payments/verify`, `POST /api/payments/webhook/razorpay`, `POST /api/payments/simulate/{order_id}` (dev test mode), `POST /api/registrations/{id}/cancel`, `GET /api/events/{id}/ledger`, `POST /api/events/{id}/waitlist/join`, `POST /api/waitlist/{id}/respond`, `GET /api/events/{id}/sheet`, `PATCH /api/events/{id}/sheet/rows/{reg_id}`, `POST /api/events/{id}/sheet/manual`, `PATCH /api/events/{id}/seats/block`, `GET /api/events/{id}/sheet/versions`, `POST /api/events/{id}/sheet/versions/{vid}/restore`, `GET /api/events/{id}/sheet/export?format=csv|xlsx`, `GET/PUT /api/events/{id}/host-notifications`
- **QR, Attendance & OD**: `GET /api/wallet/tickets`, `POST /api/events/{id}/scan/preview`, `POST /api/events/{id}/scan/decide`, `GET /api/events/{id}/scan/manual-search`, `GET /api/events/{id}/od-sheet`, `GET /api/events/{id}/od-sheet/export?format=csv|xlsx`
- **Teammate Finder (Students Only)**: `GET /api/events/{id}/teammates`, `POST /api/events/{id}/teammates/listing`, `DELETE /api/events/{id}/teammates/listing`, `POST /api/events/{id}/teammates/request`, `POST /api/teammates/requests/{rid}/accept`, `POST /api/teammates/requests/{rid}/decline`, `POST /api/teammates/requests/{rid}/join`, `POST /api/teams/{tid}/leave`
- **Fests & Passes**: `GET/POST /api/fests`, `GET/PATCH /api/fests/{id}`, `POST /api/fests/{id}/club-permissions`, `GET/POST /api/fests/{id}/passes`, `POST /api/fests/{id}/passes/{pid}/purchase`, `POST /api/fests/pass-purchases/{ppid}/select-events`
- **Calendar, Profiles, Notifications, Dev Inbox**: `GET /api/calendar`, `GET/PATCH /api/profiles/me`, `GET /api/profiles/{user_id}`, `GET /api/notifications`, `POST /api/notifications/{id}/read`, `GET/PUT /api/notifications/preferences`, `GET /api/dev/emails` (dev mode)

---

## 5. Screen Map (Expo Router / Tab + Modal Navigation)

1. **Auth Flow**: Landing (Animated Travel Horizon) -> Log In / Register (Student or Faculty/Mgmt) -> Email Verification (with Dev Inbox quick-verify helper) -> Live Camera ID + Liveness Selfie Capture -> Verification Status Banner -> Password Reset.
2. **Main Tabs (Student & Faculty/Mgmt)**:
   - **Events Tab (Ferris Wheel)**: Edge-on London Eye over animated day/night river skyline, swipeable glass pods, Today/This Week/Later spin strip, filter drawer, screen-reader list toggle, front-view empty wheel -> Event Detail Modal -> Registration / Team / Payment / Razorpay Checkout -> **Parachute Booking Confirmation** -> Wallet!
   - **Clubs Tab (Ticket Counter)**: Counter table with club ticket bunches (recent on top), search, Faculty "New Ticket" -> 1-second animated counter lady tear-off -> **Club Platform & Train (Top View)** -> Events (filtered Ferris Wheel) / Forums (Station Departure Board -> **Train Carriage Chat** with paper aeroplane send) / Club Management (roles, applications, handover, payment toggles).
   - **Calendar Tab**: Apple Calendar-style month/agenda with College vs Personal toggle, club/bookmark overlays, key dates & registration deadlines.
   - **Wallet Tab**: Apple Wallet-style stacked offline-cached passes & tickets with signed QR, status badges, and Fest Pass event picker.
   - **Chats Tab**: College-wide people search, DMs, WhatsApp-style groups, block/report.
   - **Profile Tab** (plus header icon for Notifications Inbox & Theme Day/Night Switch & Fests Hub): LinkedIn-style profile, notification preferences, QR Scanner (for event coordinators), Host Registration Sheet & Version History, OD Export.
3. **Founder Mode**: Dedicated Founder Dashboard (Overview, ID Review Queue, Reports [Accounts + Reported Messages Only], Approved College Domains, Searchable Directory + Disable/Restore + Graduation Sweep, Stuck Coordinator Reassignment, Audit Log).

---

## 6. Key Edge Cases & Explicit Design Decisions

1. **Email Verification Before Account Creation**: Registration writes to `pending_registrations` and issues a single-use 30-minute token. The actual `users` row is created ONLY upon calling `/api/auth/verify-email`.
2. **Demo Accounts & Unverified Access**: Seeded demo accounts start pre-verified so judges can test immediately. Newly registered accounts can view their verification status screen and resubmit if `retake_required`, while actions requiring verified campus identity (joining clubs, registering, chatting) check `verification_status == 'verified'` (or allow limited browse with clear badge until verified). Let's enforce verified status cleanly and allow founders to approve in 1 click on the Founder Dashboard during demos!
3. **Host Cancellation vs. Payment Immutability**: Once any registration for an event has a captured payment, `student_can_cancel` cannot be flipped from `true` to `false`, `student_cancel_deadline_at` cannot be moved earlier, and neither `student_cancel_refundable` nor `host_cancel_refundable` can be downgraded from `true` to `false`.
4. **Restoring a Registration Sheet Version**: Never deletes or mutates `payments`, `refunds`, or `attendance_records`, and verifies that total active seat units after restore never exceed `total_seats - blocked_seats`. Restoring appends a new version (`version_number = max + 1`).
5. **Lightweight Open-Source ID Pipeline**: Uses Pillow + NumPy (Laplacian blur, specular highlight glare, crop/aspect ratio, FFT/high-frequency screen moiré heuristic) + Tesseract OCR (name & college verification) + randomized liveness prompt verification. Uncertain or low-confidence results automatically enter the Founder Review Queue (`pending_review`).
6. **Private Hidden Forum Strictness**: Even a `faculty_coordinator` of the club CANNOT see a `student_coordinator`'s `private_hidden` forum unless explicitly present in `forum_members` with `status = 'active'`, and vice versa.
7. **Mobile & Web Live Camera**: Uses `expo-camera` on iOS/Android and browser `navigator.mediaDevices.getUserMedia` on Web (with a fallback live camera capture canvas if running in a headless preview without a physical webcam, clearly labeled as simulator-only when `DEV_MODE=true`), strictly forbidding gallery file upload.
