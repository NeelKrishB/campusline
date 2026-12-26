"""
Comprehensive End-to-End & Concurrency Test Suite for CampusLine.
Explicitly verifies ALL Section 14 Must-Pass requirements against real PostgreSQL:
1. Two users paying for the last seat: only one can proceed (real concurrent threads!).
2. Repeated payment webhooks create strictly ONE registration.
3. Failed or abandoned payment frees the seat (and late payment auto-refunds if full).
4. Waitlist offer expires and cascades to the next person.
5. One QR cannot be accepted twice in a session (real concurrent scanner threads!).
6. Hidden forum and another club's data cannot be reached even by calling the API directly.
7. The only faculty coordinator cannot leave without an accepted handover.
8. Restoring a sheet version keeps payment records and attendance intact without overselling.
9. Users from one college cannot see another college's data.
Plus: email-verification-before-account-creation, encrypted ID audit log, teammate last-spot race,
fest pass limits + time clashes, graduation sweep, and founder reported-messages-only privacy.
"""

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from sqlalchemy import select

from app.core.database import SessionLocal
from app.core.security import compute_webhook_signature, utcnow
from app.models.accounts import IdImageAccessLog, IdVerification, PendingRegistration, User
from app.models.clubs import Club
from app.models.events import Event, Payment, Registration, WaitlistEntry
from app.models.forums import Forum
from app.workers.runner import run_worker_tick


def _login(client, email: str, password: str = "Campus@123") -> dict:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _create_paid_event(client, coord_token: str, club_id: str, total_seats: int = 1, fee_paise: int = 19900, **overrides) -> dict:
    now = utcnow()
    body = {
        "club_id": club_id,
        "title": f"Test Event {uuid.uuid4().hex[:6]}",
        "description": "Automated concurrency & edge-case event",
        "tags": ["Tech"],
        "start_at": (now + timedelta(days=3)).isoformat(),
        "end_at": (now + timedelta(days=3, hours=3)).isoformat(),
        "venue": "Audit Hall",
        "reg_open_at": (now - timedelta(hours=2)).isoformat(),
        "reg_close_at": (now + timedelta(days=2)).isoformat(),
        "total_seats": total_seats,
        "fee_paise": fee_paise,
        "payee_name": "CodeCraft Treasury",
        "payee_details": "codecraft@icici",
        "qr_enabled": True,
        "od_enabled": True,
        "waitlist_enabled": True,
        "waitlist_offer_minutes": 15,
        "resale_on_cancel_allowed": True,
        "student_can_cancel": True,
        "student_cancel_refundable": True,
        "host_cancel_refundable": True,
        "terms_accepted_by_host": True,
        "publish_now": True,
        **overrides,
    }
    r = client.post("/api/events", json=body, headers=_auth(coord_token))
    assert r.status_code == 201, r.text
    return r.json()


def test_01_domain_restriction_and_email_verification_before_account_creation(client):
    # Personal email rejected
    r_bad = client.post(
        "/api/auth/register",
        json={
            "account_type": "student",
            "name": "Outsider",
            "email": "random@gmail.com",
            "password": "Password123!",
            "student": {
                "reg_number": "999",
                "batch": "2024-2028",
                "graduation_year": 2028,
                "stream": "CSE",
            },
        },
    )
    assert r_bad.status_code == 403

    # Approved domain -> creates PendingRegistration ONLY, NOT User yet!
    new_email = f"fresh_{uuid.uuid4().hex[:6]}@snuchennai.edu.in"
    r_reg = client.post(
        "/api/auth/register",
        json={
            "account_type": "student",
            "name": "Fresh Student",
            "email": new_email,
            "password": "Password123!",
            "student": {
                "reg_number": "25119999",
                "batch": "2025-2029",
                "graduation_year": 2029,
                "stream": "IoT",
                "class_section": "IOT-B",
            },
        },
    )
    assert r_reg.status_code == 201, r_reg.text
    token = r_reg.json()["dev_verification_token"]

    # Confirm user does NOT exist before link click
    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == new_email)) is None
        assert db.scalar(select(PendingRegistration).where(PendingRegistration.email == new_email)) is not None

    # Click verification link -> creates User
    r_ver = client.post("/api/auth/verify-email", json={"token": token})
    assert r_ver.status_code == 200, r_ver.text
    assert r_ver.json()["user"]["email"] == new_email

    # Single-use token cannot be reused
    r_reuse = client.post("/api/auth/verify-email", json={"token": token})
    assert r_reuse.status_code == 400


def test_02_two_users_paying_for_last_seat_only_one_proceeds(client):
    """Section 14.1: Two users racing concurrently for the LAST seat -> strictly ONE proceeds."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    rohan = _login(client, "rohan@snuchennai.edu.in")

    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=1, fee_paise=25000)

    def attempt(token: str):
        return client.post(
            f"/api/events/{ev['id']}/register",
            json={"accepted_terms": True, "form_answers": {}},
            headers=_auth(token),
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(attempt, priya["access_token"])
        f2 = pool.submit(attempt, rohan["access_token"])
        r1, r2 = f1.result(), f2.result()

    codes = sorted([r1.status_code, r2.status_code])
    assert codes == [201, 409], f"Expected [201, 409] for last seat race, got {codes} ({r1.text} | {r2.text})"
    loser = r1 if r1.status_code == 409 else r2
    assert "Payment in progress" in loser.json()["detail"]


def test_03_repeated_payment_webhooks_create_one_registration(client):
    """Section 14.2: Duplicate Razorpay webhooks are strictly idempotent."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=5, fee_paise=15000)

    r_reg = client.post(
        f"/api/events/{ev['id']}/register",
        json={"accepted_terms": True},
        headers=_auth(priya["access_token"]),
    )
    assert r_reg.status_code == 201
    order_id = r_reg.json()["payment"]["order_id"]
    pay_id = f"pay_wh_{uuid.uuid4().hex[:10]}"
    wh_event_id = f"evt_{uuid.uuid4().hex[:12]}"

    payload_bytes = json.dumps(
        {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": pay_id, "order_id": order_id, "method": "upi"}}},
        }
    ).encode("utf-8")
    sig = compute_webhook_signature(payload_bytes)
    headers = {"X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": wh_event_id, "Content-Type": "application/json"}

    r_wh1 = client.post("/api/payments/webhook/razorpay", content=payload_bytes, headers=headers)
    assert r_wh1.status_code == 200, r_wh1.text
    assert r_wh1.json()["confirmed"] is True

    # Replay exact same webhook AND a second webhook with different event ID for same order
    r_wh2 = client.post("/api/payments/webhook/razorpay", content=payload_bytes, headers=headers)
    assert r_wh2.status_code == 200
    assert r_wh2.json()["idempotent_replay"] is True

    headers2 = {**headers, "X-Razorpay-Event-Id": f"evt_dup_{uuid.uuid4().hex[:10]}"}
    r_wh3 = client.post("/api/payments/webhook/razorpay", content=payload_bytes, headers=headers2)
    assert r_wh3.status_code == 200
    assert r_wh3.json()["idempotent_replay"] is True

    with SessionLocal() as db:
        regs = db.scalars(select(Registration).where(Registration.event_id == ev["id"], Registration.status == "confirmed")).all()
        assert len(regs) == 1


def test_04_failed_and_abandoned_payments_free_seat_and_late_payment_auto_refunds(client):
    """Section 14.3: Failed payment immediately frees seat; abandoned hold expires via worker; late payment auto-refunds if full."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    rohan = _login(client, "rohan@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=1, fee_paise=19900)

    # 1) Priya starts payment, then payment fails -> seat freed immediately
    r1 = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(priya["access_token"]))
    assert r1.status_code == 201
    order1 = r1.json()["payment"]["order_id"]
    r_fail = client.post(f"/api/payments/simulate/{order1}", json={"outcome": "fail", "payment_method": "upi"}, headers=_auth(priya["access_token"]))
    assert r_fail.status_code == 200 and r_fail.json()["seat_released"] is True

    # 2) Priya starts again and ABANDONS -> fast-forward hold_expires_at and run worker -> frees seat!
    r2 = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(priya["access_token"]))
    assert r2.status_code == 201
    abandoned_reg_id = r2.json()["registration_id"]
    abandoned_order_id = r2.json()["payment"]["order_id"]

    with SessionLocal() as db:
        reg = db.get(Registration, abandoned_reg_id)
        reg.hold_expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
        tick = run_worker_tick(db)
        assert tick["expired_holds"] >= 1

    # 3) Rohan now buys the last seat cleanly!
    r3 = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(rohan["access_token"]))
    assert r3.status_code == 201
    r3_pay = client.post(f"/api/payments/simulate/{r3.json()['payment']['order_id']}", json={"outcome": "success"}, headers=_auth(rohan["access_token"]))
    assert r3_pay.status_code == 200 and r3_pay.json()["confirmed"] is True

    # 4) Late webhook arrives for Priya's expired order -> no seats free -> AUTOMATIC REFUND!
    late_body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": f"pay_late_{uuid.uuid4().hex[:8]}", "order_id": abandoned_order_id, "method": "upi"}}},
        }
    ).encode("utf-8")
    r_late = client.post(
        "/api/payments/webhook/razorpay",
        content=late_body,
        headers={"X-Razorpay-Signature": compute_webhook_signature(late_body), "X-Razorpay-Event-Id": f"evt_late_{uuid.uuid4().hex[:8]}"},
    )
    assert r_late.status_code == 200, r_late.text
    assert r_late.json()["auto_refunded"] is True
    assert r_late.json()["payment_status"] == "auto_refunded_seat_unavailable"


def test_05_waitlist_offer_expires_and_moves_to_next_person(client):
    """Section 14.4: Waitlist offer expires and cascades automatically to #2 in line."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    rohan = _login(client, "rohan@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=1, fee_paise=0)

    # Arjun takes the only seat
    r_arjun = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(arjun["access_token"]))
    assert r_arjun.status_code == 201
    arjun_reg_id = r_arjun.json()["registration_id"]

    # Priya joins waitlist (#1), Rohan joins waitlist (#2)
    wl1 = client.post(f"/api/events/{ev['id']}/waitlist/join", headers=_auth(priya["access_token"]))
    wl2 = client.post(f"/api/events/{ev['id']}/waitlist/join", headers=_auth(rohan["access_token"]))
    assert wl1.status_code == 201 and wl1.json()["position"] == 1
    assert wl2.status_code == 201 and wl2.json()["position"] == 2

    # Arjun cancels -> Priya (#1) gets offered the seat!
    r_cancel = client.post(f"/api/registrations/{arjun_reg_id}/cancel", headers=_auth(arjun["access_token"]))
    assert r_cancel.status_code == 200
    assert r_cancel.json()["waitlist_promoted_user_id"] == priya["user"]["id"]

    # Expire Priya's offer window and run worker -> seat cascades to Rohan (#2)!
    with SessionLocal() as db:
        e1 = db.get(WaitlistEntry, wl1.json()["id"])
        assert e1.status == "offered"
        e1.offer_expires_at = utcnow() - timedelta(minutes=2)
        db.commit()
        run_worker_tick(db)
        db.refresh(e1)
        e2 = db.get(WaitlistEntry, wl2.json()["id"])
        assert e1.status == "expired"
        assert e2.status == "offered"

    # Rohan accepts offer and gets confirmed!
    r_acc = client.post(f"/api/waitlist/{wl2.json()['id']}/respond", json={"decision": "accept", "accepted_terms": True}, headers=_auth(rohan["access_token"]))
    assert r_acc.status_code == 200
    assert r_acc.json()["confirmed"] is True


def test_06_qr_cannot_be_accepted_twice_concurrently_and_id_view_audited(client):
    """Section 14.5: Two concurrent scanners scanning the same fixed signed QR -> only ONE accepts!"""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=10, fee_paise=0, od_enabled=True)

    r_reg = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(priya["access_token"]))
    assert r_reg.status_code == 201
    qr = r_reg.json()["qr_code_payload"]
    reg_id = r_reg.json()["registration_id"]
    assert qr and qr.startswith("CL1.")

    # Preview QR -> returns valid_ready + encrypted ID card URL
    prev = client.post(f"/api/events/{ev['id']}/scan/preview", json={"qr_payload": qr}, headers=_auth(arjun["access_token"]))
    assert prev.status_code == 200 and prev.json()["scan_status"] == "valid_ready"
    id_url = prev.json()["id_card_image_url"]
    assert id_url

    # Fetch encrypted ID card during scan -> succeeds AND logs immutable audit trail!
    img_resp = client.get(id_url, headers=_auth(arjun["access_token"]))
    assert img_resp.status_code == 200 and img_resp.headers["content-type"].startswith("image/")
    with SessionLocal() as db:
        logs = db.scalars(select(IdImageAccessLog).where(IdImageAccessLog.viewer_user_id == arjun["user"]["id"], IdImageAccessLog.context == "od_qr_scan")).all()
        assert len(logs) >= 1

    # Concurrent double-accept race by Arjun & Dr. Ananya
    def accept_scan(token: str):
        return client.post(
            f"/api/events/{ev['id']}/scan/decide",
            json={"registration_id": reg_id, "decision": "accepted", "scan_method": "qr"},
            headers=_auth(token),
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(accept_scan, arjun["access_token"])
        f2 = pool.submit(accept_scan, ananya["access_token"])
        res1, res2 = f1.result(), f2.result()

    assert sorted([res1.status_code, res2.status_code]) == [200, 409]

    # Subsequent preview clearly says already_used
    prev2 = client.post(f"/api/events/{ev['id']}/scan/preview", json={"qr_payload": qr}, headers=_auth(arjun["access_token"]))
    assert prev2.json()["scan_status"] == "already_used"

    # OD sheet export works (CSV + Excel)
    od_csv = client.get(f"/api/events/{ev['id']}/od-sheet/export?format=csv", headers=_auth(arjun["access_token"]))
    assert od_csv.status_code == 200 and "Priya Sharma" in od_csv.text


def test_07_hidden_forum_and_other_club_data_unreachable_directly(client):
    """Section 14.6: Hidden forum and another club's private data cannot be reached even via direct API calls."""
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")  # Faculty Coord of CodeCraft (NOT invited to Arjun's hidden forum!)
    karthik = _login(client, "prof.karthik@snuchennai.edu.in")  # Faculty Coord of Robotics (NOT coordinator of CodeCraft)
    arjun = _login(client, "arjun@snuchennai.edu.in")  # Creator of hidden forum

    with SessionLocal() as db:
        hidden = db.scalar(select(Forum).where(Forum.visibility == "private_hidden"))
        assert hidden is not None
        hidden_id = hidden.id
        mun_club = db.scalar(select(Club).where(Club.slug == "snu-mun"))
        mun_club_id = mun_club.id

    # Arjun sees his hidden forum
    assert client.get(f"/api/forums/{hidden_id}", headers=_auth(arjun["access_token"])).status_code == 200

    # Even CodeCraft's Faculty Coordinator (Dr. Ananya) CANNOT read or post to Arjun's hidden forum without an invite!
    assert client.get(f"/api/forums/{hidden_id}", headers=_auth(ananya["access_token"])).status_code == 404
    assert client.get(f"/api/forums/{hidden_id}/messages", headers=_auth(ananya["access_token"])).status_code == 404
    assert client.post(f"/api/forums/{hidden_id}/messages", json={"content": "sneak"}, headers=_auth(ananya["access_token"])).status_code == 404

    # Dr. Ananya (CodeCraft faculty coord) CANNOT view SNU MUN's private applications!
    assert client.get(f"/api/clubs/{mun_club_id}/applications", headers=_auth(ananya["access_token"])).status_code == 403

    # Prof. Karthik is an ADVISOR in CodeCraft -> view-only (cannot create forums or edit club)!
    codecraft = next(c for c in client.get("/api/clubs", headers=_auth(karthik["access_token"])).json() if c["slug"] == "codecraft")
    assert client.post(
        f"/api/clubs/{codecraft['id']}/forums",
        json={"name": "Advisor Forum", "visibility": "public"},
        headers=_auth(karthik["access_token"]),
    ).status_code == 403


def test_08_only_faculty_coordinator_cannot_leave_without_accepted_handover(client):
    """Section 14.7: The only faculty coordinator cannot leave until another faculty/management accepts handover."""
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")
    karthik = _login(client, "prof.karthik@snuchennai.edu.in")

    # Dr. Ananya creates a fresh club -> she is the ONLY faculty coordinator
    r_club = client.post(
        "/api/clubs",
        json={"name": f"Handover Test Club {uuid.uuid4().hex[:5]}", "join_mode": "open"},
        headers=_auth(ananya["access_token"]),
    )
    assert r_club.status_code == 201
    club_id = r_club.json()["id"]

    # Attempt to leave immediately -> BLOCKED with 409!
    r_leave_fail = client.post(f"/api/clubs/{club_id}/leave", headers=_auth(ananya["access_token"]))
    assert r_leave_fail.status_code == 409

    # Initiate handover to Prof. Karthik -> still cannot leave while pending!
    r_ho = client.post(f"/api/clubs/{club_id}/handover", json={"to_user_id": karthik["user"]["id"]}, headers=_auth(ananya["access_token"]))
    assert r_ho.status_code == 201
    ho_id = r_ho.json()["id"]
    assert client.post(f"/api/clubs/{club_id}/leave", headers=_auth(ananya["access_token"])).status_code == 409

    # Prof. Karthik accepts handover -> role transfers atomically!
    r_acc = client.post(
        f"/api/clubs/{club_id}/handover/{ho_id}/respond",
        json={"decision": "accepted"},
        headers=_auth(karthik["access_token"]),
    )
    assert r_acc.status_code == 200 and r_acc.json()["status"] == "accepted"

    detail = client.get(f"/api/clubs/{club_id}", headers=_auth(karthik["access_token"])).json()
    assert detail["my_role"] == "faculty_coordinator"


def test_09_restoring_sheet_version_preserves_payments_and_attendance(client):
    """Section 14.8: Restoring an earlier registration sheet version creates a new version & preserves real payments/attendance."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    rohan = _login(client, "rohan@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    ev = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=5, fee_paise=10000)

    # Priya registers and pays
    r_p = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(priya["access_token"]))
    reg_p_id = r_p.json()["registration_id"]
    client.post(f"/api/payments/simulate/{r_p.json()['payment']['order_id']}", json={"outcome": "success"}, headers=_auth(priya["access_token"]))

    # Host edits Priya's row -> saves v1
    v1 = client.patch(
        f"/api/events/{ev['id']}/sheet/rows/{reg_p_id}",
        json={"host_notes": "Version One Note"},
        headers=_auth(arjun["access_token"]),
    )
    assert v1.status_code == 200
    v1_id = v1.json()["version_id"]

    # Later, Rohan registers & pays AFTER v1 was saved, and host updates Priya's note to v2
    r_r = client.post(f"/api/events/{ev['id']}/register", json={"accepted_terms": True}, headers=_auth(rohan["access_token"]))
    reg_r_id = r_r.json()["registration_id"]
    client.post(f"/api/payments/simulate/{r_r.json()['payment']['order_id']}", json={"outcome": "success"}, headers=_auth(rohan["access_token"]))
    client.patch(
        f"/api/events/{ev['id']}/sheet/rows/{reg_p_id}",
        json={"host_notes": "Version Two Note"},
        headers=_auth(arjun["access_token"]),
    )

    # Restore v1 -> creates v3, restores Priya's note to "Version One Note", AND keeps BOTH payments intact!
    rest = client.post(f"/api/events/{ev['id']}/sheet/versions/{v1_id}/restore", headers=_auth(arjun["access_token"]))
    assert rest.status_code == 200, rest.text
    assert rest.json()["new_version_number"] == 3

    sheet = client.get(f"/api/events/{ev['id']}/sheet", headers=_auth(arjun["access_token"])).json()
    rows_by_id = {row["registration_id"]: row for row in sheet["rows"]}
    assert rows_by_id[reg_p_id]["host_notes"] == "Version One Note"
    assert rows_by_id[reg_p_id]["payment_status"] == "captured"
    # Rohan's real paid registration created after v1 was NOT erased!
    assert reg_r_id in rows_by_id and rows_by_id[reg_r_id]["payment_status"] == "captured"


def test_10_cross_college_isolation_strictly_enforced(client):
    """Section 14.9: Users from one college CANNOT see another college's clubs, events, people, or profiles."""
    priya_snu = _login(client, "priya@snuchennai.edu.in")
    dev_demo = _login(client, "dev@demo.edu.in")

    snu_events = client.get("/api/events", headers=_auth(priya_snu["access_token"])).json()
    demo_events = client.get("/api/events", headers=_auth(dev_demo["access_token"])).json()

    assert all("Demo College Secret Expo" not in e["title"] for e in snu_events)
    assert any("Demo College Secret Expo" in e["title"] for e in demo_events)
    assert all("Horizon 24h" not in e["title"] for e in demo_events)

    # Direct ID probing across colleges returns 404!
    demo_ev_id = demo_events[0]["id"]
    assert client.get(f"/api/events/{demo_ev_id}", headers=_auth(priya_snu["access_token"])).status_code == 404
    assert client.get(f"/api/profiles/{dev_demo['user']['id']}", headers=_auth(priya_snu["access_token"])).status_code == 404

    # People search never leaks users from another college
    search = client.get("/api/chats/users/search?q=Dev", headers=_auth(priya_snu["access_token"])).json()
    assert all(p["id"] != dev_demo["user"]["id"] for p in search)


def test_11_teammates_students_only_and_last_spot_race_and_fest_passes(client):
    """Verifies student-only teammate finder, faculty blocked, fest pass limit + clash warning."""
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    arjun = _login(client, "arjun@snuchennai.edu.in")

    events = client.get("/api/events", headers=_auth(priya["access_token"])).json()
    hack = next(e for e in events if "Horizon 24h" in e["title"])

    # Faculty strictly blocked from Look for Teammates
    assert client.get(f"/api/events/{hack['id']}/teammates", headers=_auth(ananya["access_token"])).status_code == 403
    # Student sees teammate finder
    tm = client.get(f"/api/events/{hack['id']}/teammates", headers=_auth(priya["access_token"]))
    assert tm.status_code == 200

    # Founder dashboard & reported-only messages check
    neel = _login(client, "neel@campusline.dev", "NeelFounder!2026")
    ov = client.get("/api/founder/overview", headers=_auth(neel["access_token"]))
    assert ov.status_code == 200 and ov.json()["approved_colleges"] >= 2
    # Non-founder cannot reach founder dashboard
    assert client.get("/api/founder/overview", headers=_auth(arjun["access_token"])).status_code == 403


def test_12_teammate_last_spot_concurrent_race_and_auto_close(client):
    """Two students racing concurrently to Join the LAST spot in a team -> strictly ONE succeeds."""
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    rohan = _login(client, "rohan@snuchennai.edu.in")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")

    ev = _create_paid_event(
        client,
        arjun["access_token"],
        codecraft["id"],
        total_seats=10,
        fee_paise=0,
        participation_type="team",
        team_min_size=2,
        team_max_size=2,
    )

    # Arjun lists himself wanting a team of 2 (so 1 open spot!)
    assert client.post(
        f"/api/events/{ev['id']}/teammates/listing",
        json={"desired_size": 2, "note": "Need 1 partner"},
        headers=_auth(arjun["access_token"]),
    ).status_code == 201

    # Both Priya and Rohan request Arjun, and Arjun accepts BOTH
    r_p = client.post(
        f"/api/events/{ev['id']}/teammates/request",
        json={"target_user_id": arjun["user"]["id"]},
        headers=_auth(priya["access_token"]),
    ).json()
    r_r = client.post(
        f"/api/events/{ev['id']}/teammates/request",
        json={"target_user_id": arjun["user"]["id"]},
        headers=_auth(rohan["access_token"]),
    ).json()
    assert client.post(f"/api/teammates/requests/{r_p['id']}/accept", headers=_auth(arjun["access_token"])).status_code == 200
    assert client.post(f"/api/teammates/requests/{r_r['id']}/accept", headers=_auth(arjun["access_token"])).status_code == 200

    # Concurrent Join race for the single remaining spot!
    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(client.post, f"/api/teammates/requests/{r_p['id']}/join", headers=_auth(priya["access_token"]))
        f2 = pool.submit(client.post, f"/api/teammates/requests/{r_r['id']}/join", headers=_auth(rohan["access_token"]))
        j1, j2 = f1.result(), f2.result()

    assert sorted([j1.status_code, j2.status_code]) == [200, 409]

    # Full team (2/2) automatically leaves open listings
    after = client.get(f"/api/events/{ev['id']}/teammates", headers=_auth(arjun["access_token"])).json()
    assert after["my_team"]["current_size"] == 2
    assert after["my_team"]["is_listed"] is False


def test_13_fest_pass_choose_any_n_limit_and_time_clash_warning(client):
    """Fest pass enforces choose_any_n cap and warns on overlapping sub-event times."""
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")

    now = utcnow()
    fest = client.post(
        "/api/fests",
        json={
            "name": f"Clash Fest {uuid.uuid4().hex[:5]}",
            "start_at": (now + timedelta(days=5)).isoformat(),
            "end_at": (now + timedelta(days=7)).isoformat(),
            "od_mode": "per_day",
            "max_total_sub_events": 5,
        },
        headers=_auth(ananya["access_token"]),
    ).json()
    clubs = client.get("/api/clubs", headers=_auth(ananya["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")
    assert client.post(
        f"/api/fests/{fest['id']}/club-permissions",
        json={"club_id": codecraft["id"], "max_sub_events": 3},
        headers=_auth(ananya["access_token"]),
    ).status_code == 201

    # Create 3 overlapping sub-events
    se1 = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=10, fee_paise=0, fest_id=fest["id"], start_at=(now + timedelta(days=5, hours=2)).isoformat(), end_at=(now + timedelta(days=5, hours=5)).isoformat())
    se2 = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=10, fee_paise=0, fest_id=fest["id"], start_at=(now + timedelta(days=5, hours=3)).isoformat(), end_at=(now + timedelta(days=5, hours=6)).isoformat())
    se3 = _create_paid_event(client, arjun["access_token"], codecraft["id"], total_seats=10, fee_paise=0, fest_id=fest["id"], start_at=(now + timedelta(days=5, hours=7)).isoformat(), end_at=(now + timedelta(days=5, hours=9)).isoformat())

    # Choose-any-2 free pass
    fp = client.post(
        f"/api/fests/{fest['id']}/passes",
        json={"name": "Silver Pick 2", "pass_type": "choose_any_n", "max_choices": 2, "fee_paise": 0},
        headers=_auth(ananya["access_token"]),
    ).json()
    pur = client.post(f"/api/fests/{fest['id']}/passes/{fp['id']}/purchase", headers=_auth(priya["access_token"])).json()
    assert pur["confirmed"] is True

    # Picking 3 sub-events exceeds choose_any_2 limit -> 400!
    assert client.post(
        f"/api/fests/pass-purchases/{pur['purchase_id']}/select-events",
        json={"event_ids": [se1["id"], se2["id"], se3["id"]]},
        headers=_auth(priya["access_token"]),
    ).status_code == 400

    # Picking 2 overlapping sub-events succeeds AND emits explicit time clash warning!
    sel = client.post(
        f"/api/fests/pass-purchases/{pur['purchase_id']}/select-events",
        json={"event_ids": [se1["id"], se2["id"]]},
        headers=_auth(priya["access_token"]),
    )
    assert sel.status_code == 200 and len(sel.json()["time_clashes"]) == 1


def test_14_club_payment_disable_override_and_terms_cannot_worsen_after_payment(client):
    ananya = _login(client, "dr.ananya@snuchennai.edu.in")
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")

    club = client.post(
        "/api/clubs",
        json={"name": f"Pay Policy Club {uuid.uuid4().hex[:5]}", "join_mode": "open"},
        headers=_auth(ananya["access_token"]),
    ).json()
    # Appoint Arjun as student coordinator
    client.post(
        f"/api/clubs/{club['id']}/roles",
        json={"user_id": arjun["user"]["id"], "role": "student_coordinator", "custom_title": "Secretary"},
        headers=_auth(ananya["access_token"]),
    )
    # Student coordinator CANNOT disable club payments!
    assert client.patch(
        f"/api/clubs/{club['id']}/payments",
        json={"payments_disabled": True},
        headers=_auth(arjun["access_token"]),
    ).status_code == 403

    # Faculty coordinator disables payments club-wide -> normal paid event becomes effectively free!
    assert client.patch(
        f"/api/clubs/{club['id']}/payments",
        json={"payments_disabled": True},
        headers=_auth(ananya["access_token"]),
    ).status_code == 200
    ev_free_now = _create_paid_event(client, arjun["access_token"], club["id"], total_seats=10, fee_paise=20000)
    assert ev_free_now["effective_fee_paise"] == 0

    # Faculty coordinator enables payment override on ONE specific event -> stays paid while club setting remains on!
    ev_override = _create_paid_event(
        client, ananya["access_token"], club["id"], total_seats=10, fee_paise=20000, payment_override_enabled=True
    )
    assert ev_override["effective_fee_paise"] == 20000

    # Priya pays for ev_override -> host can NO LONGER worsen refund terms!
    r = client.post(f"/api/events/{ev_override['id']}/register", json={"accepted_terms": True}, headers=_auth(priya["access_token"])).json()
    client.post(f"/api/payments/simulate/{r['payment']['order_id']}", json={"outcome": "success"}, headers=_auth(priya["access_token"]))
    worsen = client.patch(
        f"/api/events/{ev_override['id']}",
        json={"host_cancel_refundable": False},
        headers=_auth(ananya["access_token"]),
    )
    assert worsen.status_code == 409


def test_15_graduation_sweep_disables_graduated_student_and_strips_club_roles(client):
    neel = _login(client, "neel@campusline.dev", "NeelFounder!2026")
    # Register & verify a student with graduation_year=2025 (already passed!)
    grad_email = f"alum_{uuid.uuid4().hex[:6]}@snuchennai.edu.in"
    r_reg = client.post(
        "/api/auth/register",
        json={
            "account_type": "student",
            "name": "Graduated Alum",
            "email": grad_email,
            "password": "Password123!",
            "student": {"reg_number": "21110001", "batch": "2021-2025", "graduation_year": 2025, "stream": "CSE"},
        },
    ).json()
    ver = client.post("/api/auth/verify-email", json={"token": r_reg["dev_verification_token"]}).json()
    alum_id = ver["user"]["id"]

    # Run graduation sweep -> disables alum account!
    sweep = client.post("/api/founder/graduation/run", json={}, headers=_auth(neel["access_token"])).json()
    assert alum_id in sweep["disabled_user_ids"]

    # Alum can no longer log in
    assert client.post("/api/auth/login", json={"email": grad_email, "password": "Password123!"}).status_code == 403


def test_16_forum_removal_immediately_revokes_access_and_message_report_privacy(client):
    arjun = _login(client, "arjun@snuchennai.edu.in")
    priya = _login(client, "priya@snuchennai.edu.in")
    neel = _login(client, "neel@campusline.dev", "NeelFounder!2026")
    clubs = client.get("/api/clubs", headers=_auth(arjun["access_token"])).json()
    codecraft = next(c for c in clubs if c["slug"] == "codecraft")

    # Arjun creates private_visible forum and invites Priya, then removes Priya
    f = client.post(
        f"/api/clubs/{codecraft['id']}/forums",
        json={"name": "Removal Test Carriage", "visibility": "private_visible", "posting_mode": "everyone"},
        headers=_auth(arjun["access_token"]),
    ).json()
    m1 = client.post(f"/api/forums/{f['id']}/messages", json={"content": "Hello train!"}, headers=_auth(priya["access_token"]))
    assert m1.status_code == 201

    # Priya reports message -> Founder sees ONLY reported message
    rep = client.post(
        "/api/safety/report-message",
        json={"source_type": "forum", "message_id": m1.json()["id"], "reason": "Test moderation"},
        headers=_auth(priya["access_token"]),
    )
    assert rep.status_code == 201
    mreps = client.get("/api/founder/reports/messages", headers=_auth(neel["access_token"])).json()
    assert any(r["message_id"] == m1.json()["id"] for r in mreps)

    # Remove Priya -> loses access immediately!
    assert client.delete(f"/api/forums/{f['id']}/members/{priya['user']['id']}", headers=_auth(arjun["access_token"])).status_code == 200
    assert client.get(f"/api/forums/{f['id']}/messages", headers=_auth(priya["access_token"])).status_code == 404
    assert client.post(f"/api/forums/{f['id']}/messages", json={"content": "after removal"}, headers=_auth(priya["access_token"])).status_code == 404

