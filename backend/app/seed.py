"""
Idempotent sample data seeder for CampusLine.
Seeds Founders (from env vars), two approved colleges (SNU Chennai + Demo Institute),
demo accounts for every role, encrypted synthetic college IDs, clubs, forums,
fests, passes, events, tickets, teammate listings, and sample reports.
"""

import io
from datetime import timedelta

from PIL import Image, ImageDraw
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal
from app.core.security import hash_password, sign_qr_ticket, utcnow
from app.core.storage import save_encrypted_file
from app.models.accounts import College, FacultyProfile, IdVerification, StudentProfile, User
from app.models.clubs import Club, ClubMembership, ClubVisit
from app.models.events import (
    Event,
    EventBookmark,
    Payment,
    Registration,
    SheetVersion,
    TeammateListing,
    WaitlistEntry,
)
from app.models.fests import Fest, FestClubPermission, FestPass, FestRole
from app.models.forums import ChatConversation, ChatMessage, ChatParticipant, Forum, ForumMember, ForumMessage
from app.models.safety import AccountReport, NotificationPreference
from app.services.id_checks import analyze_id_and_selfie


def _generate_synthetic_id_image(name: str, college: str, reg_no: str, accent: tuple[int, int, int]) -> bytes:
    """Create a sharp synthetic college ID card JPEG for sample demo data (encrypted at rest)."""
    img = Image.new("RGB", (680, 420), (248, 250, 252))
    draw = ImageDraw.Draw(img)
    draw.rectangle([(0, 0), (680, 96)], fill=accent)
    draw.text((28, 24), college.upper(), fill=(255, 255, 255))
    draw.text((28, 56), "OFFICIAL CAMPUS IDENTITY CARD", fill=(226, 232, 240))
    # Portrait placeholder
    draw.rectangle([(30, 126), (180, 310)], fill=(203, 213, 225), outline=accent, width=3)
    draw.ellipse([(68, 152), (142, 226)], fill=(100, 116, 139))
    draw.pieslice([(50, 234), (160, 330)], 180, 360, fill=(71, 85, 105))
    # Details
    draw.text((210, 136), f"NAME: {name}", fill=(15, 23, 42))
    draw.text((210, 178), f"ID NO: {reg_no}", fill=(30, 41, 59))
    draw.text((210, 220), f"COLLEGE: {college}", fill=(51, 65, 85))
    draw.text((210, 262), "STATUS: VERIFIED DEMO SAMPLE", fill=(22, 163, 74))
    draw.rectangle([(0, 365), (680, 420)], fill=(15, 23, 42))
    draw.text((28, 384), "CAMPUSLINE SAMPLE DATA ONLY", fill=(248, 250, 252))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _generate_synthetic_selfie(name: str) -> bytes:
    img = Image.new("RGB", (480, 480), (226, 232, 240))
    draw = ImageDraw.Draw(img)
    draw.ellipse([(140, 90), (340, 290)], fill=(148, 163, 184), outline=(51, 65, 85), width=4)
    draw.ellipse([(195, 165), (218, 188)], fill=(15, 23, 42))
    draw.ellipse([(262, 165), (285, 188)], fill=(15, 23, 42))
    draw.arc([(195, 200), (285, 255)], 15, 165, fill=(15, 23, 42), width=4)
    draw.text((40, 420), f"LIVE SELFIE SAMPLE: {name}", fill=(30, 41, 59))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def _ensure_founder(db: Session, email: str, name: str, password: str) -> User:
    u = db.scalar(select(User).where(User.email == email.lower()))
    if u:
        return u
    u = User(
        college_id=None,
        email=email.lower(),
        password_hash=hash_password(password),
        role="founder",
        name=name,
        verification_status="verified",
    )
    db.add(u)
    db.flush()
    db.add(NotificationPreference(user_id=u.id))
    return u


def _attach_verified_id(db: Session, user: User, college_name: str, college_domain: str, reg_no: str, status: str = "approved") -> IdVerification:
    existing = db.scalar(select(IdVerification).where(IdVerification.user_id == user.id))
    if existing:
        return existing
    id_bytes = _generate_synthetic_id_image(user.name, college_name, reg_no, (14, 116, 144))
    selfie_bytes = _generate_synthetic_selfie(user.name)
    id_path = save_encrypted_file(id_bytes, subfolder="id_cards", ext="jpg")
    selfie_path = save_encrypted_file(selfie_bytes, subfolder="selfies", ext="jpg")
    report = analyze_id_and_selfie(
        id_bytes=id_bytes,
        selfie_bytes=selfie_bytes,
        expected_name=user.name,
        expected_college_name=college_name,
        expected_college_domain=college_domain,
        liveness_prompt="Look straight ahead, smile, and hold up 2 fingers",
    )
    ver = IdVerification(
        user_id=user.id,
        id_card_file_path=id_path,
        selfie_file_path=selfie_path,
        liveness_prompt="Look straight ahead, smile, and hold up 2 fingers",
        liveness_challenge_token="seed_sample_liveness",
        heuristic_report=report,
        status=status,
        reviewed_at=utcnow() if status == "approved" else None,
    )
    db.add(ver)
    db.flush()
    return ver


def seed_all(db: Session) -> None:
    # 1. Seed Founders (from env vars)
    _ensure_founder(db, settings.FOUNDER_NEEL_EMAIL, "Neel (Founder)", settings.FOUNDER_NEEL_PASSWORD)
    _ensure_founder(db, settings.FOUNDER_SRUTHI_EMAIL, "Sruthi (Founder)", settings.FOUNDER_SRUTHI_PASSWORD)
    _ensure_founder(db, settings.FOUNDER_ADMIN_EMAIL, "Admin (Founder)", settings.FOUNDER_ADMIN_PASSWORD)

    # 2. Seed Approved Colleges
    snu = db.scalar(select(College).where(College.domain == "snuchennai.edu.in"))
    if not snu:
        snu = College(
            name="Shiv Nadar University Chennai",
            domain="snuchennai.edu.in",
            timezone="Asia/Kolkata",
            is_approved=True,
        )
        db.add(snu)
        db.flush()

    demo_col = db.scalar(select(College).where(College.domain == "demo.edu.in"))
    if not demo_col:
        demo_col = College(
            name="Demo Institute of Technology",
            domain="demo.edu.in",
            timezone="Asia/Kolkata",
            is_approved=True,
        )
        db.add(demo_col)
        db.flush()

    # Check if demo users already seeded
    if db.scalar(select(User).where(User.email == "dr.ananya@snuchennai.edu.in")):
        db.commit()
        return

    demo_pw = hash_password("Campus@123")

    # 3. Seed SNU Faculty & Management
    def make_faculty(email: str, name: str, title: str, emp_id: str, ftype: str, dept: str, desig: str) -> User:
        u = User(
            college_id=snu.id,
            email=email,
            password_hash=demo_pw,
            role="faculty_management",
            name=name,
            verification_status="verified",
        )
        db.add(u)
        db.flush()
        db.add(
            FacultyProfile(
                user_id=u.id,
                title=title,
                employee_id=emp_id,
                faculty_type=ftype,
                department=dept,
                designation=desig,
                headline=f"{desig}, {dept} · SNU Chennai",
                bio="Dedicated faculty mentor supporting student-led innovation and campus life.",
            )
        )
        db.add(NotificationPreference(user_id=u.id))
        _attach_verified_id(db, u, snu.name, snu.domain, emp_id)
        return u

    fac_ananya = make_faculty(
        "dr.ananya@snuchennai.edu.in", "Dr. Ananya Rao", "Dr.", "SNU-FAC-101", "faculty", "Computer Science", "Professor"
    )
    fac_karthik = make_faculty(
        "prof.karthik@snuchennai.edu.in", "Prof. Karthik Menon", "Prof.", "SNU-FAC-102", "faculty", "Electronics & IoT", "Associate Professor"
    )
    fac_meera = make_faculty(
        "dean.meera@snuchennai.edu.in", "Dr. Meera Iyer", "Dr.", "SNU-MGT-007", "management", "Student Affairs", "Dean"
    )

    # 4. Seed SNU Students
    def make_student(
        college: College,
        email: str,
        name: str,
        reg_no: str,
        batch: str,
        grad_year: int,
        stream: str,
        cls: str,
        skills: list[str],
        headline: str,
        ver_status: str = "verified",
    ) -> tuple[User, IdVerification]:
        u = User(
            college_id=college.id,
            email=email,
            password_hash=demo_pw,
            role="student",
            name=name,
            verification_status=ver_status,
        )
        db.add(u)
        db.flush()
        db.add(
            StudentProfile(
                user_id=u.id,
                reg_number=reg_no,
                batch=batch,
                graduation_year=grad_year,
                stream=stream,
                specialization="Systems & AI" if stream in ("CSE", "AI & DS") else None,
                class_section=cls,
                headline=headline,
                bio=f"Passionate {stream} undergrad at {college.name}. Love hackathons, design, and building real products.",
                skills=skills,
                certifications=[{"title": "AWS Cloud Practitioner", "issuer": "Amazon", "year": "2025"}],
                experience=[{"role": "Campus Technical Lead", "org": "CodeCraft SNU", "period": "2025 – Present"}],
                internships=[{"role": "Software Engineering Intern", "company": "Zoho Labs (Sample)", "period": "Summer 2025"}],
            )
        )
        db.add(NotificationPreference(user_id=u.id))
        ver = _attach_verified_id(
            db, u, college.name, college.domain, reg_no, status="approved" if ver_status == "verified" else "pending_review"
        )
        return u, ver

    stu_arjun, ver_arjun = make_student(
        snu, "arjun@snuchennai.edu.in", "Arjun Nair", "23110042", "2023-2027", 2027, "IoT", "IOT-B",
        ["Python", "FastAPI", "React Native", "Embedded C", "UI Design"], "Club Head @ CodeCraft · IoT & Full-Stack Builder"
    )
    stu_priya, ver_priya = make_student(
        snu, "priya@snuchennai.edu.in", "Priya Sharma", "24110118", "2024-2028", 2028, "AI & DS", "AIDS-A",
        ["PyTorch", "TypeScript", "Figma", "Product Design", "Public Speaking"], "AI & Data Science Sophomore · Hackathon Enthusiast"
    )
    stu_rohan, _ = make_student(
        snu, "rohan@snuchennai.edu.in", "Rohan Verma", "24110205", "2024-2028", 2028, "CSE", "CSE-B",
        ["Go", "PostgreSQL", "Docker", "System Design"], "Backend & Distributed Systems Explorer"
    )
    stu_kavya, _ = make_student(
        snu, "kavya@snuchennai.edu.in", "Kavya Reddy", "25110089", "2025-2029", 2029, "Cyber Security", "CYB-A",
        ["CTF", "Linux", "Network Security"], "Cyber Security Freshman", ver_status="pending_review"
    )
    # Second college student (for strict isolation testing)
    stu_demo, _ = make_student(
        demo_col, "dev@demo.edu.in", "Dev Patel", "DM24001", "2024-2028", 2028, "CSE", "CS-1",
        ["Rust", "WebGL"], "Demo College Student"
    )

    # 5. Seed SNU Clubs
    club_code = Club(
        college_id=snu.id, name="CodeCraft Coding Club", slug="codecraft",
        tagline="Ship fast, break barriers, build for campus",
        description="SNU Chennai's flagship software engineering, AI, and hackathon collective.",
        category="Tech", accent_color="#0EA5E9", join_mode="application",
        application_form_schema=[
            {"key": "github", "label": "GitHub / Portfolio Link", "required": True},
            {"key": "why", "label": "What do you want to build with CodeCraft?", "required": True},
        ],
        created_by=fac_ananya.id,
    )
    club_mun = Club(
        college_id=snu.id, name="SNU Model UN Society", slug="snu-mun",
        tagline="Diplomacy, debate & global policy",
        description="Debate world crises, draft resolutions, and host South India's premier collegiate MUN.",
        category="Cultural", accent_color="#8B5CF6", join_mode="open", created_by=fac_meera.id,
    )
    club_dance = Club(
        college_id=snu.id, name="Rhythm & Pulse Dance", slug="rhythm-pulse",
        tagline="Classical fusion to hip-hop crews",
        description="High-energy choreography, stage showcases, and battle nights.",
        category="Cultural", accent_color="#EC4899", join_mode="open", created_by=fac_meera.id,
    )
    club_robo = Club(
        college_id=snu.id, name="Atlas Robotics & IoT", slug="atlas-robotics",
        tagline="Drones, rovers & autonomous hardware",
        description="Hands-on hardware lab for autonomous robots, PCB design, and IoT sensors.",
        category="Tech", accent_color="#10B981", join_mode="application",
        application_form_schema=[{"key": "track", "label": "Preferred track (Firmware / Mechanical / Vision)", "required": True}],
        created_by=fac_karthik.id,
    )
    club_film = Club(
        college_id=snu.id, name="Lumiere Film & Photo", slug="lumiere-film",
        tagline="Storytelling frame by frame",
        description="Short films, campus photo walks, color grading workshops, and festival screenings.",
        category="Others", accent_color="#F59E0B", join_mode="open", created_by=fac_karthik.id,
    )
    club_demo_other = Club(
        college_id=demo_col.id, name="Demo Makers Society", slug="demo-makers",
        tagline="Other college private club",
        description="Belongs strictly to Demo Institute of Technology.",
        category="Tech", accent_color="#6366F1", join_mode="open", created_by=stu_demo.id,
    )
    db.add_all([club_code, club_mun, club_dance, club_robo, club_film, club_demo_other])
    db.flush()

    # Memberships
    memberships = [
        ClubMembership(club_id=club_code.id, user_id=fac_ananya.id, role="faculty_coordinator", custom_title="Faculty Coordinator"),
        ClubMembership(club_id=club_code.id, user_id=fac_karthik.id, role="advisor", custom_title="Faculty Advisor"),
        ClubMembership(club_id=club_code.id, user_id=stu_arjun.id, role="student_coordinator", custom_title="Club Head"),
        ClubMembership(club_id=club_code.id, user_id=stu_priya.id, role="member"),
        ClubMembership(club_id=club_mun.id, user_id=fac_meera.id, role="faculty_coordinator", custom_title="Faculty Coordinator"),
        ClubMembership(club_id=club_mun.id, user_id=stu_arjun.id, role="student_coordinator", custom_title="Secretary General"),
        ClubMembership(club_id=club_dance.id, user_id=fac_meera.id, role="faculty_coordinator", custom_title="Faculty Coordinator"),
        ClubMembership(club_id=club_dance.id, user_id=stu_priya.id, role="member"),
        ClubMembership(club_id=club_robo.id, user_id=fac_karthik.id, role="faculty_coordinator", custom_title="Faculty Coordinator"),
        ClubMembership(club_id=club_robo.id, user_id=stu_rohan.id, role="member"),
        ClubMembership(club_id=club_film.id, user_id=fac_karthik.id, role="faculty_coordinator", custom_title="Faculty Coordinator"),
        ClubMembership(club_id=club_demo_other.id, user_id=stu_demo.id, role="student_coordinator", custom_title="Lead"),
    ]
    db.add_all(memberships)
    db.add(ClubVisit(user_id=stu_priya.id, club_id=club_code.id, last_visited_at=utcnow()))
    db.add(ClubVisit(user_id=stu_priya.id, club_id=club_dance.id, last_visited_at=utcnow() - timedelta(hours=2)))
    db.flush()

    # 6. Seed Forums (Public, Private Visible, Private Hidden)
    f_public = Forum(
        club_id=club_code.id, college_id=snu.id, name="CodeCraft Announcements",
        description="Official event launches and release notes for all SNU students.",
        visibility="public", posting_mode="admins_only", created_by=stu_arjun.id,
    )
    f_lounge = Forum(
        club_id=club_code.id, college_id=snu.id, name="Open Builders Lounge",
        description="Ask questions, share side projects, and find hackathon teammates.",
        visibility="public", posting_mode="everyone", created_by=stu_arjun.id,
    )
    f_volunteers = Forum(
        club_id=club_code.id, college_id=snu.id, name="Hackathon Volunteers & Hospitality",
        description="Logistics coordination for CodeCraft members and invited volunteers.",
        visibility="private_visible", posting_mode="everyone", created_by=fac_ananya.id,
    )
    f_hidden = Forum(
        club_id=club_code.id, college_id=snu.id, name="Student Core Problem Statements",
        description="Hidden forum by Arjun — only invited student core can view.",
        visibility="private_hidden", posting_mode="everyone", created_by=stu_arjun.id,
    )
    db.add_all([f_public, f_lounge, f_volunteers, f_hidden])
    db.flush()

    db.add_all([
        ForumMember(forum_id=f_public.id, user_id=stu_arjun.id, is_forum_admin=True, can_manage_members=True),
        ForumMember(forum_id=f_lounge.id, user_id=stu_arjun.id, is_forum_admin=True, can_manage_members=True),
        ForumMember(forum_id=f_volunteers.id, user_id=fac_ananya.id, is_forum_admin=True, can_manage_members=True),
        ForumMember(forum_id=f_hidden.id, user_id=stu_arjun.id, is_forum_admin=True, can_manage_members=True),
        ForumMember(forum_id=f_hidden.id, user_id=stu_priya.id, is_forum_admin=False, can_manage_members=False, invited_by=stu_arjun.id),
    ])
    db.add_all([
        ForumMessage(forum_id=f_public.id, sender_id=stu_arjun.id, content="Welcome aboard the CodeCraft Express! SNU Horizon Hackathon registrations are now live on the Ferris Wheel."),
        ForumMessage(forum_id=f_lounge.id, sender_id=stu_priya.id, content="Anyone looking for a frontend + design teammate for the 24-hour Hackathon? Check out Look for Teammates!"),
        ForumMessage(forum_id=f_lounge.id, sender_id=stu_rohan.id, content="Just joined the teammate finder! Building with FastAPI & Postgres."),
        ForumMessage(forum_id=f_volunteers.id, sender_id=fac_ananya.id, content="Hospitality desk opens at 8:00 AM near Main Auditorium. QR scanners please verify student ID cards on top."),
        ForumMessage(forum_id=f_hidden.id, sender_id=stu_arjun.id, content="Drafting secret finals problem tracks here — hidden from non-invited coordinators too."),
    ])

    # 7. Seed College-Wide Fest: SNU Horizon 2026
    now = utcnow()
    fest = Fest(
        college_id=snu.id, name="SNU Horizon 2026",
        tagline="Three days of code, diplomacy, rhythm & starlit stage lights",
        description="SNU Chennai's annual flagship techno-cultural fest bringing together every club across campus.",
        start_at=now + timedelta(days=5), end_at=now + timedelta(days=8),
        od_mode="per_sub_event", max_total_sub_events=15, status="published", created_by=fac_ananya.id,
    )
    db.add(fest)
    db.flush()
    db.add_all([
        FestRole(fest_id=fest.id, user_id=fac_ananya.id, role="faculty_coordinator", custom_title="Fest Convener"),
        FestRole(fest_id=fest.id, user_id=fac_meera.id, role="advisor", custom_title="Dean Advisor"),
        FestRole(fest_id=fest.id, user_id=stu_arjun.id, role="student_coordinator", custom_title="Fest Secretary"),
        FestClubPermission(fest_id=fest.id, club_id=club_code.id, max_sub_events=4, granted_by=fac_ananya.id),
        FestClubPermission(fest_id=fest.id, club_id=club_mun.id, max_sub_events=3, granted_by=fac_ananya.id),
        FestClubPermission(fest_id=fest.id, club_id=club_dance.id, max_sub_events=3, granted_by=fac_ananya.id),
    ])

    # 8. Seed Events (spanning Today, This Week, Later; Free, Paid, Team, OD, Filling Fast, Waitlist, External)
    ev_hack = Event(
        college_id=snu.id, club_id=club_code.id, fest_id=fest.id, created_by=stu_arjun.id, status="published",
        title="Horizon 24h Campus Hackathon",
        description="Build real software replacing broken campus workflows. Mentorship from engineers, midnight snacks, and ₹50,000 prize pool.",
        poster_theme="night_neon", tags=["Tech"],
        start_at=now + timedelta(days=5, hours=2), end_at=now + timedelta(days=6, hours=2),
        venue="Innovation Hub, Block B",
        reg_open_at=now - timedelta(days=2), reg_close_at=now + timedelta(days=4),
        participation_type="team", team_min_size=2, team_max_size=4,
        seat_count_mode="teams", team_payment_mode="leader_pays",
        team_incomplete_deadline_at=now + timedelta(days=4, hours=12),
        total_seats=30, fee_paise=29900, payee_name="CodeCraft SNU Treasury", payee_details="codecraft@icici",
        custom_form_schema=[{"key": "track", "label": "Track (Campus / AI / Hardware)", "required": True}],
        key_dates=[
            {"label": "Rulebook Release", "date": (now + timedelta(days=2)).isoformat(), "note": "Judging rubric published"},
            {"label": "Problem Statements Reveal", "date": (now + timedelta(days=5)).isoformat(), "note": "Opening ceremony"},
        ],
        qr_enabled=True, od_enabled=True, waitlist_enabled=True, waitlist_offer_minutes=20,
        resale_on_cancel_allowed=True, student_can_cancel=True,
        student_cancel_deadline_at=now + timedelta(days=3),
        student_cancel_refundable=True, host_cancel_refundable=True, terms_accepted_by_host=True,
    )
    ev_mun = Event(
        college_id=snu.id, club_id=club_mun.id, fest_id=fest.id, created_by=stu_arjun.id, status="published",
        title="SNU Model United Nations '26",
        description="UNSC, UNHRC & All-India Political Parties Meet. Formal debate, crisis updates, and Best Delegate gavels.",
        poster_theme="royal_violet", tags=["Cultural"],
        start_at=now + timedelta(days=6, hours=1), end_at=now + timedelta(days=7, hours=8),
        venue="Grand Senate Hall",
        reg_open_at=now - timedelta(days=3), reg_close_at=now + timedelta(days=5),
        participation_type="individual", total_seats=40, fee_paise=49900,
        payee_name="SNU MUN Society", payee_details="snumun@hdfcbank",
        custom_form_schema=[{"key": "committee", "label": "1st Committee Preference (UNSC/UNHRC/AIPPM)", "required": True}],
        key_dates=[
            {"label": "Country Matrix Release", "date": (now + timedelta(days=3)).isoformat(), "note": "Allotments emailed"},
            {"label": "Background Guide Release", "date": (now + timedelta(days=4)).isoformat(), "note": "PDF in public forum"},
        ],
        qr_enabled=True, od_enabled=True, waitlist_enabled=True, waitlist_offer_minutes=30,
        resale_on_cancel_allowed=True, student_can_cancel=True,
        student_cancel_deadline_at=now + timedelta(days=4),
        student_cancel_refundable=False, host_cancel_refundable=True, terms_accepted_by_host=True,
    )
    ev_dance = Event(
        college_id=snu.id, club_id=club_dance.id, fest_id=fest.id, created_by=fac_meera.id, status="published",
        title="Starlight Street Dance Battle",
        description="1v1 freestyle cyphers and crew showcases under the open-air amphitheatre lights.",
        poster_theme="sunset_crimson", tags=["Cultural"],
        start_at=now + timedelta(hours=5), end_at=now + timedelta(hours=9),
        venue="Open Air Amphitheatre",
        reg_open_at=now - timedelta(days=4), reg_close_at=now + timedelta(hours=4),
        participation_type="individual", total_seats=12, fee_paise=0,
        qr_enabled=True, od_enabled=False, waitlist_enabled=True, waitlist_offer_minutes=15,
        resale_on_cancel_allowed=True, student_can_cancel=True,
        student_cancel_refundable=True, host_cancel_refundable=True, terms_accepted_by_host=True,
    )
    ev_robo = Event(
        college_id=snu.id, club_id=club_robo.id, created_by=fac_karthik.id, status="published",
        title="Autonomous Rover Sprint",
        description="Line-following & obstacle-avoiding rover trials on our custom terrain course. Free workshop included!",
        poster_theme="emerald_river", tags=["Tech", "Games"],
        start_at=now + timedelta(days=2, hours=3), end_at=now + timedelta(days=2, hours=8),
        venue="Robotics Arena, Lab 302",
        reg_open_at=now - timedelta(days=2), reg_close_at=now + timedelta(days=2),
        participation_type="team", team_min_size=2, team_max_size=3,
        seat_count_mode="people", team_payment_mode="per_member",
        total_seats=4, fee_paise=15000, payee_name="Atlas Robotics Guild", payee_details="atlas@sbi",
        qr_enabled=True, od_enabled=True, waitlist_enabled=True, waitlist_offer_minutes=15,
        resale_on_cancel_allowed=True, student_can_cancel=True,
        student_cancel_deadline_at=now + timedelta(days=1),
        student_cancel_refundable=True, host_cancel_refundable=False, terms_accepted_by_host=True,
    )
    ev_esports = Event(
        college_id=snu.id, club_id=club_code.id, created_by=stu_arjun.id, status="published",
        title="Midnight Valorant & Chess Blitz",
        description="Knockout esports & rapid chess arenas in the student lounge. Winners take home mechanical keyboards.",
        poster_theme="amber_dusk", tags=["Games"],
        start_at=now + timedelta(days=10), end_at=now + timedelta(days=10, hours=6),
        venue="Student Commons Hall",
        reg_open_at=now - timedelta(days=1), reg_close_at=now + timedelta(days=9),
        participation_type="individual", total_seats=64, fee_paise=9900,
        payee_name="CodeCraft Gaming Wing", payee_details="codecraft@icici",
        qr_enabled=True, od_enabled=False, waitlist_enabled=True, waitlist_offer_minutes=30,
        resale_on_cancel_allowed=True, student_can_cancel=True,
        student_cancel_refundable=True, host_cancel_refundable=True, terms_accepted_by_host=True,
    )
    ev_film = Event(
        college_id=snu.id, club_id=club_film.id, created_by=fac_karthik.id, status="published",
        title="48-Hour Indie Short Film Challenge",
        description="Write, shoot, and edit a 4-minute short film across campus. External festival portal submission.",
        poster_theme="golden_cinema", tags=["Others", "Cultural"],
        start_at=now + timedelta(days=14), end_at=now + timedelta(days=16),
        venue="Media Studio & Campus Grounds",
        reg_open_at=now - timedelta(days=1), reg_close_at=now + timedelta(days=12),
        participation_type="individual", total_seats=50, fee_paise=0,
        external_reg_url="https://filmfreeway.com",
        qr_enabled=False, od_enabled=False, waitlist_enabled=False,
        student_can_cancel=True, student_cancel_refundable=True, host_cancel_refundable=True, terms_accepted_by_host=True,
    )
    ev_demo_other = Event(
        college_id=demo_col.id, club_id=club_demo_other.id, created_by=stu_demo.id, status="published",
        title="Demo College Secret Expo",
        description="This event must NEVER appear for SNU Chennai users.",
        poster_theme="night_neon", tags=["Tech"],
        start_at=now + timedelta(days=3), end_at=now + timedelta(days=3, hours=4),
        venue="Demo Hall", reg_open_at=now - timedelta(days=1), reg_close_at=now + timedelta(days=2),
        total_seats=50, fee_paise=0, terms_accepted_by_host=True,
    )
    db.add_all([ev_hack, ev_mun, ev_dance, ev_robo, ev_esports, ev_film, ev_demo_other])
    db.flush()

    # 9. Fest Passes (All Access Gold, Choose-Any-2 Silver, Fixed Tier Bronze)
    db.add_all([
        FestPass(
            fest_id=fest.id, name="Gold All-Access Pass",
            description="Entry to all SNU Horizon 2026 sub-events + priority seating + OD certificate.",
            pass_type="all_access", fee_paise=79900, total_quantity=150, sold_count=24,
        ),
        FestPass(
            fest_id=fest.id, name="Silver Choose-Any-2 Pass",
            description="Pick any 2 sub-events of your choice across the fest.",
            pass_type="choose_any_n", max_choices=2, fee_paise=44900, total_quantity=250, sold_count=61,
        ),
        FestPass(
            fest_id=fest.id, name="Bronze Cultural Tier",
            description="Fixed bundle covering SNU MUN and Starlight Street Dance Battle.",
            pass_type="fixed_tier", included_event_ids=[ev_mun.id, ev_dance.id], fee_paise=34900, total_quantity=100, sold_count=18,
        ),
    ])

    # 10. Sample Confirmed Registrations + Signed QR Tickets + Initial Sheet Version + Bookmarks + Teammate Listings
    reg_priya_dance = Registration(
        event_id=ev_dance.id, college_id=snu.id, user_id=stu_priya.id, source="app", status="confirmed", seat_units=1,
        accepted_terms_snapshot={"student_can_cancel": True, "student_cancel_refundable": True, "host_cancel_refundable": True},
    )
    reg_priya_mun = Registration(
        event_id=ev_mun.id, college_id=snu.id, user_id=stu_priya.id, source="app", status="confirmed", seat_units=1,
        form_answers={"committee": "UNSC"},
        accepted_terms_snapshot={"student_can_cancel": True, "student_cancel_refundable": False, "host_cancel_refundable": True},
    )
    db.add_all([reg_priya_dance, reg_priya_mun])
    db.flush()

    qr1, sig1 = sign_qr_ticket(
        registration_id=reg_priya_dance.id, event_id=ev_dance.id, user_id=stu_priya.id, college_id=snu.id, verification_id=ver_priya.id
    )
    reg_priya_dance.qr_code_payload = qr1
    reg_priya_dance.qr_signature = sig1

    qr2, sig2 = sign_qr_ticket(
        registration_id=reg_priya_mun.id, event_id=ev_mun.id, user_id=stu_priya.id, college_id=snu.id, verification_id=ver_priya.id
    )
    reg_priya_mun.qr_code_payload = qr2
    reg_priya_mun.qr_signature = sig2

    db.add(
        Payment(
            college_id=snu.id, event_id=ev_mun.id, registration_id=reg_priya_mun.id, user_id=stu_priya.id,
            provider="razorpay_sim", provider_order_id="order_seed_mun_01", provider_payment_id="pay_seed_mun_01",
            payment_method="upi", amount_paise=49900, status="captured",
            payee_snapshot={"payee_name": "SNU MUN Society", "payee_details": "snumun@hdfcbank"},
        )
    )
    db.add(
        SheetVersion(
            event_id=ev_mun.id, version_number=1, edited_by=stu_arjun.id, action="edit",
            diff_summary="Initial registration sheet snapshot",
            snapshot_rows=[
                {"registration_id": reg_priya_mun.id, "name": stu_priya.name, "host_notes": "UNSC Delegate", "form_answers": {"committee": "UNSC"}}
            ],
        )
    )
    db.add(EventBookmark(user_id=stu_priya.id, event_id=ev_hack.id))
    db.add(EventBookmark(user_id=stu_priya.id, event_id=ev_esports.id))

    # Teammate Finder sample entries for Horizon Hackathon
    db.add_all([
        TeammateListing(event_id=ev_hack.id, user_id=stu_rohan.id, desired_size=3, note="Backend + PostgreSQL dev looking for RN/UI designer and AI/ML teammate!"),
        TeammateListing(event_id=ev_hack.id, user_id=stu_priya.id, desired_size=3, note="UI/UX + PyTorch builder eager to ship a campus workflow app!"),
    ])

    # Sample DM & Group Chat
    dm = ChatConversation(college_id=snu.id, type="dm", created_by=stu_priya.id)
    grp = ChatConversation(college_id=snu.id, type="group", name="Horizon Hackathon Prep", created_by=stu_arjun.id)
    db.add_all([dm, grp])
    db.flush()
    db.add_all([
        ChatParticipant(conversation_id=dm.id, user_id=stu_priya.id, is_admin=True),
        ChatParticipant(conversation_id=dm.id, user_id=stu_arjun.id, is_admin=True),
        ChatParticipant(conversation_id=grp.id, user_id=stu_arjun.id, is_admin=True),
        ChatParticipant(conversation_id=grp.id, user_id=stu_priya.id, is_admin=False),
        ChatParticipant(conversation_id=grp.id, user_id=stu_rohan.id, is_admin=False),
        ChatMessage(conversation_id=dm.id, sender_id=stu_arjun.id, content="Hey Priya! Are you entering Horizon Hackathon with a team?"),
        ChatMessage(conversation_id=dm.id, sender_id=stu_priya.id, content="Yes! Just posted myself on Look for Teammates."),
        ChatMessage(conversation_id=grp.id, sender_id=stu_arjun.id, content="Welcome to the prep group! Drop your pitch ideas here."),
    ])

    # Sample open account report for Founder Dashboard demo
    db.add(
        AccountReport(
            reporter_id=stu_arjun.id, reported_user_id=stu_kavya.id, college_id=snu.id,
            reason="Sample pending verification check",
            details="Demo report entry showing how Founders review flagged accounts on the Founder Dashboard.",
            status="open",
        )
    )

    db.commit()


if __name__ == "__main__":
    session = SessionLocal()
    try:
        seed_all(session)
        print("CampusLine seed complete!")
    finally:
        session.close()
