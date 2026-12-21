"""Request bodies for the accounts API, and the JSON views the API sends back."""
from __future__ import annotations

import json
import re
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app import config
from app.models import GameSave, User

usernamePattern = re.compile(rf"^[A-Za-z0-9_-]{{{config.usernameMinLength},{config.usernameMaxLength}}}$")


def checkUsername(value: str) -> str:
    value = value.strip()
    if not usernamePattern.match(value):
        raise ValueError(
            f"Usernames are {config.usernameMinLength}-{config.usernameMaxLength} letters, numbers, - or _."
        )
    return value


def checkPassword(value: str) -> str:
    if len(value) < config.passwordMinLength:
        raise ValueError(f"Passwords need at least {config.passwordMinLength} characters.")
    if len(value) > config.passwordMaxLength:
        raise ValueError(f"Passwords can be at most {config.passwordMaxLength} characters.")
    return value


class SignupBody(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=1000)

    _username = field_validator("username")(checkUsername)
    _password = field_validator("password")(checkPassword)


class LoginBody(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=1000)


class PasswordChangeBody(BaseModel):
    currentPassword: str = Field(max_length=1000)
    newPassword: str = Field(max_length=1000)

    _newPassword = field_validator("newPassword")(checkPassword)


class DeleteAccountBody(BaseModel):
    password: str = Field(max_length=1000)


class FriendRequestBody(BaseModel):
    username: str = Field(max_length=100)


class StatItem(BaseModel):
    label: str = Field(min_length=1, max_length=config.maxStatLabelLength)
    value: str | int | float = Field(union_mode="left_to_right")

    @field_validator("value")
    @classmethod
    def shortValue(cls, value: str | int | float) -> str | int | float:
        if isinstance(value, str) and len(value) > config.maxStatValueLength:
            raise ValueError("Stat values must be short.")
        if isinstance(value, float) and value != value:  # NaN
            raise ValueError("Stat values must be numbers or text.")
        return value


class SaveBody(BaseModel):
    """data: the game's save (any JSON), or null to reset. baseRevision: the revision this
    device last synced; a mismatch means another device wrote first (409)."""

    data: Any = None
    stats: list[StatItem] | None = Field(default=None, max_length=config.maxStatItems)
    baseRevision: int | None = None
    force: bool = False


def userView(user: User) -> dict:
    return {"id": user.id, "username": user.username, "createdAt": user.createdAt.isoformat()}


def publicUserView(user: User) -> dict:
    return {"username": user.username, "createdAt": user.createdAt.isoformat()}


def statsOf(save: GameSave) -> list[dict]:
    if not save.stats:
        return []
    try:
        loaded = json.loads(save.stats)
    except ValueError:
        return []
    return loaded if isinstance(loaded, list) else []


def saveView(save: GameSave | None, game: str, includeData: bool = True) -> dict:
    if save is None:
        view = {"game": game, "revision": 0, "updatedAt": None, "hasProgress": False, "stats": []}
        if includeData:
            view["data"] = None
        return view
    view = {
        "game": game,
        "revision": save.revision,
        "updatedAt": save.updatedAt.isoformat(),
        "hasProgress": save.data is not None,
        "stats": statsOf(save),
    }
    if includeData:
        view["data"] = json.loads(save.data) if save.data is not None else None
    return view
