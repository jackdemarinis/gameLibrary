"""Cloud saves: one JSON blob per game per player, with a revision number.

GET    /api/saves                every game's summary (stats, no data), for the account page
GET    /api/saves/{game}         this game's save (revision 0 and data null if none yet)
PUT    /api/saves/{game}         {data, stats, baseRevision, force} -> the new revision
DELETE /api/saves/{game}         reset progress (kept as data null, so devices hear of it)

A PUT whose baseRevision isn't the stored revision gets 409 with the stored save, unless
force is set: the game then decides (see each game's src/shared/cloudSave.ts).

The write routes are async with no await between reading the revision and writing,
so on the one event loop a check and its write can't interleave with another write.
"""
import json

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import config
from app.db import getDb
from app.models import GameSave, User, utcNow
from app.schemas import SaveBody, saveView
from app.security import currentUser

router = APIRouter(prefix="/api/saves")


def checkGame(game: str) -> str:
    if game not in config.savedGames:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That game has no cloud saves.")
    return game


def findSave(db: Session, user: User, game: str) -> GameSave | None:
    return db.scalar(select(GameSave).where(GameSave.userId == user.id, GameSave.game == game))


def writeSave(db: Session, user: User, game: str, data, stats) -> GameSave:
    try:
        return writeSaveOnce(db, user, game, data, stats)
    except IntegrityError:
        # Two first saves raced to create the row; the loser updates the winner's.
        db.rollback()
        return writeSaveOnce(db, user, game, data, stats)


def writeSaveOnce(db: Session, user: User, game: str, data, stats) -> GameSave:
    save = findSave(db, user, game)
    if save is None:
        save = GameSave(userId=user.id, game=game, revision=0)
        db.add(save)
    save.revision += 1
    save.data = None if data is None else json.dumps(data, separators=(",", ":"))
    save.stats = None if data is None or stats is None else json.dumps(stats, separators=(",", ":"))
    save.updatedAt = utcNow()
    db.commit()
    return save


@router.get("")
def listSaves(db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    saves = {save.game: save for save in db.scalars(select(GameSave).where(GameSave.userId == user.id))}
    return {"saves": [saveView(saves.get(game), game, includeData=False) for game in sorted(config.savedGames)]}


@router.get("/{game}")
def getSave(game: str, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    return saveView(findSave(db, user, checkGame(game)), game)


@router.put("/{game}")
async def putSave(game: str, request: Request, db: Session = Depends(getDb), user: User = Depends(currentUser)):
    checkGame(game)
    declared = request.headers.get("content-length")
    if declared is not None and declared.isdigit() and int(declared) > config.maxSaveBytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That save is too big.")
    raw = await request.body()
    if len(raw) > config.maxSaveBytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That save is too big.")
    try:
        body = SaveBody.model_validate_json(raw)
    except ValidationError as problem:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, problem.errors(include_url=False, include_context=False, include_input=False))

    current = findSave(db, user, game)
    currentRevision = current.revision if current else 0
    if not body.force and body.baseRevision is not None and body.baseRevision != currentRevision:
        return JSONResponse(status_code=status.HTTP_409_CONFLICT, content={"conflict": saveView(current, game)})

    stats = [item.model_dump() for item in body.stats] if body.stats is not None else None
    save = writeSave(db, user, game, body.data, stats)
    return saveView(save, game, includeData=False)


@router.delete("/{game}")
async def resetSave(game: str, db: Session = Depends(getDb), user: User = Depends(currentUser)) -> dict:
    checkGame(game)
    save = writeSave(db, user, game, None, None)
    return saveView(save, game, includeData=False)
