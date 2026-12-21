"""The accounts database: one SQLite file (see config.databaseUrl).

The engine is created on first use, so code that never touches accounts (the room
relay and its tests) never opens a database file.
"""
from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app import config


class Base(DeclarativeBase):
    pass


databaseUrl = config.databaseUrl
engineInstance: Engine | None = None
sessionFactory: sessionmaker[Session] | None = None


def useDatabase(url: str) -> None:
    """Point the app at another database (tests use a temporary file)."""
    global databaseUrl, engineInstance, sessionFactory
    if engineInstance is not None:
        engineInstance.dispose()
    databaseUrl = url
    engineInstance = None
    sessionFactory = None


def onSqliteConnect(connection, _record) -> None:
    cursor = connection.cursor()
    # WAL lets readers and the writer work at once; foreign keys make deletes cascade;
    # busy_timeout waits for a lock instead of failing under concurrent writes.
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA busy_timeout=5000")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.close()


def engine() -> Engine:
    global engineInstance, sessionFactory
    if engineInstance is None:
        isSqlite = databaseUrl.startswith("sqlite")
        if isSqlite and ":memory:" not in databaseUrl:
            Path(databaseUrl.split("///", 1)[1]).parent.mkdir(parents=True, exist_ok=True)
        created = create_engine(
            databaseUrl,
            future=True,
            pool_pre_ping=True,
            connect_args={"check_same_thread": False} if isSqlite else {},
        )
        if isSqlite:
            event.listen(created, "connect", onSqliteConnect)
        from app import models  # noqa: F401  (registers the tables)

        Base.metadata.create_all(created)
        engineInstance = created
        sessionFactory = sessionmaker(bind=created, autoflush=False, expire_on_commit=False)
    return engineInstance


def getDb() -> Iterator[Session]:
    """FastAPI dependency: one session per request, rolled back if the request fails."""
    engine()
    assert sessionFactory is not None
    session = sessionFactory()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
