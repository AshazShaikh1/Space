"""Automatic library discovery & background watcher for newly added games/ROMs."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass, field
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

import backend.database as db_mod
from backend.config import get_settings
from backend.database import Game, GameAsset, IgnoredPath
from backend.save_detector import _normalize_name, scan_local_directories
from backend.scraper import SteamGridDBScraper
from backend.store_import import (
    _pick_exe_in_dir,
    detect_installed_epic_apps,
    detect_installed_steam_manifests,
    has_epic_manifest_source,
    has_steam_install,
)

logger = logging.getLogger(__name__)

PARTIAL_EXTS = {".part", ".crdownload", ".tmp", ".!qb"}


def _slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug or "game"


def _unique_slug(db: Session, title: str) -> str:
    base = _slugify(title)
    candidate = base
    suffix = 2
    while db.scalar(select(Game.id).where(Game.slug == candidate)) is not None:
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate


def _normalize_title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9]", "", title.lower())


def _normalize_path_key(raw_path: str) -> str:
    try:
        return str(Path(raw_path).resolve()).lower()
    except OSError:
        return raw_path.strip().lower()


def _is_settling(exe_path: Path) -> bool:
    """Skip files/folders still actively downloading or extracting."""
    try:
        if not exe_path.is_file():
            return True
        now = time.time()
        if now - exe_path.stat().st_mtime < 3.0:
            return True
        parent = exe_path.parent
        for item in parent.iterdir():
            if item.is_file() and item.suffix.lower() in PARTIAL_EXTS:
                return True
    except OSError:
        return True
    return False


@dataclass
class AutoSyncState:
    """Tracks background auto-sync status and recent additions/status changes for UI polling."""

    version: int = 0
    recent_added: list[str] = field(default_factory=list)
    recent_status_changes: list[str] = field(default_factory=list)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def record_added(self, titles: list[str]) -> None:
        if not titles:
            return
        self.version += 1
        self.recent_added = (titles + self.recent_added)[:10]

    def record_status_changes(self, changes: list[str]) -> None:
        if not changes:
            return
        self.version += 1
        self.recent_status_changes = (changes + self.recent_status_changes)[:10]


sync_state = AutoSyncState()


def _deduplicate_candidates(items: list[dict[str, str]]) -> list[dict[str, str]]:
    """Keep one candidate per normalized title, preferring entries with a detected save folder."""
    by_title: dict[str, dict[str, str]] = {}
    for item in items:
        exe = (item.get("suggested_exe") or "").strip()
        name = (item.get("name") or "").strip()
        if not exe or not name:
            continue
        key = _normalize_title_key(name)
        if not key:
            continue
        existing = by_title.get(key)
        if existing is None:
            by_title[key] = item
        elif not existing.get("detected_save_path") and item.get("detected_save_path"):
            by_title[key] = item
    return list(by_title.values())


async def sync_library_once(
    db: Session,
    scraper: SteamGridDBScraper,
    *,
    ignore_settling: bool = False,
) -> list[str]:
    """Scan local game directories and automatically add newly discovered playable games."""
    async with sync_state.lock:
        scan = scan_local_directories()
        candidates = _deduplicate_candidates(scan.get("installed_folders", []))
        if not candidates:
            return []

        existing_games = db.scalars(select(Game)).all()
        existing_exes = {_normalize_path_key(g.exe_path) for g in existing_games}
        existing_titles = {_normalize_title_key(g.title) for g in existing_games}
        ignored_exes = set(db.scalars(select(IgnoredPath.exe_path_lower)).all())

        added_titles: list[str] = []

        for item in candidates:
            exe_str = item["suggested_exe"].strip()
            exe_key = _normalize_path_key(exe_str)
            title = item["name"].strip()
            title_key = _normalize_title_key(title)

            if exe_key in existing_exes or exe_key in ignored_exes or title_key in existing_titles:
                continue

            exe_path = Path(exe_str)
            if not ignore_settling and _is_settling(exe_path):
                continue

            slug = _unique_slug(db, title)
            save_path = (item.get("detected_save_path") or "").strip()
            platform = item.get("platform") or ("GBA" if item.get("emulator") == "GBA" else "PC")

            sgdb_id, cover_path, hero_path, logo_path = await scraper.resolve_and_cache_game_assets(
                slug=slug,
                title=title,
                auto_fetch=True,
            )

            game = Game(
                title=title,
                slug=slug,
                exe_path=exe_str,
                launch_args="",
                save_folder_path=save_path,
                install_status="installed",
                completion_status="backlog",
                tier_rank="Unranked",
                platform=platform,
                synopsis="",
                notes="",
            )
            db.add(game)
            db.flush()

            assets = GameAsset(
                game_id=game.id,
                steamgriddb_id=sgdb_id,
                cover_path=cover_path,
                hero_path=hero_path,
                logo_path=logo_path,
            )
            db.add(assets)
            db.commit()

            existing_exes.add(exe_key)
            existing_titles.add(title_key)
            added_titles.append(title)
            logger.info("Auto-added game to Space library: %s (%s)", title, exe_str)

        sync_state.record_added(added_titles)
        return added_titles


def _local_path_exists(raw_path: str) -> bool | None:
    """Check whether a local exe/ROM/folder path still exists.

    Returns None if the path's drive root is unavailable (e.g. unplugged external drive).
    """
    cleaned = raw_path.strip()
    if not cleaned:
        return False
    p = Path(cleaned)
    anchor = p.anchor
    if anchor and not Path(anchor).exists():
        return None
    if p.is_file():
        return True
    if not p.is_dir():
        for ext in (".exe", ".lnk", ".jar", ".gba", ".nds", ".gbc", ".gb", ".zip", ".bat", ".cmd"):
            if Path(f"{p}{ext}").is_file():
                return True
        if p.name.lower() == "sklauncher.jar" and (p.parent / "SKlauncher.lnk").is_file():
            return True
        return False
    for pat in ("*.gba", "*.nds", "*.gbc", "*.gb", "*.lnk", "*.jar", "*.exe", "*.zip"):
        if any(p.glob(pat)):
            return True
    return False


def reconcile_install_status(db: Session) -> dict[str, object]:
    """Zero-network filesystem check updating installed/archived state for local, Steam, and Epic games."""
    games = db.scalars(select(Game)).all()
    if not games:
        return {"reinstalled": [], "uninstalled": [], "updated_count": 0}

    steam_present = has_steam_install()
    steam_manifests = detect_installed_steam_manifests() if steam_present else {}
    epic_source_present = has_epic_manifest_source()
    epic_installed = detect_installed_epic_apps()

    # Lazy scan of C:\Games so renamed/reinstalled FitGirl folders match by normalized title
    scan = scan_local_directories()
    local_by_title: dict[str, dict[str, str]] = {}
    for item in _deduplicate_candidates(scan.get("installed_folders", [])):
        key = _normalize_name(item.get("name") or "")
        if key and item.get("suggested_exe"):
            local_by_title[key] = item

    reinstalled: list[str] = []
    uninstalled: list[str] = []

    for game in games:
        exe_str = (game.exe_path or "").strip()
        exe_low = exe_str.lower()
        notes = game.notes or ""
        old_status = game.install_status
        title_key = _normalize_name(game.title)

        steam_match = re.search(r"steam://(?:rungameid|install)/(\d+)", exe_low) or re.search(
            r"Steam AppID:\s*(\d+)", notes, flags=re.IGNORECASE
        )
        epic_match = re.search(r"com\.epicgames\.launcher://apps/([^?/\s]+)", exe_str, flags=re.IGNORECASE) or re.search(
            r"Epic App:\s*(\S+)", notes, flags=re.IGNORECASE
        )

        new_status: str | None = None
        new_exe: str | None = None

        if steam_match and (exe_low.startswith("steam://") or _local_path_exists(exe_str) is not True):
            appid = steam_match.group(1)
            if steam_present:
                info = steam_manifests.get(appid)
                if info is not None:
                    install_dir = info["install_path"]
                    resolved = _pick_exe_in_dir(install_dir) if isinstance(install_dir, Path) else None
                    new_status = "installed"
                    if exe_low.startswith("steam://") or not _local_path_exists(exe_str):
                        new_exe = resolved or f"steam://rungameid/{appid}"
                else:
                    # Only demote if there's no valid local exe override on disk
                    local_hit = local_by_title.get(title_key)
                    if local_hit:
                        new_status = "installed"
                        new_exe = local_hit["suggested_exe"]
                    else:
                        new_status = "archived"
                        if exe_low.startswith("steam://"):
                            new_exe = f"steam://install/{appid}"
        elif epic_match and (exe_low.startswith("com.epicgames.launcher://") or _local_path_exists(exe_str) is not True):
            app_name = epic_match.group(1)
            info = epic_installed.get(app_name)
            if info is not None:
                new_status = "installed"
                if info.get("launch_exe"):
                    new_exe = info["launch_exe"]
                elif exe_low.startswith("com.epicgames.launcher://"):
                    new_exe = f"com.epicgames.launcher://apps/{app_name}?action=launch&silent=true"
            elif epic_source_present:
                local_hit = local_by_title.get(title_key)
                if local_hit:
                    new_status = "installed"
                    new_exe = local_hit["suggested_exe"]
                else:
                    new_status = "archived"
                    if exe_low.startswith("com.epicgames.launcher://"):
                        new_exe = f"com.epicgames.launcher://apps/{app_name}?action=install&silent=true"
        elif not exe_low.startswith(("steam://", "com.epicgames.launcher://")):
            exists = _local_path_exists(exe_str)
            if exists is True:
                new_status = "installed"
            elif exists is False:
                local_hit = local_by_title.get(title_key)
                if local_hit:
                    new_status = "installed"
                    new_exe = local_hit["suggested_exe"]
                else:
                    new_status = "archived"

        changed = False
        if new_exe and new_exe != game.exe_path:
            game.exe_path = new_exe
            changed = True
        if new_status and new_status != old_status:
            game.install_status = new_status
            changed = True
            if new_status == "installed":
                reinstalled.append(game.title)
            else:
                uninstalled.append(game.title)
        elif changed:
            db.add(game)

    if reinstalled or uninstalled or db.dirty:
        db.commit()

    changes = [f"Reinstalled: {t}" for t in reinstalled] + [f"Uninstalled: {t}" for t in uninstalled]
    sync_state.record_status_changes(changes)
    return {
        "reinstalled": reinstalled,
        "uninstalled": uninstalled,
        "updated_count": len(reinstalled) + len(uninstalled),
    }


async def install_check_loop(stop_event: asyncio.Event) -> None:
    """Periodically verify installed/uninstalled status on startup and every configured interval."""
    try:
        await asyncio.wait_for(stop_event.wait(), timeout=0.5)
        return
    except asyncio.TimeoutError:
        pass

    while not stop_event.is_set():
        cfg = get_settings()
        db = db_mod.SessionLocal()
        try:
            async with sync_state.lock:
                res = reconcile_install_status(db)
            if res["updated_count"]:
                logger.info(
                    "Install-state check updated %d game(s): reinstalled=%s uninstalled=%s",
                    res["updated_count"],
                    res["reinstalled"],
                    res["uninstalled"],
                )
        except Exception:
            db.rollback()
            logger.exception("Periodic install-state check failed")
        finally:
            db.close()

        interval = max(60.0, cfg.install_check_interval_seconds)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except asyncio.TimeoutError:
            continue


async def auto_sync_loop(stop_event: asyncio.Event) -> None:
    """Background loop checking for newly downloaded/installed games at a fixed interval."""
    # Brief initial delay so FastAPI finishes startup cleanly
    try:
        await asyncio.wait_for(stop_event.wait(), timeout=1.5)
        return
    except asyncio.TimeoutError:
        pass

    while not stop_event.is_set():
        cfg = get_settings()
        if cfg.auto_sync_enabled:
            db = db_mod.SessionLocal()
            try:
                scraper = SteamGridDBScraper(media_dir=cfg.media_dir)
                await sync_library_once(db, scraper)
            except Exception:
                db.rollback()
                logger.exception("Background library auto-sync tick failed")
            finally:
                db.close()

        interval = max(3.0, cfg.auto_sync_interval_seconds)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            return
        except asyncio.TimeoutError:
            continue
