"""Sign up, sign in, sign out, change password, delete account.

No email: an account is a username and a password. Sessions are httpOnly cookies
holding a random token (see app/security.py).
"""
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import security
from app.db import getDb
from app.models import AuthSession, User
from app.schemas import DeleteAccountBody, LoginBody, PasswordChangeBody, SignupBody, userView

router = APIRouter(prefix="/api/account")

wrongCredentials = "Wrong username or password."
tooManyTries = "Too many sign-in attempts. Wait a few minutes and try again."


def endCurrentSession(db: Session, request: Request) -> None:
    found = security.findSession(db, request)
    if found is not None:
        db.delete(found)
        db.commit()


@router.get("/me")
def me(request: Request, response: Response, db: Session = Depends(getDb), user: User | None = Depends(security.optionalUser)) -> dict:
    """Who is signed in. 200 with user null when nobody is, so pages can check quietly."""
    if user is None:
        return {"user": None}
    security.refreshSession(db, request, response)
    return {"user": userView(user)}


@router.post("/signup", status_code=status.HTTP_201_CREATED)
def signup(body: SignupBody, request: Request, response: Response, db: Session = Depends(getDb)) -> dict:
    address = security.clientAddress(request)
    if security.signups.blocked(address):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many new accounts from here. Try again later.")
    user = User(username=body.username, usernameKey=body.username.lower(), passwordHash=security.hashPassword(body.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "That username is taken.")
    security.signups.hit(address)
    endCurrentSession(db, request)
    security.startSession(db, user, response)
    return {"user": userView(user)}


@router.post("/login")
def login(body: LoginBody, request: Request, response: Response, db: Session = Depends(getDb)) -> dict:
    usernameKey = body.username.strip().lower()
    address = security.clientAddress(request)
    if security.userFailures.blocked(usernameKey) or security.addressFailures.blocked(address):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, tooManyTries)
    user = db.scalar(select(User).where(User.usernameKey == usernameKey))
    # Hash even for unknown names, so response time doesn't reveal which names exist.
    passwordOk = security.verifyPassword(body.password, user.passwordHash if user else security.dummyHash)
    if user is None or not passwordOk:
        security.userFailures.hit(usernameKey)
        security.addressFailures.hit(address)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, wrongCredentials)
    security.userFailures.reset(usernameKey)
    endCurrentSession(db, request)
    security.startSession(db, user, response)
    return {"user": userView(user)}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(getDb)) -> dict:
    endCurrentSession(db, request)
    security.clearSessionCookie(response)
    return {"ok": True}


@router.post("/logoutEverywhere")
def logoutEverywhere(response: Response, db: Session = Depends(getDb), user: User = Depends(security.currentUser)) -> dict:
    db.execute(delete(AuthSession).where(AuthSession.userId == user.id))
    db.commit()
    security.clearSessionCookie(response)
    return {"ok": True}


@router.post("/password")
def changePassword(
    body: PasswordChangeBody,
    request: Request,
    db: Session = Depends(getDb),
    user: User = Depends(security.currentUser),
) -> dict:
    if not security.verifyPassword(body.currentPassword, user.passwordHash):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Your current password is wrong.")
    user.passwordHash = security.hashPassword(body.newPassword)
    # Every other signed-in browser has to sign in again with the new password.
    keep = request.state.authSession.id
    db.execute(delete(AuthSession).where(AuthSession.userId == user.id, AuthSession.id != keep))
    db.commit()
    return {"ok": True}


@router.post("/delete")
def deleteAccount(
    body: DeleteAccountBody,
    response: Response,
    db: Session = Depends(getDb),
    user: User = Depends(security.currentUser),
) -> dict:
    if not security.verifyPassword(body.password, user.passwordHash):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "That password is wrong.")
    db.delete(user)  # sessions, saves and friendships go with it (ON DELETE CASCADE)
    db.commit()
    security.clearSessionCookie(response)
    return {"ok": True}
