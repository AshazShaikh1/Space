"""Runtime configuration and directory paths for Space."""

from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
IS_FROZEN = bool(getattr(sys, "frozen", False))
BASE_DIR = Path(sys.executable).resolve().parent if IS_FROZEN else BACKEND_DIR.parent


def _default_data_dir() -> Path:
    if IS_FROZEN:
        local_app_data = os.getenv("LOCALAPPDATA") or os.getenv("APPDATA")
        if local_app_data:
            return Path(local_app_data) / "Space" / "data"
    return BASE_DIR / "data"


# Load .env from backend/ or executable folder first, then project root if present.
load_dotenv(BACKEND_DIR / ".env")
load_dotenv(BASE_DIR / ".env")
if IS_FROZEN:
    load_dotenv(_default_data_dir() / ".env")


class Settings:
    """Application settings resolved from environment variables."""

    app_name: str = "Space"
    host: str = os.getenv("SPACE_HOST", "127.0.0.1")
    port: int = int(os.getenv("SPACE_PORT", "8742"))

    data_dir: Path = Path(os.getenv("SPACE_DATA_DIR", _default_data_dir()))
    db_path: Path = Path(os.getenv("SPACE_DB_PATH", data_dir / "library.db"))
    media_dir: Path = Path(os.getenv("SPACE_MEDIA_DIR", data_dir / "media"))
    backups_dir: Path = Path(os.getenv("SPACE_BACKUPS_DIR", data_dir / "backups"))

    games_dir: Path = Path(os.getenv("SPACE_GAMES_DIR", r"C:\Games"))
    downloads_dir: Path = Path(os.getenv("SPACE_DOWNLOADS_DIR", r"C:\GameDownload"))

    steamgriddb_api_key: str = os.getenv("STEAMGRIDDB_API_KEY", "").strip()
    steam_api_key: str = os.getenv("STEAM_API_KEY", "").strip()
    steamgriddb_base_url: str = "https://www.steamgriddb.com/api/v2"
    max_save_backups: int = int(os.getenv("SPACE_MAX_SAVE_BACKUPS", "10"))
    auto_sync_enabled: bool = os.getenv("SPACE_AUTO_SYNC", "1").strip() not in {"0", "false", "no"}
    auto_sync_interval_seconds: float = float(os.getenv("SPACE_AUTO_SYNC_INTERVAL", "10"))
    install_check_interval_seconds: float = float(os.getenv("SPACE_INSTALL_CHECK_INTERVAL", "3600"))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()


def ensure_data_dirs(settings: Settings | None = None) -> Settings:
    """Create required local storage directories if they do not exist."""
    cfg = settings or get_settings()
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    cfg.media_dir.mkdir(parents=True, exist_ok=True)
    cfg.backups_dir.mkdir(parents=True, exist_ok=True)
    return cfg
