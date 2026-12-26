from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.database import get_db
from app.core.deps import notify_user, require_student
from app.core.security import utcnow
from app.models.accounts import User
from app.models.events import Event, Payment, Registration, Team, TeamMember, TeammateListing, TeammateRequest

router = APIRouter(prefix="/api", tags=["teammate-finder"])


class TeammateListingUpsert(BaseModel):
    desired_size: int = Field(ge=2, le=20)
    note: str | None = Field(default=None, max_length=280)


class SendTeammateRequest(BaseModel):
    target_user_id: str | None = None
    target_team_id: str | None = None


def _get_student_active_team(db: Session, event_id: str, user_id: str) -> Team | None:
    return db.scalar(
        select(Team)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(
            Team.event_id == event_id,
            Team.status != "cancelled",
            TeamMember.user_id == user_id,
            TeamMember.status == "active",
        )
    )


def _serialize_team(db: Session, team: Team) -> dict:
    members = db.scalars(
        select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active").order_by(TeamMember.joined_at.asc())
    ).all()
    uids = [m.user_id for m in members]
    users = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(uids))).all()
    } if uids else {}
    return {
        "id": team.id,
        "name": team.name,
        "leader_id": team.leader_id,
        "desired_size": team.desired_size,
        "current_size": len(members),
        "is_listed": team.is_listed_for_teammates,
        "note": team.note,
        "status": team.status,
        "members": [
            {
                "user_id": m.user_id,
                "name": users[m.user_id].name if m.user_id in users else "",
                "avatar_url": users[m.user_id].avatar_url if m.user_id in users else None,
                "stream": users[m.user_id].student_profile.stream if m.user_id in users and users[m.user_id].student_profile else "",
                "skills": users[m.user_id].student_profile.skills if m.user_id in users and users[m.user_id].student_profile else [],
                "is_leader": m.user_id == team.leader_id,
                "payment_status": m.payment_status,
            }
            for m in members
        ],
    }


@router.get("/events/{event_id}/teammates")
def get_teammate_finder(
    event_id: str,
    user: User = Depends(require_student),  # Students ONLY — faculty/management strictly blocked!
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    if ev.participation_type != "team":
        raise HTTPException(status_code=400, detail="Teammate finder is only for team events")

    my_team = _get_student_active_team(db, ev.id, user.id)
    my_listing = db.scalar(
        select(TeammateListing).where(
            TeammateListing.event_id == ev.id, TeammateListing.user_id == user.id, TeammateListing.is_active.is_(True)
        )
    )

    # All active solo listings (students not yet in a team)
    solo_listings = db.scalars(
        select(TeammateListing).where(
            TeammateListing.event_id == ev.id,
            TeammateListing.is_active.is_(True),
            TeammateListing.team_id.is_(None),
        )
    ).all()
    solo_uids = {l.user_id for l in solo_listings}
    users_map = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(solo_uids))).all()
    } if solo_uids else {}

    # Partial teams still looking for members
    open_teams = db.scalars(
        select(Team).where(
            Team.event_id == ev.id,
            Team.is_listed_for_teammates.is_(True),
            Team.status == "forming",
        )
    ).all()

    # Requests involving current user
    all_reqs = db.scalars(
        select(TeammateRequest).where(
            TeammateRequest.event_id == ev.id,
            or_(
                TeammateRequest.from_user_id == user.id,
                TeammateRequest.target_user_id == user.id,
                TeammateRequest.target_team_id == (my_team.id if my_team else "__none__"),
            ),
        )
    ).all()
    req_uids = {r.from_user_id for r in all_reqs} | {r.target_user_id for r in all_reqs if r.target_user_id}
    req_users = {
        u.id: u
        for u in db.scalars(select(User).options(joinedload(User.student_profile)).where(User.id.in_(req_uids))).all()
    } if req_uids else {}

    # Accepted section disappears automatically once user is in a team!
    accepted_for_me = []
    if my_team is None:
        for r in all_reqs:
            if r.from_user_id == user.id and r.status == "accepted":
                target_label = ""
                if r.target_team_id:
                    tt = db.get(Team, r.target_team_id)
                    target_label = tt.name if tt else "Team"
                elif r.target_user_id and r.target_user_id in req_users:
                    target_label = req_users[r.target_user_id].name
                accepted_for_me.append(
                    {
                        "request_id": r.id,
                        "target_user_id": r.target_user_id,
                        "target_team_id": r.target_team_id,
                        "target_label": target_label,
                        "status": r.status,
                    }
                )

    incoming = []
    for r in all_reqs:
        is_for_me = (r.target_user_id == user.id) or (my_team is not None and my_team.leader_id == user.id and r.target_team_id == my_team.id)
        if is_for_me and r.status == "pending":
            sender = req_users.get(r.from_user_id)
            incoming.append(
                {
                    "request_id": r.id,
                    "from_user_id": r.from_user_id,
                    "from_name": sender.name if sender else "",
                    "from_stream": sender.student_profile.stream if sender and sender.student_profile else "",
                    "from_skills": sender.student_profile.skills if sender and sender.student_profile else [],
                    "status": r.status,
                }
            )

    outgoing_targets = {
        (r.target_user_id, r.target_team_id): r.status
        for r in all_reqs
        if r.from_user_id == user.id and r.status in ("pending", "accepted")
    }

    entries = []
    for l in solo_listings:
        if l.user_id == user.id:
            continue
        u = users_map.get(l.user_id)
        if not u:
            continue
        entries.append(
            {
                "entry_type": "solo",
                "user_id": u.id,
                "name": u.name,
                "avatar_url": u.avatar_url,
                "stream": u.student_profile.stream if u.student_profile else "",
                "batch": u.student_profile.batch if u.student_profile else "",
                "skills": u.student_profile.skills if u.student_profile else [],
                "desired_size": l.desired_size,
                "note": l.note,
                "my_request_status": outgoing_targets.get((u.id, None)),
            }
        )

    for t in open_teams:
        if my_team and t.id == my_team.id:
            continue
        ts = _serialize_team(db, t)
        if ts["current_size"] >= ts["desired_size"]:
            continue
        entries.append(
            {
                "entry_type": "team",
                "team_id": t.id,
                **ts,
                "my_request_status": outgoing_targets.get((None, t.id)),
            }
        )

    return {
        "event_id": ev.id,
        "team_min_size": ev.team_min_size,
        "team_max_size": ev.team_max_size,
        "my_team": _serialize_team(db, my_team) if my_team else None,
        "my_listing": (
            {
                "id": my_listing.id,
                "user_id": user.id,
                "name": user.name,
                "desired_size": my_listing.desired_size,
                "note": my_listing.note,
            }
            if my_listing
            else None
        ),
        "accepted_requests": accepted_for_me,
        "incoming_requests": incoming,
        "open_entries": entries,
    }


@router.post("/events/{event_id}/teammates/listing", status_code=201)
def upsert_teammate_listing(
    event_id: str,
    payload: TeammateListingUpsert,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev or ev.participation_type != "team":
        raise HTTPException(status_code=404, detail="Team event not found")
    if payload.desired_size < ev.team_min_size or payload.desired_size > ev.team_max_size:
        raise HTTPException(
            status_code=422,
            detail=f"Desired team size must be between {ev.team_min_size} and {ev.team_max_size}",
        )

    my_team = _get_student_active_team(db, ev.id, user.id)
    if my_team:
        my_team.desired_size = payload.desired_size
        my_team.note = payload.note
        my_team.is_listed_for_teammates = True
        db.commit()
        return {"team_id": my_team.id, "desired_size": my_team.desired_size, "is_listed": True}

    existing = db.scalar(
        select(TeammateListing).where(TeammateListing.event_id == ev.id, TeammateListing.user_id == user.id)
    )
    if existing:
        existing.desired_size = payload.desired_size
        existing.note = payload.note
        existing.is_active = True
        existing.team_id = None
    else:
        db.add(
            TeammateListing(
                event_id=ev.id,
                user_id=user.id,
                desired_size=payload.desired_size,
                note=payload.note,
                is_active=True,
            )
        )
    db.commit()
    return {"listed": True, "desired_size": payload.desired_size}


@router.delete("/events/{event_id}/teammates/listing")
def remove_teammate_listing(
    event_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    listing = db.scalar(
        select(TeammateListing).where(TeammateListing.event_id == event_id, TeammateListing.user_id == user.id)
    )
    if listing:
        listing.is_active = False
    my_team = _get_student_active_team(db, event_id, user.id)
    if my_team and my_team.leader_id == user.id:
        my_team.is_listed_for_teammates = False
    db.commit()
    return {"listed": False}


@router.post("/events/{event_id}/teammates/request", status_code=201)
def send_teammate_request(
    event_id: str,
    payload: SendTeammateRequest,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    ev = db.scalar(select(Event).where(Event.id == event_id, Event.college_id == user.college_id))
    if not ev or ev.participation_type != "team":
        raise HTTPException(status_code=404, detail="Team event not found")
    if bool(payload.target_user_id) == bool(payload.target_team_id):
        raise HTTPException(status_code=422, detail="Specify either target_user_id or target_team_id")
    if _get_student_active_team(db, ev.id, user.id):
        raise HTTPException(status_code=409, detail="You are already in a team for this event")
    if payload.target_user_id == user.id:
        raise HTTPException(status_code=400, detail="Cannot request yourself")

    notify_uid: str | None = None
    if payload.target_user_id:
        target_l = db.scalar(
            select(TeammateListing).where(
                TeammateListing.event_id == ev.id,
                TeammateListing.user_id == payload.target_user_id,
                TeammateListing.is_active.is_(True),
            )
        )
        if not target_l:
            raise HTTPException(status_code=404, detail="Listed teammate not found")
        notify_uid = payload.target_user_id
    else:
        team = db.scalar(
            select(Team).where(Team.id == payload.target_team_id, Team.event_id == ev.id, Team.status == "forming")
        )
        if not team:
            raise HTTPException(status_code=404, detail="Open team not found")
        notify_uid = team.leader_id

    dup = db.scalar(
        select(TeammateRequest).where(
            TeammateRequest.event_id == ev.id,
            TeammateRequest.from_user_id == user.id,
            TeammateRequest.target_user_id == payload.target_user_id,
            TeammateRequest.target_team_id == payload.target_team_id,
            TeammateRequest.status.in_(("pending", "accepted")),
        )
    )
    if dup:
        return {"id": dup.id, "status": dup.status}

    req = TeammateRequest(
        event_id=ev.id,
        from_user_id=user.id,
        target_user_id=payload.target_user_id,
        target_team_id=payload.target_team_id,
        status="pending",
    )
    db.add(req)
    db.flush()
    if notify_uid:
        notify_user(
            db,
            user_id=notify_uid,
            category="teammate_request",
            title=f"Teammate Request — {ev.title}",
            body=f"{user.name} wants to team up with you for {ev.title}.",
            data={"event_id": ev.id, "request_id": req.id},
        )
    db.commit()
    return {"id": req.id, "status": req.status}


@router.post("/teammates/requests/{req_id}/accept")
def accept_teammate_request(
    req_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    req = db.scalar(select(TeammateRequest).where(TeammateRequest.id == req_id).with_for_update())
    if not req or req.status != "pending":
        raise HTTPException(status_code=404, detail="Pending request not found")

    if req.target_user_id:
        if req.target_user_id != user.id:
            raise HTTPException(status_code=403, detail="Not authorized")
    elif req.target_team_id:
        team = db.get(Team, req.target_team_id)
        if not team or team.leader_id != user.id:
            raise HTTPException(status_code=403, detail="Only team leader can accept requests")

    req.status = "accepted"
    notify_user(
        db,
        user_id=req.from_user_id,
        category="teammate_accepted",
        title="Teammate Request Accepted!",
        body=f"{user.name} accepted your teammate request. Open Look for Teammates to tap Join!",
        data={"event_id": req.event_id, "request_id": req.id},
    )
    db.commit()
    return {"id": req.id, "status": "accepted"}


@router.post("/teammates/requests/{req_id}/decline")
def decline_teammate_request(
    req_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    req = db.scalar(select(TeammateRequest).where(TeammateRequest.id == req_id).with_for_update())
    if not req or req.status != "pending":
        raise HTTPException(status_code=404, detail="Pending request not found")
    if req.target_user_id and req.target_user_id != user.id:
        raise HTTPException(status_code=403, detail="Unauthorized")
    if req.target_team_id:
        team = db.get(Team, req.target_team_id)
        if not team or team.leader_id != user.id:
            raise HTTPException(status_code=403, detail="Unauthorized")
    req.status = "declined"
    db.commit()
    return {"id": req.id, "status": "declined"}


@router.post("/teammates/requests/{req_id}/join")
def join_accepted_teammate(
    req_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    """
    Concurrency-safe Join: locks the target team / event row `FOR UPDATE` so if two
    students try to take the last spot simultaneously, ONLY ONE succeeds!
    Automatically closes all other pending/accepted requests for this student and removes
    the team from open listings once desired_size is reached.
    """
    req = db.scalar(
        select(TeammateRequest)
        .where(TeammateRequest.id == req_id, TeammateRequest.from_user_id == user.id)
        .with_for_update()
    )
    if not req or req.status != "accepted":
        raise HTTPException(status_code=400, detail="Request is not in accepted state")

    ev = db.scalar(select(Event).where(Event.id == req.event_id).with_for_update())
    if _get_student_active_team(db, ev.id, user.id):
        raise HTTPException(status_code=409, detail="You are already in a team for this event")

    team: Team | None = None
    if req.target_team_id:
        team = db.scalar(select(Team).where(Team.id == req.target_team_id).with_for_update())
        if not team or team.status != "forming":
            raise HTTPException(status_code=409, detail="This team is no longer open")
    else:
        # Target was a solo listed student -> check if they already formed a team, or create one now!
        team = _get_student_active_team(db, ev.id, req.target_user_id)
        if team:
            team = db.scalar(select(Team).where(Team.id == team.id).with_for_update())
        else:
            target_l = db.scalar(
                select(TeammateListing).where(
                    TeammateListing.event_id == ev.id, TeammateListing.user_id == req.target_user_id
                )
            )
            target_u = db.get(User, req.target_user_id)
            desired = target_l.desired_size if target_l else ev.team_max_size
            team = Team(
                event_id=ev.id,
                name=f"{target_u.name.split()[0]}'s Squad" if target_u else "Campus Squad",
                leader_id=req.target_user_id,
                desired_size=desired,
                is_listed_for_teammates=True,
                note=target_l.note if target_l else None,
                status="forming",
            )
            db.add(team)
            db.flush()
            db.add(TeamMember(team_id=team.id, user_id=req.target_user_id, status="active", payment_status="unpaid"))
            if target_l:
                target_l.team_id = team.id
                target_l.is_active = False
            db.flush()

    active_members = db.scalars(
        select(TeamMember).where(TeamMember.team_id == team.id, TeamMember.status == "active")
    ).all()
    if len(active_members) >= team.desired_size:
        raise HTTPException(status_code=409, detail="Sorry, the last spot in this team was just taken!")

    # Add joining student to team
    existing_tm = db.get(TeamMember, (team.id, user.id))
    if existing_tm:
        existing_tm.status = "active"
    else:
        db.add(TeamMember(team_id=team.id, user_id=user.id, status="active", payment_status="unpaid"))

    req.status = "joined"
    new_size = len(active_members) + 1

    # Deactivate joining student's solo listing
    my_l = db.scalar(
        select(TeammateListing).where(TeammateListing.event_id == ev.id, TeammateListing.user_id == user.id)
    )
    if my_l:
        my_l.is_active = False
        my_l.team_id = team.id

    # Close ALL other pending/accepted outgoing & incoming requests for this student in this event
    other_reqs = db.scalars(
        select(TeammateRequest).where(
            TeammateRequest.event_id == ev.id,
            TeammateRequest.id != req.id,
            TeammateRequest.status.in_(("pending", "accepted")),
            or_(TeammateRequest.from_user_id == user.id, TeammateRequest.target_user_id == user.id),
        )
    ).all()
    for o in other_reqs:
        o.status = "closed"

    # Once desired_size is reached, team leaves the open list and closes pending requests to it
    if new_size >= team.desired_size:
        team.is_listed_for_teammates = False
        team.status = "complete"
        full_reqs = db.scalars(
            select(TeammateRequest).where(
                TeammateRequest.event_id == ev.id,
                TeammateRequest.target_team_id == team.id,
                TeammateRequest.status.in_(("pending", "accepted")),
            )
        ).all()
        for fr in full_reqs:
            fr.status = "closed"

    db.commit()
    return {"team": _serialize_team(db, team), "joined": True}


@router.post("/teams/{team_id}/leave")
def leave_team(
    team_id: str,
    user: User = Depends(require_student),
    db: Session = Depends(get_db),
):
    team = db.scalar(select(Team).where(Team.id == team_id).with_for_update())
    if not team:
        raise HTTPException(status_code=404, detail="Team not found")
    ev = db.get(Event, team.event_id)
    if utcnow() > ev.reg_close_at:
        raise HTTPException(status_code=403, detail="Cannot leave a team after registration closes.")

    tm = db.get(TeamMember, (team.id, user.id))
    if not tm or tm.status != "active":
        raise HTTPException(status_code=400, detail="Not an active member of this team")

    # Enforce clear rules for paid teams
    team_paid = db.scalar(
        select(Registration).where(
            Registration.team_id == team.id,
            Registration.status == "confirmed",
        )
    )
    if team_paid and ev.team_payment_mode == "leader_pays" and team.leader_id == user.id:
        raise HTTPException(
            status_code=409,
            detail="As the leader who paid for this team, please cancel the team registration first before leaving.",
        )

    tm.status = "left"
    remaining = db.scalars(
        select(TeamMember)
        .where(TeamMember.team_id == team.id, TeamMember.status == "active")
        .order_by(TeamMember.joined_at.asc())
    ).all()

    if not remaining:
        team.status = "cancelled"
        team.is_listed_for_teammates = False
    else:
        if team.leader_id == user.id:
            team.leader_id = remaining[0].user_id
        if team.status == "complete" and len(remaining) < team.desired_size:
            team.status = "forming"
            team.is_listed_for_teammates = True

    db.commit()
    return {"left": True, "new_leader_id": team.leader_id if remaining else None, "team_status": team.status}
