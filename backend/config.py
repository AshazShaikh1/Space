"""Runtime configuration, directory paths, and persistent user settings for Space."""

from __future__ import annotations

import json
import os
import sys
from functools import lru_cache
from pathlib import Path
from typing import Any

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


def _clean_dir_list(values: list[str] | None) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values or []:
        s = (raw or "").strip()
        if len(s) >= 2 and s[0] == s[-1] and s[0] in {'"', "'"}:
            s = s[1:-1].strip()
        if not s:
            continue
        expanded = os.path.expanduser(os.path.expandvars(s))
        key = expanded.lower().rstrip("\\/")
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(expanded)
    return cleaned


def _auto_discover_games_dirs() -> list[str]:
    """Discover common Windows game folders that actually exist on disk."""
    candidates = [
        r"C:\Games",
        r"D:\Games",
        r"E:\Games",
        r"F:\Games",
        r"C:\XboxGames",
        r"D:\XboxGames",
    ]
    found = [c for c in candidates if Path(c).is_dir()]
    return found or [r"C:\Games"]


class Settings:
    """Application settings resolved from environment variables and data/settings.json."""

    app_name: str = "Space"
    host: str = os.getenv("SPACE_HOST", "127.0.0.1")
    port: int = int(os.getenv("SPACE_PORT", "8742"))

    data_dir: Path = Path(os.getenv("SPACE_DATA_DIR", _default_data_dir()))
    db_path: Path = Path(os.getenv("SPACE_DB_PATH", data_dir / "library.db"))
    media_dir: Path = Path(os.getenv("SPACE_MEDIA_DIR", data_dir / "media"))
    backups_dir: Path = Path(os.getenv("SPACE_BACKUPS_DIR", data_dir / "backups"))
    settings_path: Path = data_dir / "settings.json"

    games_dir: Path = Path(os.getenv("SPACE_GAMES_DIR", r"C:\Games"))
    downloads_dir: Path = Path(os.getenv("SPACE_DOWNLOADS_DIR", r"C:\GameDownload"))

    steamgriddb_api_key: str = os.getenv("STEAMGRIDDB_API_KEY", "").strip()
    steam_api_key: str = os.getenv("STEAM_API_KEY", "").strip()
    steamgriddb_base_url: str = "https://www.steamgriddb.com/api/v2"
    max_save_backups: int = int(os.getenv("SPACE_MAX_SAVE_BACKUPS", "10"))
    auto_sync_enabled: bool = os.getenv("SPACE_AUTO_SYNC", "1").strip() not in {"0", "false", "no"}
    auto_sync_interval_seconds: float = float(os.getenv("SPACE_AUTO_SYNC_INTERVAL", "10"))
    install_check_interval_seconds: float = float(os.getenv("SPACE_INSTALL_CHECK_INTERVAL", "3600"))

    def __init__(self) -> None:
        self.data_dir = Path(os.getenv("SPACE_DATA_DIR", _default_data_dir()))
        self.db_path = Path(os.getenv("SPACE_DB_PATH", self.data_dir / "library.db"))
        self.media_dir = Path(os.getenv("SPACE_MEDIA_DIR", self.data_dir / "media"))
        self.backups_dir = Path(os.getenv("SPACE_BACKUPS_DIR", self.data_dir / "backups"))
        self.settings_path = self.data_dir / "settings.json"
        self.games_dir = Path(os.getenv("SPACE_GAMES_DIR", r"C:\Games"))
        self.downloads_dir = Path(os.getenv("SPACE_DOWNLOADS_DIR", r"C:\GameDownload"))
        self.steamgriddb_api_key = os.getenv("STEAMGRIDDB_API_KEY", "").strip()
        self.steam_api_key = os.getenv("STEAM_API_KEY", "").strip()
        self.auto_sync_enabled = os.getenv("SPACE_AUTO_SYNC", "1").strip() not in {"0", "false", "no"}
        self.auto_sync_interval_seconds = float(os.getenv("SPACE_AUTO_SYNC_INTERVAL", "10"))
        self.install_check_interval_seconds = float(os.getenv("SPACE_INSTALL_CHECK_INTERVAL", "3600"))

        self.games_dirs: list[Path] = []
        self.downloads_dirs: list[Path] = []
        self.apply_user_settings_file()

    def apply_user_settings_file(self) -> None:
        """Overlay persisted data/settings.json values when present."""
        raw = load_user_settings_raw(self.settings_path)
        if "games_dirs" in raw and isinstance(raw["games_dirs"], list):
            cleaned = _clean_dir_list(raw["games_dirs"])
            self.games_dirs = [Path(p) for p in cleaned]
            if self.games_dirs:
                self.games_dir = self.games_dirs[0]
        elif os.getenv("SPACE_GAMES_DIR"):
            self.games_dirs = [self.games_dir]
        else:
            self.games_dirs = [Path(p) for p in _auto_discover_games_dirs()]
            self.games_dir = self.games_dirs[0]

        if "downloads_dirs" in raw and isinstance(raw["downloads_dirs"], list):
            cleaned = _clean_dir_list(raw["downloads_dirs"])
            self.downloads_dirs = [Path(p) for p in cleaned]
            if self.downloads_dirs:
                self.downloads_dir = self.downloads_dirs[0]
        else:
            self.downloads_dirs = [self.downloads_dir] if self.downloads_dir else []

        if isinstance(raw.get("steamgriddb_api_key"), str) and raw["steamgriddb_api_key"].strip():
            self.steamgriddb_api_key = raw["steamgriddb_api_key"].strip()
        if isinstance(raw.get("steam_api_key"), str) and raw["steam_api_key"].strip():
            self.steam_api_key = raw["steam_api_key"].strip()
        if isinstance(raw.get("auto_sync_enabled"), bool):
            self.auto_sync_enabled = raw["auto_sync_enabled"]
        if isinstance(raw.get("install_check_interval_seconds"), (int, float)):
            self.install_check_interval_seconds = max(60.0, float(raw["install_check_interval_seconds"]))


def load_user_settings_raw(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_user_settings(updates: dict[str, Any], settings: Settings | None = None) -> Settings:
    """Persist user settings into data/settings.json and refresh the active Settings object."""
    cfg = settings or get_settings()
    ensure_data_dirs(cfg)
    raw = load_user_settings_raw(cfg.settings_path)

    if "games_dirs" in updates and updates["games_dirs"] is not None:
        raw["games_dirs"] = _clean_dir_list(updates["games_dirs"])
    if "downloads_dirs" in updates and updates["downloads_dirs"] is not None:
        raw["downloads_dirs"] = _clean_dir_list(updates["downloads_dirs"])
    if "steamgriddb_api_key" in updates and updates["steamgriddb_api_key"] is not None:
        val = str(updates["steamgriddb_api_key"]).strip()
        if val:
            raw["steamgriddb_api_key"] = val
        else:
            raw.pop("steamgriddb_api_key", None)
    if "steam_api_key" in updates and updates["steam_api_key"] is not None:
        val = str(updates["steam_api_key"]).strip()
        if val:
            raw["steam_api_key"] = val
        else:
            raw.pop("steam_api_key", None)
    if "auto_sync_enabled" in updates and updates["auto_sync_enabled"] is not None:
        raw["auto_sync_enabled"] = bool(updates["auto_sync_enabled"])
    if "install_check_interval_seconds" in updates and updates["install_check_interval_seconds"] is not None:
        raw["install_check_interval_seconds"] = max(60, int(updates["install_check_interval_seconds"]))

    cfg.settings_path.write_text(json.dumps(raw, indent=2), encoding="utf-8")
    cfg.apply_user_settings_file()
    return cfg


def get_games_dirs(settings: Settings | None = None) -> list[Path]:
    """Return deduplicated list of configured local game directories (respects tests patching games_dir)."""
    cfg = settings or get_settings()
    raw_file = load_user_settings_raw(cfg.settings_path)
    if isinstance(raw_file.get("games_dirs"), list):
        file_paths = [Path(p) for p in _clean_dir_list(raw_file["games_dirs"])]
        if not file_paths:
            return []
        if cfg.games_dir in file_paths:
            return file_paths
        return [cfg.games_dir]

    configured = list(getattr(cfg, "games_dirs", []))
    if configured and cfg.games_dir == configured[0]:
        raw_list = configured
    else:
        raw_list = [cfg.games_dir]

    paths: list[Path] = []
    seen: set[str] = set()
    for p in raw_list:
        key = str(p).lower().rstrip("\\/")
        if not key or key in seen:
            continue
        seen.add(key)
        paths.append(p)
    return paths


def get_downloads_dirs(settings: Settings | None = None) -> list[Path]:
    """Return deduplicated list of configured local download directories."""
    cfg = settings or get_settings()
    raw_file = load_user_settings_raw(cfg.settings_path)
    if isinstance(raw_file.get("downloads_dirs"), list):
        file_paths = [Path(p) for p in _clean_dir_list(raw_file["downloads_dirs"])]
        if not file_paths:
            return []
        if cfg.downloads_dir in file_paths:
            return file_paths
        return [cfg.downloads_dir]

    configured = list(getattr(cfg, "downloads_dirs", []))
    if configured and cfg.downloads_dir == configured[0]:
        raw_list = configured
    else:
        raw_list = [cfg.downloads_dir] if cfg.downloads_dir else []

    paths: list[Path] = []
    seen: set[str] = set()
    for p in raw_list:
        key = str(p).lower().rstrip("\\/")
        if not key or key in seen:
            continue
        seen.add(key)
        paths.append(p)
    return paths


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
