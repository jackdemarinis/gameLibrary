"""Friends: requests by username, accept, decline or remove, and friends' game stats.

GET    /api/friends                         {friends, incoming, outgoing}
POST   /api/friends/requests  {username}    send a request (accepts theirs if they asked first)
POST   /api/friends/{username}/accept       accept their request
DELETE /api/friends/{username}              decline, cancel or unfriend: whatever is between you
GET    /api/players/{username}              a friend's (or your own) profile and game stats
"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import config
from app.db import getDb
from app.models import Friendship, GameSave, User, utcNow
from app.schemas import FriendRequestBody, publicUserView, saveView
from app.security import currentUser

router = APIRouter()

noSuchPlayer = "No player with that username."


def findUser(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(User.usernameKey == username.strip().lower()))


def between(db: Session, first: int, second: int) -> Friendship | None:
    low, high = sorted((first, second))
    return db.scalar(select(Friendship).where(Friendship.lowId == low, Friendship.highId == high))


def countWhere(db: Session, *conditions) -> int:
    return db.scalar(select(func.count()).select_from(Friendship).where(*conditions)) or 0


def friendCount(db: Session, userId: int) -> int:
    return countWhere(db, Friendship.status == "accepted", or_(Friendship.lowId == userId, Friendship.highId == userId))


def accept(db: Session, link: Friendship, user: User) -> None:
    if friendCount(db, user.id) >= config.maxFriends:
        raise HTTPException(status.HTTP_409_CONFLICT, f"You can have at most {config.maxFriends} friends.")
    link.status = "accepted"
    link.acceptedAt = utcNow()
    db.commit()


@router.get("/api/friends")
def listFriends(db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    links = db.scalars(
        select(Friendship).where(or_(Friendship.lowId == user.id, Friendship.highId == user.id))
    ).all()
    otherIds = [link.highId if link.lowId == user.id else link.lowId for link in links]
    others = {other.id: other for other in db.scalars(select(User).where(User.id.in_(otherIds)))} if otherIds else {}
    friends, incoming, outgoing = [], [], []
    for link, otherId in zip(links, otherIds):
        other = others.get(otherId)
        if other is None:
            continue
        entry = {**publicUserView(other), "since": (link.acceptedAt or link.createdAt).isoformat()}
        if link.status == "accepted":
            friends.append(entry)
        elif link.addresseeId == user.id:
            incoming.append(entry)
        else:
            outgoing.append(entry)
    byName = lambda entry: entry["username"].lower()  # noqa: E731
    return {"friends": sorted(friends, key=byName), "incoming": sorted(incoming, key=byName), "outgoing": sorted(outgoing, key=byName)}


@router.post("/api/friends/requests")
def sendRequest(body: FriendRequestBody, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    other = findUser(db, body.username)
    if other is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, noSuchPlayer)
    if other.id == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That's you.")
    link = between(db, user.id, other.id)
    if link is not None:
        if link.status == "accepted":
            raise HTTPException(status.HTTP_409_CONFLICT, f"You and {other.username} are already friends.")
        if link.requesterId == user.id:
            raise HTTPException(status.HTTP_409_CONFLICT, f"You already asked {other.username}.")
        accept(db, link, user)  # they asked first: asking back means yes
        return {"status": "accepted", "player": publicUserView(other)}
    if countWhere(db, Friendship.requesterId == user.id, Friendship.status == "pending") >= config.maxPendingRequests:
        raise HTTPException(status.HTTP_409_CONFLICT, "You have too many requests waiting. Cancel some first.")
    if friendCount(db, user.id) >= config.maxFriends:
        raise HTTPException(status.HTTP_409_CONFLICT, f"You can have at most {config.maxFriends} friends.")
    low, high = sorted((user.id, other.id))
    db.add(Friendship(requesterId=user.id, addresseeId=other.id, lowId=low, highId=high, status="pending"))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "There's already a request between you two.")
    return {"status": "pending", "player": publicUserView(other)}


@router.post("/api/friends/{username}/accept")
def acceptRequest(username: str, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    other = findUser(db, username)
    link = between(db, user.id, other.id) if other else None
    if other is None or link is None or link.status != "pending" or link.addresseeId != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No request from that player.")
    accept(db, link, user)
    return {"status": "accepted", "player": publicUserView(other)}


@router.delete("/api/friends/{username}")
def removeFriend(username: str, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    other = findUser(db, username)
    link = between(db, user.id, other.id) if other else None
    if link is not None:
        db.delete(link)
        db.commit()
    return {"ok": True}


@router.get("/api/players/{username}")
def playerProfile(username: str, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    """Stats are for friends only. Anyone else gets the same 404 as a missing name."""
    other = findUser(db, username)
    if other is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, noSuchPlayer)
    if other.id != user.id:
        link = between(db, user.id, other.id)
        if link is None or link.status != "accepted":
            raise HTTPException(status.HTTP_404_NOT_FOUND, noSuchPlayer)
    saves = {save.game: save for save in db.scalars(select(GameSave).where(GameSave.userId == other.id))}
    return {
        "player": publicUserView(other),
        "friendCount": friendCount(db, other.id),
        "saves": [saveView(saves.get(game), game, includeData=False) for game in sorted(config.savedGames)],
    }
