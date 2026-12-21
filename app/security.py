"""Passwords, session tokens, the signed-in-user dependency and sign-in throttling."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from collections import deque
from datetime import timedelta

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config
from app.db import getDb
from app.models import AuthSession, User, utcNow

# ---------------------------------------------------------------- passwords

# scrypt from the standard library: memory-hard, no native dependency to build.
# n=2^15, r=8 uses 32 MiB and roughly 50-100 ms per hash.
scryptN = 2**15
scryptR = 8
scryptP = 1
scryptMaxMem = 64 * 1024 * 1024


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def scrypt(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, maxmem=scryptMaxMem, dklen=32)


def hashPassword(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = scrypt(password, salt, scryptN, scryptR, scryptP)
    return f"scrypt${scryptN}${scryptR}${scryptP}${b64(salt)}${b64(digest)}"


def verifyPassword(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, digest = stored.split("$")
        if scheme != "scrypt":
            return False
        actual = scrypt(password, base64.b64decode(salt), int(n), int(r), int(p))
        return hmac.compare_digest(actual, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


# Checked when the username doesn't exist, so a miss takes as long as a wrong password.
dummyHash = hashPassword(secrets.token_hex(16))

# ---------------------------------------------------------------- sessions


def hashToken(token: str) -> str:
    return hashlib.sha256(token.encode("ascii", "ignore")).hexdigest()


def sessionLifetime() -> timedelta:
    return timedelta(days=config.sessionDays)


def startSession(db: Session, user: User, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    db.add(AuthSession(tokenHash=hashToken(token), userId=user.id, expiresAt=utcNow() + sessionLifetime()))
    db.commit()
    setSessionCookie(response, token)


def setSessionCookie(response: Response, token: str) -> None:
    response.set_cookie(
        config.sessionCookieName,
        token,
        max_age=int(sessionLifetime().total_seconds()),
        path="/",
        httponly=True,
        secure=config.cookieSecure,
        samesite="lax",
    )


def clearSessionCookie(response: Response) -> None:
    response.delete_cookie(config.sessionCookieName, path="/", httponly=True, secure=config.cookieSecure, samesite="lax")


def findSession(db: Session, request: Request) -> AuthSession | None:
    token = request.cookies.get(config.sessionCookieName)
    if not token or len(token) > 200:
        return None
    found = db.scalar(select(AuthSession).where(AuthSession.tokenHash == hashToken(token)))
    if found is None:
        return None
    if found.expiresAt <= utcNow():
        db.delete(found)
        db.commit()
        return None
    return found


def optionalUser(request: Request, db: Session = Depends(getDb)) -> User | None:
    found = findSession(db, request)
    if found is None:
        return None
    request.state.authSession = found
    return db.get(User, found.userId)


def currentUser(user: User | None = Depends(optionalUser)) -> User:
    """FastAPI dependency for every route that needs a signed-in player."""
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in first.")
    return user


def refreshSession(db: Session, request: Request, response: Response) -> None:
    """Sliding expiry: a session used within its lifetime keeps going. Renewed at most
    daily, and only from the account check, so ordinary requests never write."""
    found: AuthSession | None = getattr(request.state, "authSession", None)
    if found is None:
        return
    renewed = utcNow() + sessionLifetime()
    if renewed - found.expiresAt > timedelta(days=1):
        found.expiresAt = renewed
        db.commit()
        setSessionCookie(response, request.cookies[config.sessionCookieName])


# ---------------------------------------------------------------- throttling


def clientAddress(request: Request) -> str:
    # Behind Cloudflare Tunnel -> Caddy, the socket peer is the proxy.
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0]
    return forwarded.strip() or (request.client.host if request.client else "unknown")


class SlidingLimiter:
    """Counts events per key over a window, in memory (the server runs one replica)."""

    def __init__(self, windowSeconds: int, limit: int, maxKeys: int = 20000):
        self.windowSeconds = windowSeconds
        self.limit = limit
        self.maxKeys = maxKeys
        self.events: dict[str, deque[float]] = {}

    def prune(self, key: str, now: float) -> deque[float]:
        events = self.events.setdefault(key, deque())
        while events and events[0] <= now - self.windowSeconds:
            events.popleft()
        return events

    def blocked(self, key: str) -> bool:
        return len(self.prune(key, time.monotonic())) >= self.limit

    def hit(self, key: str) -> None:
        if len(self.events) > self.maxKeys:
            now = time.monotonic()
            for staleKey in [k for k, v in self.events.items() if not v or v[-1] <= now - self.windowSeconds]:
                del self.events[staleKey]
        self.prune(key, time.monotonic()).append(time.monotonic())

    def reset(self, key: str) -> None:
        self.events.pop(key, None)

    def clear(self) -> None:
        self.events.clear()


userFailures = SlidingLimiter(config.loginWindowSeconds, config.maxLoginFailuresPerUser)
addressFailures = SlidingLimiter(config.loginWindowSeconds, config.maxLoginFailuresPerAddress)
signups = SlidingLimiter(config.signupWindowSeconds, config.maxSignupsPerAddress)
