"""SQLite database setup and SQLAlchemy ORM models for Space."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Generator

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Table, Text, create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker

from backend.config import ensure_data_dirs, get_settings


def utcnow() -> datetime:
    """Return naive UTC timestamp matching SQLite CURRENT_TIMESTAMP conventions."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    """Base declarative class for Space ORM models."""


game_categories = Table(
    "game_categories",
    Base.metadata,
    Column("game_id", Integer, ForeignKey("games.id", ondelete="CASCADE"), primary_key=True),
    Column("category_id", Integer, ForeignKey("categories.id", ondelete="CASCADE"), primary_key=True),
)


class Category(Base):
    """User-defined custom library category (e.g. Cozy, Pokemon, Backlog Gems)."""

    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)

    games: Mapped[list[Game]] = relationship(
        secondary=game_categories,
        back_populates="categories",
    )


class Game(Base):
    """Core game library entry matching DB.md schema."""

    __tablename__ = "games"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    slug: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    exe_path: Mapped[str] = mapped_column(Text, nullable=False)
    launch_args: Mapped[str] = mapped_column(Text, default="", nullable=False)
    save_folder_path: Mapped[str] = mapped_column(Text, default="", nullable=False)
    install_status: Mapped[str] = mapped_column(String(32), default="installed", nullable=False)
    completion_status: Mapped[str] = mapped_column(String(32), default="backlog", nullable=False)
    tier_rank: Mapped[str] = mapped_column(String(16), default="Unranked", nullable=False)
    tier_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    platform: Mapped[str] = mapped_column(String(32), default="PC", nullable=False)
    launch_mode: Mapped[str] = mapped_column(String(16), default="auto", nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    synopsis: Mapped[str] = mapped_column(Text, default="", nullable=False)
    release_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    total_playtime_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_played_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)

    assets: Mapped[GameAsset | None] = relationship(
        back_populates="game",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    play_sessions: Mapped[list[PlaySession]] = relationship(
        back_populates="game",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="desc(PlaySession.started_at)",
    )
    save_backups: Mapped[list[SaveBackup]] = relationship(
        back_populates="game",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="desc(SaveBackup.created_at)",
    )
    categories: Mapped[list[Category]] = relationship(
        secondary=game_categories,
        back_populates="games",
    )


class GameAsset(Base):
    """Locally cached artwork asset paths for a game."""

    __tablename__ = "game_assets"

    game_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("games.id", ondelete="CASCADE"),
        primary_key=True,
    )
    steamgriddb_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cover_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    hero_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    logo_path: Mapped[str | None] = mapped_column(Text, nullable=True)

    game: Mapped[Game] = relationship(back_populates="assets")


class PlaySession(Base):
    """Recorded gameplay session duration."""

    __tablename__ = "play_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("games.id", ondelete="CASCADE"),
        nullable=False,
    )
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    ended_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    duration_seconds: Mapped[int] = mapped_column(Integer, nullable=False)

    game: Mapped[Game] = relationship(back_populates="play_sessions")


class SaveBackup(Base):
    """Timestamped .zip archive of a game's save directory."""

    __tablename__ = "save_backups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    game_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("games.id", ondelete="CASCADE"),
        nullable=False,
    )
    zip_path: Mapped[str] = mapped_column(Text, nullable=False)
    file_size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)

    game: Mapped[Game] = relationship(back_populates="save_backups")


class IgnoredPath(Base):
    """Executable/ROM paths explicitly removed by the user so auto-sync skips them."""

    __tablename__ = "ignored_paths"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    exe_path_lower: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


def create_sqlite_engine(db_url: str | None = None) -> Engine:
    """Create SQLite engine with foreign key enforcement and WAL mode."""
    settings = ensure_data_dirs()
    url = db_url or f"sqlite:///{settings.db_path.as_posix()}"
    sqlite_engine = create_engine(
        url,
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(sqlite_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.close()

    return sqlite_engine


engine = create_sqlite_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def init_db(target_engine: Engine | None = None) -> None:
    """Create all database tables if they do not exist and apply lightweight column migrations."""
    ensure_data_dirs()
    eng = target_engine or engine
    Base.metadata.create_all(bind=eng)
    with eng.begin() as conn:
        cols = {row[1] for row in conn.execute(text("PRAGMA table_info(games)")).fetchall()}
        if "launch_mode" not in cols:
            conn.execute(text("ALTER TABLE games ADD COLUMN launch_mode VARCHAR(16) NOT NULL DEFAULT 'auto'"))
        if "is_favorite" not in cols:
            conn.execute(text("ALTER TABLE games ADD COLUMN is_favorite BOOLEAN NOT NULL DEFAULT 0"))
        if "tier_order" not in cols:
            conn.execute(text("ALTER TABLE games ADD COLUMN tier_order INTEGER NOT NULL DEFAULT 0"))


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped SQLAlchemy session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
