from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.database import SessionLocal, get_db
from app.core.deps import notify_all_founders, require_verified_college_user
from app.core.security import decode_access_token, utcnow
from app.models.accounts import User, UserSession
from app.models.forums import ChatConversation, ChatMessage, ChatParticipant, Forum, ForumMessage
from app.models.safety import AccountReport, MessageReport, UserBlock
from app.routers.forums import check_forum_access
from app.services.ws_manager import ws_manager

router = APIRouter(tags=["chats-and-safety"])


def _is_blocked_between(db: Session, user_a: str, user_b: str) -> bool:
    row = db.scalar(
        select(UserBlock).where(
            or_(
                and_(UserBlock.blocker_id == user_a, UserBlock.blocked_id == user_b),
                and_(UserBlock.blocker_id == user_b, UserBlock.blocked_id == user_a),
            )
        )
    )
    return row is not None


class StartDMRequest(BaseModel):
    recipient_user_id: str


class CreateGroupRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    member_user_ids: list[str] = Field(min_length=1)


class ChatMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    client_msg_id: str | None = Field(default=None, max_length=80)


class ReportAccountRequest(BaseModel):
    reported_user_id: str
    reason: str = Field(min_length=3, max_length=120)
    details: str | None = Field(default=None, max_length=1000)


class ReportMessageRequest(BaseModel):
    source_type: Literal["forum", "dm", "group"]
    message_id: str
    reason: str = Field(min_length=3, max_length=120)
    details: str | None = Field(default=None, max_length=1000)


@router.get("/api/chats/users/search")
def search_college_people(
    q: str = Query(default=""),
    role: str | None = Query(default=None),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Search anyone in the SAME college by name/email (never shows another college)."""
    blocked_ids = set(
        db.scalars(select(UserBlock.blocked_id).where(UserBlock.blocker_id == user.id)).all()
    ) | set(
        db.scalars(select(UserBlock.blocker_id).where(UserBlock.blocked_id == user.id)).all()
    )

    stmt = (
        select(User)
        .options(joinedload(User.student_profile), joinedload(User.faculty_profile))
        .where(
            User.college_id == user.college_id,
            User.id != user.id,
            User.is_disabled.is_(False),
            User.role.in_(("student", "faculty_management")),
        )
    )
    if role:
        stmt = stmt.where(User.role == role)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.email.ilike(like)))
    people = db.scalars(stmt.order_by(User.name.asc()).limit(40)).all()
    return [
        {
            "id": p.id,
            "name": p.name,
            "email": p.email,
            "role": p.role,
            "avatar_url": p.avatar_url,
            "is_blocked": p.id in blocked_ids,
            "subtitle": (
                f"{p.student_profile.stream} · {p.student_profile.batch}"
                if p.student_profile
                else f"{p.faculty_profile.designation}, {p.faculty_profile.department}"
                if p.faculty_profile
                else ""
            ),
        }
        for p in people
    ]


@router.get("/api/chats")
def list_conversations(
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    parts = db.scalars(
        select(ChatParticipant).where(ChatParticipant.user_id == user.id, ChatParticipant.status == "active")
    ).all()
    conv_ids = [p.conversation_id for p in parts]
    if not conv_ids:
        return []
    read_map = {p.conversation_id: p.last_read_at for p in parts}
    convs = db.scalars(
        select(ChatConversation).where(
            ChatConversation.id.in_(conv_ids), ChatConversation.college_id == user.college_id
        )
    ).all()

    all_parts = db.scalars(
        select(ChatParticipant).where(ChatParticipant.conversation_id.in_(conv_ids), ChatParticipant.status == "active")
    ).all()
    uids = {p.user_id for p in all_parts}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}

    out = []
    for c in convs:
        c_parts = [p for p in all_parts if p.conversation_id == c.id]
        other = next((users[p.user_id] for p in c_parts if p.user_id != user.id and p.user_id in users), None)
        last_msg = db.scalar(
            select(ChatMessage).where(ChatMessage.conversation_id == c.id).order_by(ChatMessage.created_at.desc())
        )
        unread = db.scalar(
            select(func.count(ChatMessage.id)).where(
                ChatMessage.conversation_id == c.id,
                ChatMessage.sender_id != user.id,
                ChatMessage.created_at > read_map[c.id],
            )
        ) or 0
        out.append(
            {
                "id": c.id,
                "type": c.type,
                "name": c.name if c.type == "group" else (other.name if other else "Direct Message"),
                "other_user_id": other.id if c.type == "dm" and other else None,
                "member_count": len(c_parts),
                "unread_count": unread,
                "last_message": last_msg.content[:80] if last_msg else None,
                "last_message_at": last_msg.created_at.isoformat() if last_msg else c.created_at.isoformat(),
            }
        )
    out.sort(key=lambda x: x["last_message_at"], reverse=True)
    return out


@router.post("/api/chats/dm", status_code=201)
def start_or_get_dm(
    payload: StartDMRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    if payload.recipient_user_id == user.id:
        raise HTTPException(status_code=400, detail="Cannot DM yourself")
    other = db.scalar(
        select(User).where(
            User.id == payload.recipient_user_id,
            User.college_id == user.college_id,
            User.is_disabled.is_(False),
        )
    )
    if not other:
        raise HTTPException(status_code=404, detail="User not found in your college")
    if _is_blocked_between(db, user.id, other.id):
        raise HTTPException(status_code=403, detail="Cannot message a blocked user")

    # Reuse existing DM if present
    my_dm_ids = db.scalars(
        select(ChatParticipant.conversation_id)
        .join(ChatConversation, ChatConversation.id == ChatParticipant.conversation_id)
        .where(ChatParticipant.user_id == user.id, ChatConversation.type == "dm")
    ).all()
    if my_dm_ids:
        existing_id = db.scalar(
            select(ChatParticipant.conversation_id).where(
                ChatParticipant.conversation_id.in_(my_dm_ids),
                ChatParticipant.user_id == other.id,
            )
        )
        if existing_id:
            return {"id": existing_id, "type": "dm", "name": other.name, "other_user_id": other.id}

    conv = ChatConversation(college_id=user.college_id, type="dm", created_by=user.id)
    db.add(conv)
    db.flush()
    db.add(ChatParticipant(conversation_id=conv.id, user_id=user.id, is_admin=True))
    db.add(ChatParticipant(conversation_id=conv.id, user_id=other.id, is_admin=True))
    db.commit()
    return {"id": conv.id, "type": "dm", "name": other.name, "other_user_id": other.id}


@router.post("/api/chats/groups", status_code=201)
def create_group_chat(
    payload: CreateGroupRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    member_ids = set(payload.member_user_ids) - {user.id}
    valid_members = db.scalars(
        select(User).where(
            User.id.in_(member_ids),
            User.college_id == user.college_id,
            User.is_disabled.is_(False),
        )
    ).all()
    if not valid_members:
        raise HTTPException(status_code=400, detail="Select at least one valid user from your college")

    conv = ChatConversation(college_id=user.college_id, type="group", name=payload.name.strip(), created_by=user.id)
    db.add(conv)
    db.flush()
    db.add(ChatParticipant(conversation_id=conv.id, user_id=user.id, is_admin=True))
    for m in valid_members:
        if not _is_blocked_between(db, user.id, m.id):
            db.add(ChatParticipant(conversation_id=conv.id, user_id=m.id, is_admin=False))
    db.commit()
    return {"id": conv.id, "type": "group", "name": conv.name}


@router.get("/api/chats/{conv_id}/messages")
def list_chat_messages(
    conv_id: str,
    limit: int = Query(default=60, le=200),
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    part = db.scalar(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == user.id,
            ChatParticipant.status == "active",
        )
    )
    if not part:
        raise HTTPException(status_code=404, detail="Conversation not found")

    msgs = db.scalars(
        select(ChatMessage).where(ChatMessage.conversation_id == conv_id).order_by(ChatMessage.created_at.desc()).limit(limit)
    ).all()
    msgs.reverse()
    part.last_read_at = utcnow()
    db.commit()

    uids = {m.sender_id for m in msgs}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}
    return [
        {
            "id": m.id,
            "conversation_id": m.conversation_id,
            "sender_id": m.sender_id,
            "sender_name": users[m.sender_id].name if m.sender_id in users else "",
            "client_msg_id": m.client_msg_id,
            "content": m.content,
            "created_at": m.created_at.isoformat(),
        }
        for m in msgs
    ]


@router.post("/api/chats/{conv_id}/messages", status_code=201)
async def send_chat_message(
    conv_id: str,
    payload: ChatMessageCreate,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    conv = db.get(ChatConversation, conv_id)
    part = db.scalar(
        select(ChatParticipant).where(
            ChatParticipant.conversation_id == conv_id,
            ChatParticipant.user_id == user.id,
            ChatParticipant.status == "active",
        )
    )
    if not conv or not part:
        raise HTTPException(status_code=404, detail="Conversation not found")

    if conv.type == "dm":
        other_part = db.scalar(
            select(ChatParticipant).where(
                ChatParticipant.conversation_id == conv_id, ChatParticipant.user_id != user.id
            )
        )
        if other_part and _is_blocked_between(db, user.id, other_part.user_id):
            raise HTTPException(status_code=403, detail="Messaging blocked between users")

    if payload.client_msg_id:
        existing = db.scalar(
            select(ChatMessage).where(
                ChatMessage.conversation_id == conv_id,
                ChatMessage.sender_id == user.id,
                ChatMessage.client_msg_id == payload.client_msg_id,
            )
        )
        if existing:
            return {
                "id": existing.id,
                "conversation_id": existing.conversation_id,
                "sender_id": existing.sender_id,
                "sender_name": user.name,
                "client_msg_id": existing.client_msg_id,
                "content": existing.content,
                "created_at": existing.created_at.isoformat(),
                "deduplicated": True,
            }

    msg = ChatMessage(
        conversation_id=conv_id,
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
            select(ChatMessage).where(
                ChatMessage.conversation_id == conv_id,
                ChatMessage.sender_id == user.id,
                ChatMessage.client_msg_id == payload.client_msg_id,
            )
        )
        if existing:
            return {
                "id": existing.id,
                "conversation_id": existing.conversation_id,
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
        "conversation_id": msg.conversation_id,
        "sender_id": msg.sender_id,
        "sender_name": user.name,
        "client_msg_id": msg.client_msg_id,
        "content": msg.content,
        "created_at": msg.created_at.isoformat(),
    }
    await ws_manager.broadcast(f"chat:{conv_id}", out)
    return out


@router.websocket("/ws/chats/{conv_id}")
async def chat_websocket(websocket: WebSocket, conv_id: str, token: str = Query(...)):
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
        part = db.scalar(
            select(ChatParticipant).where(
                ChatParticipant.conversation_id == conv_id,
                ChatParticipant.user_id == user_id,
                ChatParticipant.status == "active",
            )
        ) if user_id else None
        if not sess or sess.revoked_at is not None or not user or user.is_disabled or not part:
            await websocket.close(code=4003)
            return
    finally:
        db.close()

    room = f"chat:{conv_id}"
    await ws_manager.connect(room, user.id, websocket)
    try:
        while True:
            data = await websocket.receive_json()
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        ws_manager.disconnect(room, websocket)


# --- Safety: Block & Report ---

@router.get("/api/safety/blocks")
def list_my_blocks(user: User = Depends(require_verified_college_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(UserBlock).where(UserBlock.blocker_id == user.id)).all()
    uids = [r.blocked_id for r in rows]
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(uids))).all()} if uids else {}
    return [
        {"user_id": r.blocked_id, "name": users[r.blocked_id].name if r.blocked_id in users else "", "created_at": r.created_at.isoformat()}
        for r in rows
    ]


@router.post("/api/safety/block/{target_user_id}", status_code=201)
def block_user(
    target_user_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    if target_user_id == user.id:
        raise HTTPException(status_code=400, detail="Cannot block yourself")
    target = db.scalar(select(User).where(User.id == target_user_id, User.college_id == user.college_id))
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if not db.get(UserBlock, (user.id, target.id)):
        db.add(UserBlock(blocker_id=user.id, blocked_id=target.id))
        db.commit()
    return {"message": f"Blocked {target.name}"}


@router.delete("/api/safety/block/{target_user_id}")
def unblock_user(
    target_user_id: str,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    row = db.get(UserBlock, (user.id, target_user_id))
    if row:
        db.delete(row)
        db.commit()
    return {"message": "User unblocked"}


@router.post("/api/safety/report-account", status_code=201)
def report_account(
    payload: ReportAccountRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    target = db.scalar(select(User).where(User.id == payload.reported_user_id, User.college_id == user.college_id))
    if not target:
        raise HTTPException(status_code=404, detail="Account not found")
    rep = AccountReport(
        reporter_id=user.id,
        reported_user_id=target.id,
        college_id=user.college_id,
        reason=payload.reason.strip(),
        details=payload.details,
    )
    db.add(rep)
    db.flush()
    notify_all_founders(
        db,
        category="account_report",
        title="Suspicious Account Reported",
        body=f"{user.name} reported {target.name} ({target.email}): {payload.reason}",
        data={"report_id": rep.id, "reported_user_id": target.id},
    )
    db.commit()
    return {"id": rep.id, "status": rep.status}


@router.post("/api/safety/report-message", status_code=201)
def report_message(
    payload: ReportMessageRequest,
    user: User = Depends(require_verified_college_user),
    db: Session = Depends(get_db),
):
    """Copies ONLY the single reported message into MessageReport for Founder review."""
    if payload.source_type == "forum":
        msg = db.get(ForumMessage, payload.message_id)
        if not msg:
            raise HTTPException(status_code=404, detail="Message not found")
        forum = db.get(Forum, msg.forum_id)
        if not forum or not check_forum_access(db, forum, user)["can_view"]:
            raise HTTPException(status_code=404, detail="Message not found")
        conv_or_forum_id = msg.forum_id
        sender_id = msg.sender_id
        text_snap = msg.content
        sent_at = msg.created_at
    else:
        msg = db.get(ChatMessage, payload.message_id)
        if not msg:
            raise HTTPException(status_code=404, detail="Message not found")
        part = db.scalar(
            select(ChatParticipant).where(
                ChatParticipant.conversation_id == msg.conversation_id,
                ChatParticipant.user_id == user.id,
            )
        )
        if not part:
            raise HTTPException(status_code=404, detail="Message not found")
        conv_or_forum_id = msg.conversation_id
        sender_id = msg.sender_id
        text_snap = msg.content
        sent_at = msg.created_at

    rep = MessageReport(
        reporter_id=user.id,
        source_type=payload.source_type,
        message_id=payload.message_id,
        conversation_or_forum_id=conv_or_forum_id,
        reported_sender_id=sender_id,
        message_snapshot_text=text_snap,
        message_sent_at=sent_at,
        reason=payload.reason.strip(),
        details=payload.details,
    )
    db.add(rep)
    db.flush()
    notify_all_founders(
        db,
        category="message_report",
        title="Reported Chat Message",
        body=f"{user.name} reported a {payload.source_type} message for: {payload.reason}",
        data={"report_id": rep.id},
    )
    db.commit()
    return {"id": rep.id, "status": rep.status}
