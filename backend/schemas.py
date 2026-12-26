"""Pydantic request and response schemas for the Space API."""

from __future__ import annotations

import os
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _clean_path_input(value: str | None) -> str | None:
    """Trim whitespace, strip matching surrounding quotes, and expand env vars/~ on local paths."""
    if value is None:
        return None
    cleaned = value.strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in {'"', "'"}:
        cleaned = cleaned[1:-1].strip()
    if not cleaned:
        return cleaned
    if cleaned.lower().startswith(("steam://", "com.epicgames.launcher://", "http://", "https://")):
        return cleaned
    return os.path.expanduser(os.path.expandvars(cleaned))

InstallStatus = Literal["installed", "archived"]
CompletionStatus = Literal["playing", "completed", "100%", "backlog", "dropped"]
TierRank = Literal["S", "A", "B", "C", "Unranked"]
PlatformType = Literal["PC", "GBA", "Emulated"]
LaunchMode = Literal["auto", "eco", "minimize"]


class CategoryCreate(BaseModel):
    """Payload to create a custom library category."""

    name: str = Field(..., min_length=1, max_length=64)


class CategoryOut(BaseModel):
    """Serialized custom library category."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    slug: str


class GameAssetsOut(BaseModel):
    """Serialized artwork URLs and local paths for a game."""

    model_config = ConfigDict(from_attributes=True)

    steamgriddb_id: int | None = None
    cover_path: str | None = None
    hero_path: str | None = None
    logo_path: str | None = None
    cover_url: str | None = None
    hero_url: str | None = None
    logo_url: str | None = None


class PlaySessionOut(BaseModel):
    """Serialized play session entry."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    game_id: int
    started_at: datetime
    ended_at: datetime
    duration_seconds: int


class SaveBackupOut(BaseModel):
    """Serialized save-file backup snapshot."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    game_id: int
    zip_path: str
    file_size_bytes: int | None = None
    created_at: datetime


class GameCreate(BaseModel):
    """Payload to add a new game to Space."""

    title: str = Field(..., min_length=1, max_length=255)
    exe_path: str = Field(..., min_length=1)
    launch_args: str = ""
    save_folder_path: str | None = None
    install_status: InstallStatus = "installed"
    completion_status: CompletionStatus = "backlog"
    tier_rank: TierRank = "Unranked"
    tier_order: int = 0
    platform: PlatformType = "PC"
    launch_mode: LaunchMode = "auto"
    is_favorite: bool = False
    category_ids: list[int] = []
    synopsis: str = ""
    release_year: int | None = None
    notes: str = ""

    # Optional artwork choices from /api/scraper/search or local file overrides
    steamgriddb_id: int | None = None
    cover_url: str | None = None
    hero_url: str | None = None
    logo_url: str | None = None
    auto_fetch_art: bool = True

    @field_validator("exe_path", "save_folder_path", mode="before")
    @classmethod
    def _normalize_paths(cls, value: object) -> object:
        if isinstance(value, str):
            return _clean_path_input(value)
        return value


class GameUpdate(BaseModel):
    """Partial update payload for PATCH /api/games/{id}."""

    title: str | None = Field(default=None, min_length=1, max_length=255)
    exe_path: str | None = None
    launch_args: str | None = None
    save_folder_path: str | None = None
    install_status: InstallStatus | None = None
    completion_status: CompletionStatus | None = None
    tier_rank: TierRank | None = None
    tier_order: int | None = None
    platform: PlatformType | None = None
    launch_mode: LaunchMode | None = None
    is_favorite: bool | None = None
    category_ids: list[int] | None = None
    synopsis: str | None = None
    release_year: int | None = None
    notes: str | None = None
    steamgriddb_id: int | None = None
    cover_url: str | None = None
    hero_url: str | None = None
    logo_url: str | None = None

    @field_validator("exe_path", "save_folder_path", mode="before")
    @classmethod
    def _normalize_paths(cls, value: object) -> object:
        if isinstance(value, str):
            return _clean_path_input(value)
        return value


class GameOut(BaseModel):
    """Game record returned by list and detail endpoints."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    slug: str
    exe_path: str
    launch_args: str
    save_folder_path: str
    install_status: str
    completion_status: str
    tier_rank: str
    tier_order: int = 0
    platform: str
    launch_mode: str = "auto"
    is_favorite: bool = False
    categories: list[CategoryOut] = []
    synopsis: str
    release_year: int | None = None
    notes: str
    total_playtime_seconds: int
    last_played_at: datetime | None = None
    created_at: datetime
    assets: GameAssetsOut | None = None


class GameDetailOut(GameOut):
    """Extended game record including play history and save backups."""

    play_sessions: list[PlaySessionOut] = []
    save_backups: list[SaveBackupOut] = []


class ScraperAssetCandidate(BaseModel):
    """Single candidate image returned by SteamGridDB."""

    id: int
    url: str
    thumb: str | None = None
    width: int | None = None
    height: int | None = None
    mime: str | None = None


class ScraperGameResult(BaseModel):
    """Search match from SteamGridDB with candidate artwork."""

    steamgriddb_id: int
    name: str
    release_year: int | None = None
    covers: list[ScraperAssetCandidate] = []
    heroes: list[ScraperAssetCandidate] = []
    logos: list[ScraperAssetCandidate] = []


class ScraperSearchResponse(BaseModel):
    """Response payload for GET /api/scraper/search."""

    query: str
    api_key_configured: bool
    results: list[ScraperGameResult] = []


class SaveDetectionCandidate(BaseModel):
    """Discovered candidate save folder."""

    path: str
    source: str


class SaveDetectionResponse(BaseModel):
    """Response payload for FitGirl/Windows save-folder detection."""

    app_id: str | None = None
    emulator: str | None = None
    detected_save_path: str | None = None
    candidates: list[SaveDetectionCandidate] = []


class LaunchGameRequest(BaseModel):
    """Optional desktop runtime context for Eco Zero-VRAM teardown launches."""

    eco_teardown: bool = False
    relaunch_exe: str | None = None
    relaunch_cwd: str | None = None


class LaunchGameResponse(BaseModel):
    """Response returned when a game is launched."""

    status: str
    game_id: int
    title: str
    pid: int
    started_at: datetime
    launch_mode: Literal["eco", "minimize"] = "minimize"
    teardown: bool = False


class CompletedSessionEventOut(BaseModel):
    """Summary of the last completed session for a game."""

    game_id: int
    title: str
    started_at: datetime
    ended_at: datetime
    duration_seconds: int
    backup_id: int | None = None
    backup_error: str | None = None


class GameStatusOut(BaseModel):
    """Live running status and last session summary for a game."""

    game_id: int
    running: bool
    pid: int | None = None
    started_at: datetime | None = None
    last_completed_session: CompletedSessionEventOut | None = None


class RestoreBackupResponse(BaseModel):
    """Response returned after restoring a save backup snapshot."""

    restored_backup_id: int
    restored_to: str
    safety_backup: SaveBackupOut | None = None


class SteamAccountOut(BaseModel):
    steam_id: str
    account_name: str
    persona_name: str
    auto_login: bool


class StoreStatusResponse(BaseModel):
    steam_accounts: list[SteamAccountOut] = []
    steam_api_key_configured: bool
    steam_installed_count: int
    epic_installed_count: int = 0
    epic_connected: bool
    epic_login_url: str


class SteamImportRequest(BaseModel):
    steam_id: str | None = None
    api_key: str | None = None
    save_api_key: bool = True
    tag_category: bool = True
    mode: Literal["auto", "local", "public", "api"] = "auto"


class EpicImportRequest(BaseModel):
    auth_code: str | None = None
    tag_category: bool = True


class StoreImportResponse(BaseModel):
    store: str
    total_found: int
    imported_count: int
    updated_count: int
    skipped_count: int
    titles: list[str] = []
    warning: str | None = None


class TierReorderRequest(BaseModel):
    """Payload to persist the exact position order of games inside a ranking tier."""

    tier_rank: TierRank
    game_ids: list[int]


class AppSettingsOut(BaseModel):
    """Public-safe runtime settings exposed to the UI (secrets masked)."""

    games_dirs: list[str]
    downloads_dirs: list[str]
    steamgriddb_api_key_configured: bool
    steam_api_key_configured: bool
    auto_sync_enabled: bool
    install_check_interval_seconds: int


class AppSettingsUpdate(BaseModel):
    """Partial update payload for PATCH /api/settings."""

    games_dirs: list[str] | None = None
    downloads_dirs: list[str] | None = None
    steamgriddb_api_key: str | None = None
    steam_api_key: str | None = None
    auto_sync_enabled: bool | None = None
    install_check_interval_seconds: int | None = None

    @field_validator("games_dirs", "downloads_dirs", mode="before")
    @classmethod
    def _clean_dirs(cls, value: object) -> object:
        if isinstance(value, list):
            return [_clean_path_input(str(v)) or "" for v in value]
        return value


class PickPathRequest(BaseModel):
    """Request payload for opening a native OS file or folder picker."""

    kind: Literal["file", "folder"] = "folder"
    title: str = "Select path"


class PickPathResponse(BaseModel):
    """Selected filesystem path or null if cancelled."""

    path: str | None = None
