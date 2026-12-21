"""Accounts tables. Deleting a user deletes their sessions, saves and friendships."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import TypeDecorator

from app.db import Base


def utcNow() -> datetime:
    return datetime.now(timezone.utc)


class UtcDateTime(TypeDecorator):
    """SQLite drops time zones; store UTC and always hand back aware datetimes."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    # As typed at sign-up, for display. usernameKey (lower case) is what must be unique.
    username: Mapped[str] = mapped_column(String(40))
    usernameKey: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    passwordHash: Mapped[str] = mapped_column(String(300))
    createdAt: Mapped[datetime] = mapped_column(UtcDateTime, default=utcNow)


class AuthSession(Base):
    """A signed-in browser. The cookie holds a random token; only its SHA-256 is stored."""

    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    tokenHash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    userId: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    createdAt: Mapped[datetime] = mapped_column(UtcDateTime, default=utcNow)
    expiresAt: Mapped[datetime] = mapped_column(UtcDateTime)


class GameSave(Base):
    """One game's cloud save for one user. data is the game's own JSON, opaque to the
    server; data = NULL with a bumped revision records a reset, so other devices learn
    about it instead of re-uploading the old progress."""

    __tablename__ = "saves"
    __table_args__ = (UniqueConstraint("userId", "game"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    userId: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    game: Mapped[str] = mapped_column(String(40))
    revision: Mapped[int] = mapped_column(Integer, default=1)
    data: Mapped[str | None] = mapped_column(Text, nullable=True)
    # A short list of {label, value} the game reports for the account page.
    stats: Mapped[str | None] = mapped_column(Text, nullable=True)
    updatedAt: Mapped[datetime] = mapped_column(UtcDateTime, default=utcNow)


class Friendship(Base):
    """One row per pair of users, whichever way the request went. lowId/highId make a
    second request in the other direction collide with the first."""

    __tablename__ = "friendships"
    __table_args__ = (
        UniqueConstraint("lowId", "highId"),
        CheckConstraint("lowId < highId"),
        CheckConstraint("status IN ('pending', 'accepted')"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    requesterId: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    addresseeId: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    lowId: Mapped[int] = mapped_column(Integer)
    highId: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(10), default="pending")
    createdAt: Mapped[datetime] = mapped_column(UtcDateTime, default=utcNow)
    acceptedAt: Mapped[datetime | None] = mapped_column(UtcDateTime, nullable=True)
