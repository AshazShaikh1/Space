"""FastAPI entrypoint for the Space PC game library backend."""

from __future__ import annotations

import asyncio
import json
import re
import shutil
from contextlib import asynccontextmanager

from fastapi import Body, Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from backend.auto_sync import (
    _normalize_path_key,
    auto_sync_loop,
    install_check_loop,
    reconcile_install_status,
    sync_library_once,
    sync_state,
)
from backend.config import ensure_data_dirs, get_downloads_dirs, get_games_dirs, get_settings, save_user_settings
from backend.database import Category, Game, GameAsset, IgnoredPath, SaveBackup, get_db, init_db
from backend.launcher import (
    BackupError,
    GameAlreadyRunningError,
    LauncherError,
    create_save_backup,
    launch_game,
    restore_save_backup,
    stop_game,
    tracker,
)
from backend.save_detector import detect_save_folder, scan_local_directories
from backend.schemas import (
    AppSettingsOut,
    AppSettingsUpdate,
    CategoryCreate,
    CategoryOut,
    CompletedSessionEventOut,
    EpicImportRequest,
    GameAssetsOut,
    GameCreate,
    GameDetailOut,
    GameOut,
    GameStatusOut,
    GameUpdate,
    LaunchGameRequest,
    LaunchGameResponse,
    PickPathRequest,
    PickPathResponse,
    RestoreBackupResponse,
    SaveBackupOut,
    SaveDetectionResponse,
    ScraperSearchResponse,
    SteamImportRequest,
    StoreImportResponse,
    StoreStatusResponse,
    TierReorderRequest,
)
from backend.scraper import MissingApiKeyError, ScraperError, SteamGridDBScraper
from backend.store_import import (
    StoreImportError,
    get_store_status,
    import_epic_library,
    import_steam_library,
)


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


def _serialize_assets(assets: GameAsset | None) -> GameAssetsOut | None:
    if assets is None:
        return None
    return GameAssetsOut(
        steamgriddb_id=assets.steamgriddb_id,
        cover_path=assets.cover_path,
        hero_path=assets.hero_path,
        logo_path=assets.logo_path,
        cover_url=f"/media/{assets.cover_path}" if assets.cover_path else None,
        hero_url=f"/media/{assets.hero_path}" if assets.hero_path else None,
        logo_url=f"/media/{assets.logo_path}" if assets.logo_path else None,
    )


def _serialize_game(game: Game) -> GameOut:
    return GameOut(
        id=game.id,
        title=game.title,
        slug=game.slug,
        exe_path=game.exe_path,
        launch_args=game.launch_args,
        save_folder_path=game.save_folder_path,
        install_status=game.install_status,
        completion_status=game.completion_status,
        tier_rank=game.tier_rank,
        tier_order=game.tier_order,
        platform=game.platform,
        launch_mode=game.launch_mode,
        is_favorite=game.is_favorite,
        categories=[CategoryOut.model_validate(c) for c in game.categories],
        synopsis=game.synopsis,
        release_year=game.release_year,
        notes=game.notes,
        total_playtime_seconds=game.total_playtime_seconds,
        last_played_at=game.last_played_at,
        created_at=game.created_at,
        assets=_serialize_assets(game.assets),
    )


def _serialize_game_detail(game: Game) -> GameDetailOut:
    base = _serialize_game(game)
    return GameDetailOut(
        **base.model_dump(),
        play_sessions=game.play_sessions,
        save_backups=game.save_backups,
    )


def create_app() -> FastAPI:
    """Create and configure the Space FastAPI application."""
    settings = ensure_data_dirs(get_settings())

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        ensure_data_dirs(get_settings())
        init_db()
        stop_event = asyncio.Event()
        watcher_task: asyncio.Task[None] | None = None
        install_task: asyncio.Task[None] | None = None
        if get_settings().auto_sync_enabled:
            watcher_task = asyncio.create_task(auto_sync_loop(stop_event))
            install_task = asyncio.create_task(install_check_loop(stop_event))
        try:
            yield
        finally:
            stop_event.set()
            for task in (watcher_task, install_task):
                if task is not None:
                    task.cancel()
                    try:
                        await task
                    except asyncio.CancelledError:
                        pass

    app = FastAPI(
        title="Space API",
        description="Local backend for Space — offline-first console-grade PC game library.",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:1420",
            "tauri://localhost",
            "http://tauri.localhost",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.mount("/media", StaticFiles(directory=str(settings.media_dir)), name="media")

    def get_scraper() -> SteamGridDBScraper:
        return SteamGridDBScraper(media_dir=get_settings().media_dir)

    @app.get("/api/health", tags=["system"])
    def health_check() -> dict[str, object]:
        cfg = get_settings()
        return {
            "status": "ok",
            "app": cfg.app_name,
            "api_key_configured": bool(cfg.steamgriddb_api_key),
            "games_dir": str(cfg.games_dir),
            "games_dirs": [str(p) for p in get_games_dirs(cfg)],
            "downloads_dir": str(cfg.downloads_dir),
        }

    def _serialize_settings(cfg) -> AppSettingsOut:
        return AppSettingsOut(
            games_dirs=[str(p) for p in get_games_dirs(cfg)],
            downloads_dirs=[str(p) for p in get_downloads_dirs(cfg)],
            steamgriddb_api_key_configured=bool(cfg.steamgriddb_api_key),
            steam_api_key_configured=bool(cfg.steam_api_key),
            auto_sync_enabled=bool(cfg.auto_sync_enabled),
            install_check_interval_seconds=int(cfg.install_check_interval_seconds),
        )

    @app.get("/api/settings", response_model=AppSettingsOut, tags=["system"])
    def get_settings_endpoint() -> AppSettingsOut:
        """Return persisted Space settings with secrets masked."""
        return _serialize_settings(get_settings())

    @app.patch("/api/settings", response_model=AppSettingsOut, tags=["system"])
    def update_settings_endpoint(payload: AppSettingsUpdate) -> AppSettingsOut:
        """Save user settings to data/settings.json and apply them immediately."""
        updates = payload.model_dump(exclude_unset=True)
        cfg = save_user_settings(updates)
        return _serialize_settings(cfg)

    @app.post("/api/system/pick-path", response_model=PickPathResponse, tags=["system"])
    def pick_path_endpoint(payload: PickPathRequest) -> PickPathResponse:
        """Open a native OS file or folder chooser dialog and return the chosen path."""
        try:
            import tkinter as tk
            from tkinter import filedialog
        except ImportError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Native file picker unavailable on this Python build. Paste the path manually.",
            ) from exc

        try:
            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            if payload.kind == "file":
                selected = filedialog.askopenfilename(
                    title=payload.title or "Select executable or ROM",
                    filetypes=[
                        ("Games & ROMs", "*.exe *.lnk *.jar *.bat *.cmd *.gba *.gb *.gbc *.nds *.iso *.gcz *.rvz *.zip"),
                        ("All files", "*.*"),
                    ],
                )
            else:
                selected = filedialog.askdirectory(title=payload.title or "Select folder")
            root.destroy()
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Could not open file picker: {exc}",
            ) from exc

        return PickPathResponse(path=selected or None)

    @app.get("/api/system/detect-save", response_model=SaveDetectionResponse, tags=["system"])
    def detect_save_endpoint(
        exe_path: str | None = Query(default=None),
        title: str | None = Query(default=None),
    ) -> SaveDetectionResponse:
        """Auto-detect FitGirl / emulator / Windows save folder from an .exe path or game title."""
        result = detect_save_folder(exe_path=exe_path, title=title)
        return SaveDetectionResponse(
            app_id=result.app_id,
            emulator=result.emulator,
            detected_save_path=result.detected_save_path,
            candidates=result.candidates,
        )

    @app.get("/api/system/scan", tags=["system"])
    def scan_directories_endpoint() -> dict[str, list[dict[str, str]]]:
        """List discovered folders in C:\\Games and torrents/setups in C:\\GameDownload."""
        return scan_local_directories()

    @app.post("/api/system/sync", tags=["system"])
    async def sync_library_endpoint(
        db: Session = Depends(get_db),
        scraper: SteamGridDBScraper = Depends(get_scraper),
    ) -> dict[str, object]:
        """Scan C:\\Games immediately, add newly discovered games/ROMs, and recheck install state."""
        added = await sync_library_once(db, scraper, ignore_settling=True)
        reconciled = reconcile_install_status(db)
        return {"added": added, "reconciled": reconciled, "version": sync_state.version}

    @app.post("/api/system/recheck-installed", tags=["system"])
    def recheck_installed_endpoint(db: Session = Depends(get_db)) -> dict[str, object]:
        """Re-check installed/uninstalled status across C:\\Games, Steam manifests, and Epic manifests."""
        result = reconcile_install_status(db)
        return {**result, "version": sync_state.version}

    @app.get("/api/system/sync-status", tags=["system"])
    def sync_status_endpoint() -> dict[str, object]:
        """Return auto-sync version counter, recently added titles, and install-state changes."""
        return {
            "version": sync_state.version,
            "recent_added": sync_state.recent_added,
            "recent_status_changes": sync_state.recent_status_changes,
            "auto_sync_enabled": get_settings().auto_sync_enabled,
        }

    @app.get("/api/system/pending-session", tags=["system"])
    def pending_session_endpoint() -> dict[str, object]:
        """Return and clear the most recent Eco Zero-VRAM session summary if present."""
        pending_file = get_settings().data_dir / "last_eco_session.json"
        if not pending_file.is_file():
            return {"session": None}
        try:
            data = json.loads(pending_file.read_text(encoding="utf-8"))
        except Exception:
            data = None
        pending_file.unlink(missing_ok=True)
        return {"session": data}

    @app.get("/api/categories", response_model=list[CategoryOut], tags=["categories"])
    def list_categories(db: Session = Depends(get_db)) -> list[CategoryOut]:
        """List all custom library categories."""
        cats = db.scalars(select(Category).order_by(Category.name.asc())).all()
        return [CategoryOut.model_validate(c) for c in cats]

    @app.post("/api/categories", response_model=CategoryOut, status_code=status.HTTP_201_CREATED, tags=["categories"])
    def create_category(payload: CategoryCreate, db: Session = Depends(get_db)) -> CategoryOut:
        """Create a new custom library category."""
        name = payload.name.strip()
        if not name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Category name is required.")
        slug = _slugify(name)
        existing = db.scalar(select(Category).where((Category.name.ilike(name)) | (Category.slug == slug)))
        if existing is not None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Category '{existing.name}' already exists.")
        cat = Category(name=name, slug=slug)
        db.add(cat)
        db.commit()
        db.refresh(cat)
        return CategoryOut.model_validate(cat)

    @app.delete("/api/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["categories"])
    def delete_category(category_id: int, db: Session = Depends(get_db)) -> Response:
        """Delete a custom library category."""
        cat = db.scalar(select(Category).where(Category.id == category_id))
        if cat is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")
        db.delete(cat)
        db.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/api/games", response_model=list[GameOut], tags=["games"])
    def list_games(
        install_status: str | None = Query(default=None),
        completion_status: str | None = Query(default=None),
        tier_rank: str | None = Query(default=None),
        platform: str | None = Query(default=None),
        q: str | None = Query(default=None),
        db: Session = Depends(get_db),
    ) -> list[GameOut]:
        """List all games in the library with optional status, tier, platform, and search filters."""
        stmt = (
            select(Game)
            .options(selectinload(Game.assets), selectinload(Game.categories))
            .order_by(
                Game.last_played_at.desc().nullslast(),
                Game.created_at.desc(),
            )
        )
        if install_status:
            stmt = stmt.where(Game.install_status == install_status)
        if completion_status:
            stmt = stmt.where(Game.completion_status == completion_status)
        if tier_rank:
            stmt = stmt.where(Game.tier_rank == tier_rank)
        if platform:
            stmt = stmt.where(Game.platform == platform)
        if q:
            stmt = stmt.where(Game.title.ilike(f"%{q.strip()}%"))

        games = db.scalars(stmt).all()
        return [_serialize_game(g) for g in games]

    @app.post("/api/games/reorder-tier", tags=["games"])
    def reorder_tier_endpoint(payload: TierReorderRequest, db: Session = Depends(get_db)) -> dict[str, object]:
        """Persist exact intra-tier game ordering (and move games into tier_rank if changed)."""
        unique_ids = list(dict.fromkeys(payload.game_ids))
        if not unique_ids:
            return {"status": "ok", "updated_count": 0, "skipped_ids": []}
        games_map = {
            g.id: g
            for g in db.scalars(select(Game).where(Game.id.in_(unique_ids))).all()
        }
        updated = 0
        skipped_ids: list[int] = []
        pos = 0
        for gid in unique_ids:
            game = games_map.get(gid)
            if game is None:
                skipped_ids.append(gid)
                continue
            game.tier_rank = payload.tier_rank
            game.tier_order = pos
            pos += 1
            updated += 1
        db.commit()
        return {"status": "ok", "updated_count": updated, "skipped_ids": skipped_ids}

    @app.get("/api/games/{game_id}", response_model=GameDetailOut, tags=["games"])
    def get_game(game_id: int, db: Session = Depends(get_db)) -> GameDetailOut:
        """Return full game details, cached assets, play sessions, and save backups."""
        stmt = (
            select(Game)
            .where(Game.id == game_id)
            .options(
                selectinload(Game.assets),
                selectinload(Game.categories),
                selectinload(Game.play_sessions),
                selectinload(Game.save_backups),
            )
        )
        game = db.scalar(stmt)
        if game is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")
        return _serialize_game_detail(game)

    @app.post("/api/games", response_model=GameOut, status_code=status.HTTP_201_CREATED, tags=["games"])
    async def create_game(
        payload: GameCreate,
        db: Session = Depends(get_db),
        scraper: SteamGridDBScraper = Depends(get_scraper),
    ) -> GameOut:
        """Add a game to Space, auto-detect FitGirl save path if omitted, and cache artwork locally."""
        slug = _unique_slug(db, payload.title)

        save_folder_path = (payload.save_folder_path or "").strip()
        if not save_folder_path:
            detected = detect_save_folder(exe_path=payload.exe_path, title=payload.title)
            save_folder_path = detected.detected_save_path or ""

        sgdb_id, cover_path, hero_path, logo_path = await scraper.resolve_and_cache_game_assets(
            slug=slug,
            title=payload.title,
            steamgriddb_id=payload.steamgriddb_id,
            cover_url=payload.cover_url,
            hero_url=payload.hero_url,
            logo_url=payload.logo_url,
            auto_fetch=payload.auto_fetch_art,
        )

        game = Game(
            title=payload.title.strip(),
            slug=slug,
            exe_path=payload.exe_path.strip(),
            launch_args=payload.launch_args,
            save_folder_path=save_folder_path,
            install_status=payload.install_status,
            completion_status=payload.completion_status,
            tier_rank=payload.tier_rank,
            tier_order=payload.tier_order,
            platform=payload.platform,
            launch_mode=payload.launch_mode,
            is_favorite=payload.is_favorite,
            synopsis=payload.synopsis,
            release_year=payload.release_year,
            notes=payload.notes,
        )
        if payload.category_ids:
            game.categories = list(db.scalars(select(Category).where(Category.id.in_(payload.category_ids))).all())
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
        # Clear from ignored paths if user re-adds a previously removed game
        exe_key = _normalize_path_key(payload.exe_path)
        db.execute(delete(IgnoredPath).where(IgnoredPath.exe_path_lower == exe_key))
        db.commit()
        db.refresh(game)
        game.assets = assets
        return _serialize_game(game)

    @app.patch("/api/games/{game_id}", response_model=GameOut, tags=["games"])
    async def update_game(
        game_id: int,
        payload: GameUpdate,
        db: Session = Depends(get_db),
        scraper: SteamGridDBScraper = Depends(get_scraper),
    ) -> GameOut:
        """Update game metadata, tier/status curation, paths, or override cached artwork."""
        stmt = select(Game).where(Game.id == game_id).options(selectinload(Game.assets), selectinload(Game.categories))
        game = db.scalar(stmt)
        if game is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")

        updates = payload.model_dump(exclude_unset=True)
        asset_fields = {"steamgriddb_id", "cover_url", "hero_url", "logo_url"}

        for field, value in updates.items():
            if field in asset_fields or field == "category_ids":
                continue
            setattr(game, field, value)

        if "category_ids" in updates and updates["category_ids"] is not None:
            ids = updates["category_ids"]
            game.categories = list(db.scalars(select(Category).where(Category.id.in_(ids))).all()) if ids else []

        if any(f in updates for f in asset_fields):
            assets = game.assets or GameAsset(game_id=game.id)
            if "steamgriddb_id" in updates:
                assets.steamgriddb_id = updates["steamgriddb_id"]
            if updates.get("cover_url"):
                assets.cover_path = await scraper.cache_image(updates["cover_url"], game.slug, "cover")
            if updates.get("hero_url"):
                assets.hero_path = await scraper.cache_image(updates["hero_url"], game.slug, "hero")
            if updates.get("logo_url"):
                assets.logo_path = await scraper.cache_image(updates["logo_url"], game.slug, "logo")
            db.add(assets)
            game.assets = assets

        db.commit()
        db.refresh(game)
        return _serialize_game(game)

    @app.delete("/api/games/{game_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["games"])
    def delete_game(game_id: int, db: Session = Depends(get_db)) -> Response:
        """Remove a game from Space and clean up its locally cached media folder."""
        game = db.scalar(select(Game).where(Game.id == game_id))
        if game is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")

        slug = game.slug
        exe_key = _normalize_path_key(game.exe_path)
        db.delete(game)
        if db.scalar(select(IgnoredPath.id).where(IgnoredPath.exe_path_lower == exe_key)) is None:
            db.add(IgnoredPath(exe_path_lower=exe_key))
        db.commit()

        media_folder = get_settings().media_dir / slug
        if media_folder.exists():
            shutil.rmtree(media_folder, ignore_errors=True)

        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/games/{game_id}/refresh-art", response_model=GameOut, tags=["games"])
    async def refresh_game_art(
        game_id: int,
        db: Session = Depends(get_db),
        scraper: SteamGridDBScraper = Depends(get_scraper),
    ) -> GameOut:
        """Fetch missing SteamGridDB artwork (cover, hero, logo) for an existing game."""
        stmt = select(Game).where(Game.id == game_id).options(selectinload(Game.assets))
        game = db.scalar(stmt)
        if game is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")
        if not scraper.has_api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="STEAMGRIDDB_API_KEY is not configured.",
            )

        existing_assets = game.assets or GameAsset(game_id=game.id)
        sgdb_id, cover_path, hero_path, logo_path = await scraper.resolve_and_cache_game_assets(
            slug=game.slug,
            title=game.title,
            steamgriddb_id=existing_assets.steamgriddb_id,
            auto_fetch=True,
        )

        existing_assets.steamgriddb_id = sgdb_id or existing_assets.steamgriddb_id
        if cover_path:
            existing_assets.cover_path = cover_path
        if hero_path:
            existing_assets.hero_path = hero_path
        if logo_path:
            existing_assets.logo_path = logo_path

        db.add(existing_assets)
        game.assets = existing_assets
        db.commit()
        db.refresh(game)
        return _serialize_game(game)

    @app.get("/api/scraper/search", response_model=ScraperSearchResponse, tags=["scraper"])
    async def search_scraper(
        query: str = Query(..., min_length=1),
        scraper: SteamGridDBScraper = Depends(get_scraper),
    ) -> ScraperSearchResponse:
        """Search SteamGridDB v2 for matching games and return candidate covers, heroes, and logos."""
        try:
            return await scraper.search(query=query)
        except MissingApiKeyError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
        except ScraperError as exc:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc

    @app.post("/api/games/{game_id}/launch", response_model=LaunchGameResponse, tags=["launcher"])
    def launch_game_endpoint(
        game_id: int,
        payload: LaunchGameRequest | None = Body(default=None),
        db: Session = Depends(get_db),
    ) -> LaunchGameResponse:
        """Launch a game's .exe/.lnk/.jar/ROM, using Eco teardown or lightweight tracking."""
        try:
            if payload and payload.eco_teardown:
                active = launch_game(
                    db,
                    game_id,
                    eco_teardown=True,
                    relaunch_exe=payload.relaunch_exe,
                    relaunch_cwd=payload.relaunch_cwd,
                )
            else:
                active = launch_game(db, game_id)
        except GameAlreadyRunningError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        except LauncherError as exc:
            code = status.HTTP_404_NOT_FOUND if "not found" in str(exc).lower() else status.HTTP_400_BAD_REQUEST
            raise HTTPException(status_code=code, detail=str(exc)) from exc

        return LaunchGameResponse(
            status="launched",
            game_id=active.game_id,
            title=active.title,
            pid=active.pid,
            started_at=active.started_at,
            launch_mode=active.launch_mode,
            teardown=active.teardown,
        )

    @app.post("/api/games/{game_id}/stop", tags=["launcher"])
    def stop_game_endpoint(game_id: int, db: Session = Depends(get_db)) -> dict[str, object]:
        """Stop a currently running game's tracked process tree."""
        try:
            stopped_pids = stop_game(db, game_id)
        except LauncherError as exc:
            code = status.HTTP_404_NOT_FOUND if "not found" in str(exc).lower() else status.HTTP_409_CONFLICT
            raise HTTPException(status_code=code, detail=str(exc)) from exc
        return {"status": "stopped", "game_id": game_id, "stopped_pids": stopped_pids}

    @app.get("/api/games/{game_id}/status", response_model=GameStatusOut, tags=["launcher"])
    def game_status_endpoint(game_id: int, db: Session = Depends(get_db)) -> GameStatusOut:
        """Return whether a game is currently running and its latest completed session event."""
        if db.scalar(select(Game.id).where(Game.id == game_id)) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")
        active = tracker.get_active(game_id)
        recent = tracker.get_recent(game_id)
        return GameStatusOut(
            game_id=game_id,
            running=active is not None,
            pid=active.pid if active else None,
            started_at=active.started_at if active else None,
            last_completed_session=(
                CompletedSessionEventOut(
                    game_id=recent.game_id,
                    title=recent.title,
                    started_at=recent.started_at,
                    ended_at=recent.ended_at,
                    duration_seconds=recent.duration_seconds,
                    backup_id=recent.backup_id,
                    backup_error=recent.backup_error,
                )
                if recent
                else None
            ),
        )

    @app.get("/api/system/running", tags=["system"])
    def running_games_endpoint() -> dict[str, list[dict[str, object]]]:
        """Return all currently tracked running games."""
        return {
            "running": [
                {
                    "game_id": item.game_id,
                    "title": item.title,
                    "pid": item.pid,
                    "started_at": item.started_at,
                }
                for item in tracker.list_active()
            ]
        }

    @app.get("/api/games/{game_id}/backups", response_model=list[SaveBackupOut], tags=["backups"])
    def list_game_backups(game_id: int, db: Session = Depends(get_db)) -> list[SaveBackupOut]:
        """List saved .zip snapshots for a game, newest first."""
        if db.scalar(select(Game.id).where(Game.id == game_id)) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")
        backups = db.scalars(
            select(SaveBackup)
            .where(SaveBackup.game_id == game_id)
            .order_by(SaveBackup.created_at.desc(), SaveBackup.id.desc())
        ).all()
        return backups

    @app.post(
        "/api/games/{game_id}/backups",
        response_model=SaveBackupOut,
        status_code=status.HTTP_201_CREATED,
        tags=["backups"],
    )
    def create_backup_endpoint(game_id: int, db: Session = Depends(get_db)) -> SaveBackupOut:
        """Manually create a .zip backup of the game's save folder (retaining latest 10)."""
        game = db.scalar(select(Game).where(Game.id == game_id))
        if game is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Game not found")
        try:
            return create_save_backup(db, game, prefix="manual")
        except BackupError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    @app.post("/api/backups/{backup_id}/restore", response_model=RestoreBackupResponse, tags=["backups"])
    def restore_backup_endpoint(backup_id: int, db: Session = Depends(get_db)) -> RestoreBackupResponse:
        """Restore a .zip save snapshot into save_folder_path after taking a safety backup."""
        try:
            restored, safety, restored_to = restore_save_backup(db, backup_id)
        except BackupError as exc:
            code = status.HTTP_404_NOT_FOUND if "not found" in str(exc).lower() else status.HTTP_400_BAD_REQUEST
            raise HTTPException(status_code=code, detail=str(exc)) from exc
        return RestoreBackupResponse(
            restored_backup_id=restored.id,
            restored_to=restored_to,
            safety_backup=safety,
        )

    @app.get("/api/stores/status", response_model=StoreStatusResponse, tags=["stores"])
    def stores_status_endpoint() -> StoreStatusResponse:
        """Return detected Steam accounts, API key status, and Epic OAuth connection status."""
        return StoreStatusResponse(**get_store_status())

    @app.post("/api/stores/steam/import", response_model=StoreImportResponse, tags=["stores"])
    async def import_steam_endpoint(
        payload: SteamImportRequest = Body(default=SteamImportRequest()),
        db: Session = Depends(get_db),
    ) -> StoreImportResponse:
        """Import owned/claimed Steam library games into Space."""
        try:
            result = await import_steam_library(
                db,
                get_scraper(),
                steam_id=payload.steam_id,
                api_key=payload.api_key,
                save_api_key=payload.save_api_key,
                tag_category=payload.tag_category,
                mode=payload.mode,
            )
        except StoreImportError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return StoreImportResponse(**result)

    @app.post("/api/stores/epic/import", response_model=StoreImportResponse, tags=["stores"])
    async def import_epic_endpoint(
        payload: EpicImportRequest = Body(default=EpicImportRequest()),
        db: Session = Depends(get_db),
    ) -> StoreImportResponse:
        """Authenticate with Epic one-time code (or saved session) and import claimed Epic games."""
        try:
            result = await import_epic_library(
                db,
                get_scraper(),
                auth_code=payload.auth_code,
                tag_category=payload.tag_category,
            )
        except StoreImportError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        return StoreImportResponse(**result)

    @app.post("/api/system/open-url", tags=["system"])
    def open_external_url_endpoint(url: str = Body(..., embed=True)) -> dict[str, str]:
        """Open an authorized store or browser URL via Windows shell."""
        import os
        import webbrowser

        allowed_prefixes = (
            "https://",
            "http://",
            "steam://",
            "com.epicgames.launcher://",
        )
        cleaned = url.strip()
        if not cleaned.startswith(allowed_prefixes):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported URL scheme.")
        if cleaned.startswith(("steam://", "com.epicgames.launcher://")) and os.name == "nt":
            os.startfile(cleaned)  # noqa: S606
        else:
            webbrowser.open(cleaned)
        return {"status": "opened"}

    return app


app = create_app()

if __name__ == "__main__":
    import uvicorn

    cfg = get_settings()
    uvicorn.run("backend.main:app", host=cfg.host, port=cfg.port, reload=True)
