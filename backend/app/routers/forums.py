from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import SessionLocal, get_db
from app.core.deps import require_verified_college_user
from app.core.security import decode_access_token, generate_secure_token, utcnow
from app.models.accounts import User, UserSession
from app.models.clubs import Club, ClubMembership
from app.models.forums import Forum, ForumInviteLink, ForumMember, ForumMessage, ForumReadState
from app.routers.clubs import get_active_membership, get_club_same_college_or_404, require_club_coordinator
from app.services.ws_manager import ws_manager

router = APIRouter(tags=["forums"])


def check_forum_access(db: Session, forum: Forum, user: User) -> dict:
    """
    Returns dict {can_view, can_post, can_manage_members, is_admin, role_label}
    strictly implementing Section 6 rules:
    - public: any verified user of the same college.
    - private_visible: club members, coordinators, advisors (view-only), OR invited non-member via link.
    - private_hidden: ONLY creator (if still active) or users explicitly active in forum_members.
      Even a faculty coordinator CANNOT see a student coordinator's hidden forum without an invite, and vice versa!
    """
    if user.college_id != forum.college_id:
        return {"can_view": False, "can_post": False, "can_manage_members": False, "is_admin": False}

    club_m = get_active_membership(db, forum.club_id, user.id)
    fm = db.scalar(
        select(ForumMember).where(
            ForumMember.forum_id == forum.id,
            ForumMember.user_id == user.id,
        )
    )
    # Explicit removal from a forum overrides club membership immediately!
    if fm and fm.status == "removed":
        return {"can_view": False, "can_post": False, "can_manage_members": False, "is_admin": False}

    is_club_coord = bool(club_m and club_m.role in ("faculty_coordinator", "student_coordinator"))
    is_club_advisor = bool(club_m and club_m.role == "advisor")
    is_forum_member = bool(fm and fm.status == "active")

    if forum.visibility == "public":
        can_view = True
        is_admin = is_club_coord or bool(fm and fm.is_forum_admin)
        can_manage = is_club_coord or bool(fm and fm.is_forum_admin and fm.can_manage_members)
    elif forum.visibility == "private_visible":
        can_view = bool(club_m is not None or is_forum_member)
        is_admin = is_club_coord or bool(fm and fm.is_forum_admin)
        can_manage = is_club_coord or bool(fm and fm.is_forum_admin and fm.can_manage_members)
    else:  # private_hidden
        can_view = is_forum_member
        if not can_view:
            return {"can_view": False, "can_post": False, "can_manage_members": False, "is_admin": False}
        is_admin = (forum.created_by == user.id) or is_club_coord or bool(fm and fm.is_forum_admin)
        can_manage = (forum.created_by == user.id) or is_club_coord or bool(fm and fm.is_forum_admin and fm.can_manage_members)

    if not can_view:
        return {"can_view": False, "can_post": False, "can_manage_members": False, "is_admin": False}

    # Advisors are strictly view-only
    if is_club_advisor:
        can_post = False
        can_manage = False
        is_admin = False
    elif forum.posting_mode == "admins_only":
        can_post = is_admin
    else:
        can_post = True

    return {
        "can_view": True,
        "can_post": can_post,
        "can_manage_members": can_manage,
        "is_admin": is_admin,
        "is_coordinator": is_club_coord and (forum.visibility != "private_hidden" or is_forum_member),
    }


def _get_accessible_forum_or_404(db: Session, forum_id: str, user: User) -> tuple[Forum, dict]:
    forum = db.get(Forum, forum_id)
    if not forum or forum.college_id != user.college_id:
        raise HTTPException(status_code=404, detail="Forum not found")
    perms = check_forum_access(db, forum, user)
    if not perms["can_view"]:
        # Return 404 so hidden/private forum existence is never leaked
        raise HTTPException(status_code=404, detail="Forum not found")
    return forum, perms


class ForumCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    visibility: Literal["public", "private_visible", "private_hidden"] = "public"
    posting_mode: Literal["everyone", "admins_only"] = "everyone"
    initial_member_ids: list[str] = Field(default_factory=list)


class ForumUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    posting_mode: Literal["everyone", "admins_only"] | None = None


class ForumMemberAdd(BaseModel):
    user_id: str
    is_forum_admin: bool = False
    can_manage_members: bool = False


class ForumInviteLinkCreate(BaseModel):
    expires_in_hours: int | None = Field(default=48, ge=1, le=720)
    max_uses: int | None = Field(default=50, ge=1, le=1000)


class ForumMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    client_msg_id: str | None = Field(default=None, max_length=80)


@router.get("/api/clubs/{club_id}/forums")
def list_club_forums(
    club_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    forums = db.scalars(select(Forum).where(Forum.club_id == club.id).order_by(Forum.created_at.asc())).all()

    read_states = {
        rs.forum_id: rs.last_read_at
        for rs in db.scalars(select(ForumReadState).where(ForumReadState.user_id == user.id)).all()
    }

    items = []
    for f in forums:
        perms = check_forum_access(db, f, user)
        if not perms["can_view"]:
            continue
        last_read = read_states.get(f.id)
        unread_stmt = select(func.count(ForumMessage.id)).where(
            ForumMessage.forum_id == f.id,
            ForumMessage.sender_id != user.id,
        )
        if last_read:
            unread_stmt = unread_stmt.where(ForumMessage.created_at > last_read)
        unread_count = db.scalar(unread_stmt) or 0

        last_msg = db.scalar(
            select(ForumMessage).where(ForumMessage.forum_id == f.id).order_by(ForumMessage.created_at.desc())
        )
        items.append(
            {
                "id": f.id,
                "club_id": f.club_id,
                "name": f.name,
                "description": f.description,
                "visibility": f.visibility,
                "posting_mode": f.posting_mode,
                "created_by": f.created_by,
                "unread_count": unread_count,
                "last_message": last_msg.content[:80] if last_msg else None,
                "last_message_at": last_msg.created_at.isoformat() if last_msg else f.created_at.isoformat(),
                "permissions": perms,
            }
        )

    return {
        "club_id": club.id,
        "club_name": club.name,
        "public": [x for x in items if x["visibility"] == "public"],
        "private_visible": [x for x in items if x["visibility"] == "private_visible"],
        "private_hidden": [x for x in items if x["visibility"] == "private_hidden"],
    }


@router.post("/api/clubs/{club_id}/forums", status_code=status.HTTP_201_CREATED)
def create_forum(
    club_id: str,
    payload: ForumCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    club = get_club_same_college_or_404(db, club_id, user.college_id)
    require_club_coordinator(db, club.id, user)

    forum = Forum(
        club_id=club.id,
        college_id=user.college_id,
        name=payload.name.strip(),
        description=payload.description,
        visibility=payload.visibility,
        posting_mode=payload.posting_mode,
        created_by=user.id,
    )
    db.add(forum)
    db.flush()

    # Creator is always active member & forum admin
    db.add(
        ForumMember(
            forum_id=forum.id,
            user_id=user.id,
            is_forum_admin=True,
            can_manage_members=True,
            invited_by=user.id,
            status="active",
        )
    )

    # For private_hidden forums, initial invitees must be club members/coordinators
    for invitee_id in set(payload.initial_member_ids):
        if invitee_id == user.id:
            continue
        cm = get_active_membership(db, club.id, invitee_id)
        if not cm:
            continue
        if payload.visibility == "private_hidden" and cm.role not in ("member", "student_coordinator", "faculty_coordinator"):
            continue
        db.add(
            ForumMember(
                forum_id=forum.id,
                user_id=invitee_id,
                is_forum_admin=False,
                can_manage_members=False,
                invited_by=user.id,
                status="active",
            )
        )

    db.commit()
    return {
        "id": forum.id,
        "club_id": forum.club_id,
        "name": forum.name,
        "visibility": forum.visibility,
        "posting_mode": forum.posting_mode,
    }


@router.get("/api/forums/{forum_id}")
def get_forum_detail(
    forum_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    members = db.scalars(
        select(ForumMember).where(ForumMember.forum_id == forum.id, ForumMember.status == "active")
    ).all()
    uids = {m.user_id for m in members}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}

    invite_links = []
    if perms["can_manage_members"]:
        links = db.scalars(
            select(ForumInviteLink).where(ForumInviteLink.forum_id == forum.id).order_by(ForumInviteLink.created_at.desc())
        ).all()
        invite_links = [
            {
                "id": l.id,
                "token": l.token,
                "expires_at": l.expires_at.isoformat() if l.expires_at else None,
                "max_uses": l.max_uses,
                "use_count": l.use_count,
                "revoked_at": l.revoked_at.isoformat() if l.revoked_at else None,
            }
            for l in links
        ]

    return {
        "id": forum.id,
        "club_id": forum.club_id,
        "name": forum.name,
        "description": forum.description,
        "visibility": forum.visibility,
        "posting_mode": forum.posting_mode,
        "created_by": forum.created_by,
        "permissions": perms,
        "members": [
            {
                "user_id": m.user_id,
                "name": users[m.user_id].name if m.user_id in users else "",
                "is_forum_admin": m.is_forum_admin,
                "can_manage_members": m.can_manage_members,
            }
            for m in members
        ],
        "invite_links": invite_links,
    }


@router.patch("/api/forums/{forum_id}")
def update_forum(
    forum_id: str,
    payload: ForumUpdate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms["is_admin"]:
        raise HTTPException(status_code=403, detail="Forum admin required")
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(forum, k, v)
    db.commit()
    return {"id": forum.id, "name": forum.name, "posting_mode": forum.posting_mode}


@router.post("/api/forums/{forum_id}/members")
def add_or_update_forum_member(
    forum_id: str,
    payload: ForumMemberAdd,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms["can_manage_members"]:
        raise HTTPException(status_code=403, detail="You do not have permission to manage members of this forum")

    target = db.scalar(
        select(User).where(User.id == payload.user_id, User.college_id == user.college_id, User.is_disabled.is_(False))
    )
    if not target:
        raise HTTPException(status_code=404, detail="User not found in your college")

    # Hidden forum invitees must belong to the club (member, student coordinator, or faculty coordinator)
    if forum.visibility == "private_hidden":
        cm = get_active_membership(db, forum.club_id, target.id)
        if not cm or cm.role not in ("member", "student_coordinator", "faculty_coordinator"):
            raise HTTPException(
                status_code=400,
                detail="Hidden forum invitees must be chosen from this club's members, student coordinators, or faculty coordinators.",
            )

    # Only coordinators (not plain forum admins) may promote a member to forum admin
    if (payload.is_forum_admin or payload.can_manage_members) and not perms.get("is_coordinator"):
        raise HTTPException(status_code=403, detail="Only club coordinators can grant forum admin privileges")

    existing = db.scalar(
        select(ForumMember).where(ForumMember.forum_id == forum.id, ForumMember.user_id == target.id)
    )
    if existing:
        existing.status = "active"
        existing.removed_at = None
        existing.is_forum_admin = payload.is_forum_admin
        existing.can_manage_members = payload.can_manage_members
    else:
        db.add(
            ForumMember(
                forum_id=forum.id,
                user_id=target.id,
                is_forum_admin=payload.is_forum_admin,
                can_manage_members=payload.can_manage_members,
                invited_by=user.id,
                status="active",
            )
        )
    db.commit()
    return {"forum_id": forum.id, "user_id": target.id, "status": "active", "is_forum_admin": payload.is_forum_admin}


@router.delete("/api/forums/{forum_id}/members/{target_user_id}")
async def remove_forum_member(
    forum_id: str,
    target_user_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms["can_manage_members"]:
        raise HTTPException(status_code=403, detail="No permission to remove forum members")
    if target_user_id == forum.created_by:
        raise HTTPException(status_code=400, detail="Cannot remove the forum creator")

    fm = db.scalar(select(ForumMember).where(ForumMember.forum_id == forum.id, ForumMember.user_id == target_user_id))
    if fm:
        fm.status = "removed"
        fm.removed_at = utcnow()
    else:
        db.add(
            ForumMember(
                forum_id=forum.id,
                user_id=target_user_id,
                status="removed",
                removed_at=utcnow(),
            )
        )
    db.commit()
    # Immediately revoke live WebSocket access
    await ws_manager.kick_user(f"forum:{forum.id}", target_user_id, reason="Removed from forum")
    return {"message": "Member removed and live connections terminated"}


@router.post("/api/forums/{forum_id}/invite-links", status_code=201)
def create_forum_invite_link(
    forum_id: str,
    payload: ForumInviteLinkCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms.get("is_coordinator"):
        raise HTTPException(status_code=403, detail="Only faculty or student coordinators can create forum invite links")

    token = generate_secure_token(18)
    expires_at = utcnow() + timedelta(hours=payload.expires_in_hours) if payload.expires_in_hours else None
    link = ForumInviteLink(
        forum_id=forum.id,
        created_by=user.id,
        token=token,
        expires_at=expires_at,
        max_uses=payload.max_uses,
    )
    db.add(link)
    db.commit()
    return {
        "id": link.id,
        "token": link.token,
        "expires_at": link.expires_at.isoformat() if link.expires_at else None,
        "max_uses": link.max_uses,
    }


@router.delete("/api/forums/{forum_id}/invite-links/{link_id}")
def revoke_forum_invite_link(
    forum_id: str,
    link_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms.get("is_coordinator"):
        raise HTTPException(status_code=403, detail="Coordinator permission required")
    link = db.scalar(select(ForumInviteLink).where(ForumInviteLink.id == link_id, ForumInviteLink.forum_id == forum.id))
    if not link:
        raise HTTPException(status_code=404, detail="Invite link not found")
    link.revoked_at = utcnow()
    db.commit()
    return {"message": "Invite link revoked"}


@router.post("/api/forums/join-by-link/{token}")
def join_forum_by_invite_link(
    token: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    link = db.scalar(select(ForumInviteLink).where(ForumInviteLink.token == token).with_for_update())
    if not link or link.revoked_at is not None:
        raise HTTPException(status_code=404, detail="Invite link invalid or revoked")
    if link.expires_at and link.expires_at <= utcnow():
        raise HTTPException(status_code=410, detail="Invite link expired")
    if link.max_uses is not None and link.use_count >= link.max_uses:
        raise HTTPException(status_code=410, detail="Invite link usage limit reached")

    forum = db.get(Forum, link.forum_id)
    if not forum or forum.college_id != user.college_id:
        raise HTTPException(status_code=404, detail="Invite link invalid")

    if forum.visibility == "private_hidden":
        cm = get_active_membership(db, forum.club_id, user.id)
        if not cm:
            raise HTTPException(status_code=403, detail="Hidden forums are restricted to club members")

    existing = db.scalar(
        select(ForumMember).where(ForumMember.forum_id == forum.id, ForumMember.user_id == user.id)
    )
    if existing:
        existing.status = "active"
        existing.removed_at = None
        existing.via_invite_link_id = link.id
    else:
        db.add(
            ForumMember(
                forum_id=forum.id,
                user_id=user.id,
                invited_by=link.created_by,
                via_invite_link_id=link.id,
                status="active",
            )
        )
    link.use_count += 1
    db.commit()
    return {"forum_id": forum.id, "forum_name": forum.name, "club_id": forum.club_id}


@router.get("/api/forums/{forum_id}/messages")
def list_forum_messages(
    forum_id: str,
    limit: int = Query(default=60, le=200),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, _ = _get_accessible_forum_or_404(db, forum_id, user)
    msgs = db.scalars(
        select(ForumMessage).where(ForumMessage.forum_id == forum.id).order_by(ForumMessage.created_at.desc()).limit(limit)
    ).all()
    msgs.reverse()

    # Mark read
    rs = db.get(ForumReadState, (forum.id, user.id))
    if rs:
        rs.last_read_at = utcnow()
    else:
        db.add(ForumReadState(forum_id=forum.id, user_id=user.id, last_read_at=utcnow()))
    db.commit()

    uids = {m.sender_id for m in msgs}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}
    return [
        {
            "id": m.id,
            "forum_id": m.forum_id,
            "sender_id": m.sender_id,
            "sender_name": users[m.sender_id].name if m.sender_id in users else "",
            "sender_role": users[m.sender_id].role if m.sender_id in users else "",
            "client_msg_id": m.client_msg_id,
            "content": m.content,
            "created_at": m.created_at.isoformat(),
        }
        for m in msgs
    ]


@router.post("/api/forums/{forum_id}/messages", status_code=201)
async def send_forum_message(
    forum_id: str,
    payload: ForumMessageCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    forum, perms = _get_accessible_forum_or_404(db, forum_id, user)
    if not perms["can_post"]:
        raise HTTPException(status_code=403, detail="You cannot post in this forum (admins only or view-only advisor)")

    # Offline retry idempotency: return existing message if client_msg_id already saved
    if payload.client_msg_id:
        existing = db.scalar(
            select(ForumMessage).where(
                ForumMessage.forum_id == forum.id,
                ForumMessage.sender_id == user.id,
                ForumMessage.client_msg_id == payload.client_msg_id,
            )
        )
        if existing:
            return {
                "id": existing.id,
                "forum_id": existing.forum_id,
                "sender_id": existing.sender_id,
                "sender_name": user.name,
                "client_msg_id": existing.client_msg_id,
                "content": existing.content,
                "created_at": existing.created_at.isoformat(),
                "deduplicated": True,
            }

    msg = ForumMessage(
        forum_id=forum.id,
        sender_id=user.id,
        client_msg_id=payload.client_msg_id,
        content=payload.content.strip(),
    )
    db.add(msg)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(ForumMessage).where(
                ForumMessage.forum_id == forum.id,
                ForumMessage.sender_id == user.id,
                ForumMessage.client_msg_id == payload.client_msg_id,
            )
        )
        if existing:
            return {
                "id": existing.id,
                "forum_id": existing.forum_id,
                "sender_id": existing.sender_id,
                "sender_name": user.name,
                "client_msg_id": existing.client_msg_id,
                "content": existing.content,
                "created_at": existing.created_at.isoformat(),
                "deduplicated": True,
            }
        raise

    out = {
        "type": "new_message",
        "id": msg.id,
        "forum_id": msg.forum_id,
        "sender_id": msg.sender_id,
        "sender_name": user.name,
        "sender_role": user.role,
        "client_msg_id": msg.client_msg_id,
        "content": msg.content,
        "created_at": msg.created_at.isoformat(),
    }
    await ws_manager.broadcast(f"forum:{forum.id}", out)
    return out


@router.websocket("/ws/forums/{forum_id}")
async def forum_websocket(websocket: WebSocket, forum_id: str, token: str = Query(...)):
    db = SessionLocal()
    try:
        try:
            payload = decode_access_token(token)
            user_id = payload.get("sub")
            sid = payload.get("sid")
        except Exception:
            await websocket.close(code=4001)
            return
        sess = db.get(UserSession, sid) if sid else None
        user = db.get(User, user_id) if user_id else None
        forum = db.get(Forum, forum_id)
        if not sess or sess.revoked_at is not None or not user or user.is_disabled or not forum:
            await websocket.close(code=4001)
            return
        perms = check_forum_access(db, forum, user)
        if not perms["can_view"]:
            await websocket.close(code=4003)
            return
    finally:
        db.close()

    room = f"forum:{forum_id}"
    await ws_manager.connect(room, user.id, websocket)
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
                continue
            if data.get("type") == "send_message":
                content = (data.get("content") or "").strip()
                client_msg_id = data.get("client_msg_id")
                if not content:
                    continue
                db2 = SessionLocal()
                try:
                    u2 = db2.get(User, user.id)
                    f2 = db2.get(Forum, forum_id)
                    p2 = check_forum_access(db2, f2, u2) if (u2 and f2) else {"can_post": False}
                    if not p2.get("can_post"):
                        await websocket.send_json({"type": "error", "detail": "Not authorized to post"})
                        continue
                    msg = ForumMessage(forum_id=forum_id, sender_id=u2.id, client_msg_id=client_msg_id, content=content)
                    db2.add(msg)
                    db2.commit()
                    out = {
                        "type": "new_message",
                        "id": msg.id,
                        "forum_id": msg.forum_id,
                        "sender_id": msg.sender_id,
                        "sender_name": u2.name,
                        "sender_role": u2.role,
                        "client_msg_id": msg.client_msg_id,
                        "content": msg.content,
                        "created_at": msg.created_at.isoformat(),
                    }
                    await ws_manager.broadcast(room, out)
                finally:
                    db2.close()
    except WebSocketDisconnect:
        ws_manager.disconnect(room, websocket)
