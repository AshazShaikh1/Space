"""Tests for Space Phase 1 backend API, SQLite models, FitGirl save detector, and scraper."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import backend.config as config_mod
import backend.database as db_mod
from backend.main import create_app
from backend.save_detector import detect_save_folder
from backend.scraper import SteamGridDBScraper


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Point Space data, DB, media, and backups into a temporary directory per test."""
    data_dir = tmp_path / "data"
    media_dir = data_dir / "media"
    backups_dir = data_dir / "backups"
    db_path = data_dir / "library.db"

    monkeypatch.setenv("SPACE_DATA_DIR", str(data_dir))
    monkeypatch.setenv("SPACE_MEDIA_DIR", str(media_dir))
    monkeypatch.setenv("SPACE_BACKUPS_DIR", str(backups_dir))
    monkeypatch.setenv("SPACE_DB_PATH", str(db_path))
    monkeypatch.setenv("STEAMGRIDDB_API_KEY", "")
    monkeypatch.setenv("SPACE_AUTO_SYNC", "0")

    config_mod.get_settings.cache_clear()
    monkeypatch.setattr(config_mod, "Settings", config_mod.Settings)

    # Re-create settings class attributes dynamically for isolated test paths
    cfg = config_mod.get_settings()
    cfg.data_dir = data_dir
    cfg.media_dir = media_dir
    cfg.backups_dir = backups_dir
    cfg.db_path = db_path
    cfg.steamgriddb_api_key = ""
    cfg.auto_sync_enabled = False

    test_engine = db_mod.create_sqlite_engine(f"sqlite:///{db_path.as_posix()}")
    test_session = db_mod.sessionmaker(bind=test_engine, autoflush=False, autocommit=False, expire_on_commit=False)
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", test_session)

    db_mod.init_db(test_engine)
    app = create_app()
    with TestClient(app) as client:
        yield client, cfg

    test_engine.dispose()
    config_mod.get_settings.cache_clear()


def test_health_and_swagger_docs(isolated_env) -> None:
    client, _cfg = isolated_env
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["app"] == "Space"

    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    assert "Swagger UI" in docs_res.text

    openapi_res = client.get("/openapi.json")
    assert openapi_res.status_code == 200
    paths = openapi_res.json()["paths"]
    assert "/api/games" in paths
    assert "/api/scraper/search" in paths


def test_crud_and_static_media_serving(isolated_env, tmp_path: Path) -> None:
    client, _cfg = isolated_env

    # Create dummy local cover image to test local caching + /media static serving
    local_cover = tmp_path / "sample_cover.png"
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
    local_cover.write_bytes(png_bytes)

    create_payload = {
        "title": "CONTROL - Ultimate Edition",
        "exe_path": r"C:\Games\CONTROL - Ultimate Edition\Control_DX12.exe",
        "launch_args": "-dx12",
        "install_status": "installed",
        "completion_status": "playing",
        "tier_rank": "S",
        "platform": "PC",
        "cover_url": str(local_cover),
        "auto_fetch_art": False,
    }
    create_res = client.post("/api/games", json=create_payload)
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["slug"] == "control-ultimate-edition"
    assert created["tier_rank"] == "S"
    assert created["assets"]["cover_url"] == "/media/control-ultimate-edition/cover.png"

    # Verify static /media serving returns the cached cover
    media_res = client.get(created["assets"]["cover_url"])
    assert media_res.status_code == 200
    assert media_res.content == png_bytes

    # List & filter
    list_res = client.get("/api/games", params={"tier_rank": "S", "q": "control"})
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1

    # Detail
    detail_res = client.get(f"/api/games/{created['id']}")
    assert detail_res.status_code == 200
    assert detail_res.json()["play_sessions"] == []

    # Patch
    patch_res = client.patch(
        f"/api/games/{created['id']}",
        json={"completion_status": "completed", "notes": "Ashtray Maze was peak."},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["completion_status"] == "completed"
    assert patch_res.json()["notes"] == "Ashtray Maze was peak."

    # Delete + media cleanup
    del_res = client.delete(f"/api/games/{created['id']}")
    assert del_res.status_code == 204
    assert client.get(f"/api/games/{created['id']}").status_code == 404


def test_scraper_missing_key_returns_503(isolated_env) -> None:
    client, _cfg = isolated_env
    res = client.get("/api/scraper/search", params={"query": "Hades II"})
    assert res.status_code == 503
    assert "STEAMGRIDDB_API_KEY" in res.json()["detail"]


@pytest.mark.anyio
async def test_scraper_with_mocked_steamgriddb(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if "/search/autocomplete/" in path:
            return httpx.Response(
                200,
                json={"success": True, "data": [{"id": 5277899, "name": "Control", "release_date": 1566864000}]},
            )
        if "/grids/game/" in path:
            return httpx.Response(
                200,
                json={"success": True, "data": [{"id": 101, "url": "https://cdn.example/cover.png", "width": 600, "height": 900}]},
            )
        if "/heroes/game/" in path:
            return httpx.Response(
                200,
                json={"success": True, "data": [{"id": 202, "url": "https://cdn.example/hero.jpg", "width": 1920, "height": 620}]},
            )
        if "/logos/game/" in path:
            return httpx.Response(
                200,
                json={"success": True, "data": [{"id": 303, "url": "https://cdn.example/logo.png", "width": 800, "height": 300}]},
            )
        if request.url.host == "cdn.example":
            return httpx.Response(200, content=b"fake-image-bytes", headers={"content-type": "image/png"})
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    real_async_client = httpx.AsyncClient

    def patched_async_client(*args, **kwargs):
        kwargs["transport"] = transport
        return real_async_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", patched_async_client)

    scraper = SteamGridDBScraper(api_key="test-key", media_dir=tmp_path / "media")
    search_result = await scraper.search("Control")
    assert len(search_result.results) == 1
    assert search_result.results[0].steamgriddb_id == 5277899
    assert search_result.results[0].covers[0].url == "https://cdn.example/cover.png"

    sgdb_id, cover, hero, logo = await scraper.resolve_and_cache_game_assets(
        slug="control",
        title="Control",
    )
    assert sgdb_id == 5277899
    assert cover == "control/cover.png"
    assert hero == "control/hero.png"
    assert logo == "control/logo.png"
    assert (tmp_path / "media" / "control" / "cover.png").read_bytes() == b"fake-image-bytes"


def test_fitgirl_save_detector_from_steam_emu(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    game_dir = tmp_path / "Games" / "MockGame"
    game_dir.mkdir(parents=True)
    exe_file = game_dir / "Game.exe"
    exe_file.write_bytes(b"MZ")

    public_dir = tmp_path / "Public"
    codex_save = public_dir / "Documents" / "Steam" / "CODEX" / "999999"
    codex_save.mkdir(parents=True)

    (game_dir / "steam_emu.ini").write_text("AppId=999999\n", encoding="utf-8")
    (game_dir / "steam_api64.cdx").write_bytes(b"cdx")

    monkeypatch.setenv("PUBLIC", str(public_dir))
    result = detect_save_folder(exe_path=str(exe_file), title="MockGame")
    assert result.app_id == "999999"
    assert result.emulator == "CODEX"
    assert result.detected_save_path == str(codex_save)


def test_backup_retention_and_restore_with_safety_backup(isolated_env, tmp_path: Path) -> None:
    client, cfg = isolated_env
    save_dir = tmp_path / "saves" / "control"
    save_dir.mkdir(parents=True)
    save_file = save_dir / "slot0.sav"
    save_file.write_text("state-v1", encoding="utf-8")

    fake_exe = tmp_path / "Control.exe"
    fake_exe.write_bytes(b"MZ")

    create_res = client.post(
        "/api/games",
        json={
            "title": "Control Backup Test",
            "exe_path": str(fake_exe),
            "save_folder_path": str(save_dir),
            "auto_fetch_art": False,
        },
    )
    assert create_res.status_code == 201
    game_id = create_res.json()["id"]
    slug = create_res.json()["slug"]

    # Create 12 manual backups and verify retention caps at 10 (both DB and disk)
    created_ids = []
    for i in range(12):
        save_file.write_text(f"state-v{i + 1}", encoding="utf-8")
        res = client.post(f"/api/games/{game_id}/backups")
        assert res.status_code == 201
        created_ids.append(res.json()["id"])

    list_res = client.get(f"/api/games/{game_id}/backups")
    assert list_res.status_code == 200
    backups = list_res.json()
    assert len(backups) == 10
    zips_on_disk = list((cfg.backups_dir / slug).glob("*.zip"))
    assert len(zips_on_disk) == 10

    # Pick an older retained backup (e.g., the oldest of the 10) and mutate live saves
    target_backup_id = backups[-1]["id"]
    save_file.write_text("state-live-corrupted", encoding="utf-8")
    extra_file = save_dir / "extra.tmp"
    extra_file.write_text("temp", encoding="utf-8")

    restore_res = client.post(f"/api/backups/{target_backup_id}/restore")
    assert restore_res.status_code == 200
    restore_body = restore_res.json()
    assert restore_body["restored_backup_id"] == target_backup_id
    assert restore_body["safety_backup"] is not None
    assert "pre_restore_" in restore_body["safety_backup"]["zip_path"]

    # Verify save directory matches the restored snapshot and removed extra.tmp
    assert save_file.read_text(encoding="utf-8") == "state-v3"
    assert not extra_file.exists()


def test_launch_process_tree_and_auto_backup(isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import sys
    import time
    import backend.launcher as launcher_mod

    client, _cfg = isolated_env
    launcher_mod.tracker.reset()

    # Fast poll interval for crisp test execution
    orig_launch = launcher_mod.launch_game
    monkeypatch.setattr(
        "backend.main.launch_game",
        lambda db, game_id: orig_launch(db, game_id, poll_interval=0.1),
    )

    save_dir = tmp_path / "saves" / "tree_game"
    save_dir.mkdir(parents=True)
    (save_dir / "progress.dat").write_text("chapter-2", encoding="utf-8")

    # Parent script spawns a child python process that lives ~0.8s, while parent exits immediately
    child_code = "import time; time.sleep(0.8)"
    parent_code = f"import subprocess, sys; subprocess.Popen([sys.executable, '-c', {child_code!r}])"

    # Archived game cannot be launched
    archived_res = client.post(
        "/api/games",
        json={
            "title": "Archived Title",
            "exe_path": sys.executable,
            "install_status": "archived",
            "auto_fetch_art": False,
        },
    )
    assert archived_res.status_code == 201
    assert client.post(f"/api/games/{archived_res.json()['id']}/launch").status_code == 400

    create_res = client.post(
        "/api/games",
        json={
            "title": "Splash Launcher Game",
            "exe_path": sys.executable,
            "launch_args": f'-c "{parent_code}"',
            "save_folder_path": str(save_dir),
            "auto_fetch_art": False,
        },
    )
    assert create_res.status_code == 201
    game_id = create_res.json()["id"]

    launch_res = client.post(f"/api/games/{game_id}/launch")
    assert launch_res.status_code == 200
    assert launch_res.json()["status"] == "launched"

    # Wait for child process to exit and watcher thread to record session + auto backup
    completed = None
    for _ in range(40):
        status_res = client.get(f"/api/games/{game_id}/status")
        assert status_res.status_code == 200
        body = status_res.json()
        if not body["running"] and body["last_completed_session"] is not None:
            completed = body["last_completed_session"]
            break
        time.sleep(0.15)

    assert completed is not None
    assert completed["backup_id"] is not None
    assert completed["backup_error"] is None

    detail = client.get(f"/api/games/{game_id}").json()
    assert len(detail["play_sessions"]) == 1
    assert len(detail["save_backups"]) == 1
    assert "auto_" in detail["save_backups"][0]["zip_path"]
    assert detail["last_played_at"] is not None


def test_stop_running_game(isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import sys
    import time
    import backend.launcher as launcher_mod

    client, _cfg = isolated_env
    launcher_mod.tracker.reset()

    orig_launch = launcher_mod.launch_game
    monkeypatch.setattr(
        "backend.main.launch_game",
        lambda db, game_id: orig_launch(db, game_id, poll_interval=0.1),
    )

    create_res = client.post(
        "/api/games",
        json={
            "title": "Long Running Game",
            "exe_path": sys.executable,
            "launch_args": '-c "import time; time.sleep(30)"',
            "auto_fetch_art": False,
        },
    )
    assert create_res.status_code == 201
    game_id = create_res.json()["id"]

    launch_res = client.post(f"/api/games/{game_id}/launch")
    assert launch_res.status_code == 200

    stop_res = client.post(f"/api/games/{game_id}/stop")
    assert stop_res.status_code == 200
    assert stop_res.json()["status"] == "stopped"
    assert len(stop_res.json()["stopped_pids"]) >= 1

    # Wait briefly for watcher thread to mark game exited
    stopped_cleanly = False
    for _ in range(30):
        st = client.get(f"/api/games/{game_id}/status").json()
        if not st["running"]:
            stopped_cleanly = True
            break
        time.sleep(0.1)
    assert stopped_cleanly is True


def test_resolve_rom_and_jar_launch_commands(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import zipfile
    import backend.launcher as launcher_mod

    fake_mgba = tmp_path / "mGBA.exe"
    fake_mgba.write_bytes(b"MZ")
    fake_melonds = tmp_path / "melonDS.exe"
    fake_melonds.write_bytes(b"MZ")
    fake_java = tmp_path / "javaw.exe"
    fake_java.write_bytes(b"MZ")

    monkeypatch.setenv("SPACE_MGBA_PATH", str(fake_mgba))
    monkeypatch.setenv("SPACE_MELONDS_PATH", str(fake_melonds))
    monkeypatch.setenv("SPACE_JAVA_PATH", str(fake_java))

    # .gba ROM resolves to mGBA.exe
    gba_rom = tmp_path / "FireRed.gba"
    gba_rom.write_bytes(b"GBA")
    cmd, _cwd, _wdir, _tjava = launcher_mod._resolve_launch_command(str(gba_rom), "")
    assert cmd == [str(fake_mgba), str(gba_rom)]

    # Zipped .gba ROM resolves to mGBA.exe even if extension omitted in path
    zipped_gba = tmp_path / "Emerald.zip"
    with zipfile.ZipFile(zipped_gba, "w") as zf:
        zf.writestr("Emerald.gba", b"GBA")
    cmd, _cwd, _wdir, _tjava = launcher_mod._resolve_launch_command(str(tmp_path / "Emerald"), "")
    assert cmd == [str(fake_mgba), str(zipped_gba)]

    # .nds ROM resolves to melonDS.exe
    nds_rom = tmp_path / "HeartGold.nds"
    nds_rom.write_bytes(b"NDS")
    cmd, _cwd, _wdir, _tjava = launcher_mod._resolve_launch_command(str(nds_rom), "")
    assert cmd == [str(fake_melonds), str(nds_rom)]

    # Zipped .nds ROM passes directly to melonDS.exe so adjacent .sav stays paired
    zipped_nds = tmp_path / "Platinum.zip"
    with zipfile.ZipFile(zipped_nds, "w") as zf:
        zf.writestr("Platinum.nds", b"NDS")
    cmd, _cwd, _wdir, _tjava = launcher_mod._resolve_launch_command(str(zipped_nds), "")
    assert cmd == [str(fake_melonds), str(zipped_nds)]

    # .jar resolves to javaw.exe -jar
    jar_file = tmp_path / "SKlauncher.jar"
    jar_file.write_bytes(b"PK")
    cmd, _cwd, _wdir, track_java = launcher_mod._resolve_launch_command(str(jar_file), "")
    assert cmd == [str(fake_java), "-Xmx512M", "-jar", str(jar_file)]
    assert track_java is True


def test_scan_local_directories_discovers_gba_roms(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.save_detector import scan_local_directories

    games_dir = tmp_path / "Games"
    poke_dir = games_dir / "Pokemon" / "Emerald"
    poke_dir.mkdir(parents=True)
    rom_zip = poke_dir / "Pokemon - Emerald Version (USA, Europe).zip"
    with __import__("zipfile").ZipFile(rom_zip, "w") as zf:
        zf.writestr("Pokemon - Emerald Version (USA, Europe).gba", b"GBA")
    (poke_dir / "Pokemon - Emerald Version (USA, Europe).sav").write_bytes(b"SAVE")

    cfg = config_mod.get_settings()
    monkeypatch.setattr(cfg, "games_dir", games_dir)
    monkeypatch.setattr(cfg, "downloads_dir", tmp_path / "Downloads")

    result = scan_local_directories()
    names = [item["name"] for item in result["installed_folders"]]
    assert "Pokemon - Emerald Version" in names
    item = next(i for i in result["installed_folders"] if i["name"] == "Pokemon - Emerald Version")
    assert item["suggested_exe"] == str(rom_zip)
    assert item["detected_save_path"] == str(poke_dir)
    assert item["emulator"] == "GBA"
    assert item["platform"] == "GBA"

    # Also discovers zipped .nds ROMs (e.g. Pokemon Platinum)
    nds_dir = games_dir / "Pokemon" / "Gen 4" / "Platinum"
    nds_dir.mkdir(parents=True)
    nds_zip = nds_dir / "Pokemon - Platinum Version (USA) (Rev 1).zip"
    with __import__("zipfile").ZipFile(nds_zip, "w") as zf:
        zf.writestr("Pokemon - Platinum Version (USA) (Rev 1).nds", b"NDS")
    (nds_dir / "Pokemon - Platinum Version (USA) (Rev 1).sav").write_bytes(b"SAV")

    result2 = scan_local_directories()
    plat = next(i for i in result2["installed_folders"] if i["name"] == "Pokemon - Platinum Version")
    assert plat["suggested_exe"] == str(nds_zip)
    assert plat["detected_save_path"] == str(nds_dir)
    assert plat["emulator"] == "NDS"
    assert plat["platform"] == "Emulated"


def test_auto_sync_adds_new_games_and_respects_delete_ignore(
    isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.auto_sync as sync_mod

    client, cfg = isolated_env
    sync_mod.sync_state.version = 0
    sync_mod.sync_state.recent_added.clear()

    games_dir = tmp_path / "Games"
    gba_dir = games_dir / "Pokemon" / "LeafGreen"
    gba_dir.mkdir(parents=True)
    rom = gba_dir / "Pokemon - LeafGreen Version (USA, Europe).gba"
    rom.write_bytes(b"GBA")
    (gba_dir / "Pokemon - LeafGreen Version (USA, Europe).sav").write_bytes(b"SAV")

    pc_dir = games_dir / "Hades II"
    pc_dir.mkdir(parents=True)
    pc_exe = pc_dir / "Hades2.exe"
    pc_exe.write_bytes(b"MZ")

    monkeypatch.setattr(cfg, "games_dir", games_dir)
    monkeypatch.setattr(cfg, "downloads_dir", tmp_path / "Downloads")

    # First sync adds both games
    sync1 = client.post("/api/system/sync")
    assert sync1.status_code == 200
    body1 = sync1.json()
    assert set(body1["added"]) == {"Pokemon - LeafGreen Version", "Hades II"}

    listed = client.get("/api/games").json()
    assert len(listed) == 2

    # Second sync does not duplicate existing games
    sync2 = client.post("/api/system/sync")
    assert sync2.status_code == 200
    assert sync2.json()["added"] == []

    # Deleting a game prevents auto-sync from re-adding it
    hades = next(g for g in listed if g["title"] == "Hades II")
    del_res = client.delete(f"/api/games/{hades['id']}")
    assert del_res.status_code == 204

    sync3 = client.post("/api/system/sync")
    assert sync3.status_code == 200
    assert sync3.json()["added"] == []
    assert len(client.get("/api/games").json()) == 1


def test_effective_launch_mode_and_eco_watcher_end_to_end(isolated_env, tmp_path: Path) -> None:
    import json
    import subprocess
    import sys
    from backend.database import Game
    from backend.launcher import resolve_effective_launch_mode
    from backend.scraper import _downscale_image_if_needed

    client, cfg = isolated_env

    # 1. Verify auto launch mode resolution (heavy PC -> eco; GBA/Minecraft -> minimize)
    assert resolve_effective_launch_mode(Game(title="Control", exe_path="C:/Control.exe", platform="PC", launch_mode="auto")) == "eco"
    assert resolve_effective_launch_mode(Game(title="Emerald", exe_path="C:/Emerald.zip", platform="GBA", launch_mode="auto")) == "minimize"
    assert resolve_effective_launch_mode(Game(title="Minecraft", exe_path="C:/SKlauncher.lnk", platform="PC", launch_mode="auto")) == "minimize"
    assert resolve_effective_launch_mode(Game(title="Indie 2D", exe_path="C:/Celeste.exe", platform="PC", launch_mode="minimize")) == "minimize"

    # 2. Verify Pillow hero downscale caps width at 1920px
    from PIL import Image

    big_hero = tmp_path / "big_hero.png"
    Image.new("RGB", (3840, 1240), color=(20, 30, 40)).save(big_hero, format="PNG")
    _downscale_image_if_needed(big_hero, "hero")
    with Image.open(big_hero) as shrunk:
        assert shrunk.width == 1920
        assert shrunk.height == 620

    # 3. End-to-end standalone stdlib eco_watcher.py execution
    save_dir = tmp_path / "eco_saves"
    save_dir.mkdir()
    (save_dir / "slot1.sav").write_text("eco-save-data", encoding="utf-8")

    create_res = client.post(
        "/api/games",
        json={
            "title": "Eco Watcher Test",
            "exe_path": sys.executable,
            "save_folder_path": str(save_dir),
            "platform": "PC",
            "auto_fetch_art": False,
        },
    )
    assert create_res.status_code == 201
    game = create_res.json()
    assert game["launch_mode"] == "auto"

    short_proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(0.5)"])
    job_file = tmp_path / "eco_job.json"
    pending_file = cfg.data_dir / "last_eco_session.json"
    job_file.write_text(
        json.dumps(
            {
                "game_id": game["id"],
                "title": game["title"],
                "slug": game["slug"],
                "root_pid": short_proc.pid,
                "game_dir": str(tmp_path),
                "launch_epoch": __import__("time").time(),
                "started_at_iso": __import__("backend.database", fromlist=["utcnow"]).utcnow().isoformat(),
                "track_java_handoff": False,
                "db_path": str(cfg.db_path),
                "backups_dir": str(cfg.backups_dir),
                "max_save_backups": 10,
                "save_folder_path": str(save_dir),
                "pending_event_path": str(pending_file),
                "relaunch_cmd": [],
                "relaunch_cwd": None,
                "poll_ms": 100,
            }
        ),
        encoding="utf-8",
    )

    watcher_res = subprocess.run(
        [sys.executable, "backend/eco_watcher.py", "--job", str(job_file)],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert watcher_res.returncode == 0, watcher_res.stderr

    detail = client.get(f"/api/games/{game['id']}").json()
    assert len(detail["play_sessions"]) == 1
    assert len(detail["save_backups"]) == 1
    assert "auto_" in detail["save_backups"][0]["zip_path"]

    pending = client.get("/api/system/pending-session").json()
    assert pending["session"] is not None
    assert pending["session"]["title"] == "Eco Watcher Test"
    # Second call clears it
    assert client.get("/api/system/pending-session").json()["session"] is None


def test_favorites_and_custom_categories(isolated_env, tmp_path: Path) -> None:
    client, _cfg = isolated_env
    fake_exe = tmp_path / "Game.exe"
    fake_exe.write_bytes(b"MZ")

    game_res = client.post(
        "/api/games",
        json={"title": "Hollow Knight", "exe_path": str(fake_exe), "auto_fetch_art": False},
    )
    assert game_res.status_code == 201
    game_id = game_res.json()["id"]
    assert game_res.json()["is_favorite"] is False
    assert game_res.json()["categories"] == []

    # Create category
    cat_res = client.post("/api/categories", json={"name": "Metroidvania"})
    assert cat_res.status_code == 201
    cat_id = cat_res.json()["id"]
    assert client.post("/api/categories", json={"name": "Metroidvania"}).status_code == 409

    # Assign favorite + category
    patch_res = client.patch(
        f"/api/games/{game_id}",
        json={"is_favorite": True, "category_ids": [cat_id]},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["is_favorite"] is True
    assert [c["name"] for c in patch_res.json()["categories"]] == ["Metroidvania"]

    # Delete category cleanly removes membership
    assert client.delete(f"/api/categories/{cat_id}").status_code == 204
    assert client.get("/api/categories").json() == []
    assert client.get(f"/api/games/{game_id}").json()["categories"] == []


def test_store_import_epic_and_status(isolated_env, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _cfg = isolated_env
    import backend.store_import as store_mod

    assert store_mod.extract_epic_auth_code('{"authorizationCode":"abc123xyz"}') == "abc123xyz"
    assert store_mod.extract_epic_auth_code("https://www.epicgames.com/id/api/redirect?code=code99") == "code99"
    assert store_mod.extract_epic_auth_code("  barecode77  ") == "barecode77"

    status_res = client.get("/api/stores/status")
    assert status_res.status_code == 200
    assert "epic_login_url" in status_res.json()

    # Mock Epic fetch so no network calls run in unit tests
    monkeypatch.setattr(
        store_mod,
        "_fetch_epic_games_sync",
        lambda auth_code: (
            [
                {
                    "app_name": "ControlEpic",
                    "title": "Alan Wake",
                    "is_installed": False,
                    "covers": [],
                    "heroes": [],
                    "logos": [],
                }
            ],
            set(),
        ),
    )

    imp = client.post("/api/stores/epic/import", json={"auth_code": "test-code", "tag_category": True})
    assert imp.status_code == 200
    body = imp.json()
    assert body["imported_count"] == 1
    assert body["titles"] == ["Alan Wake"]

    games = client.get("/api/games").json()
    aw = next(g for g in games if g["title"] == "Alan Wake")
    assert aw["install_status"] == "archived"
    assert "com.epicgames.launcher://apps/ControlEpic" in aw["exe_path"]
    assert [c["name"] for c in aw["categories"]] == ["Epic Games"]

    # Re-importing same library deduplicates cleanly
    imp2 = client.post("/api/stores/epic/import", json={"auth_code": "test-code", "tag_category": True})
    assert imp2.status_code == 200
    assert imp2.json()["imported_count"] == 0
    assert imp2.json()["skipped_count"] == 1


def test_reconcile_install_status_and_nested_pc_scan(
    isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.store_import as store_mod
    from backend.save_detector import scan_local_directories

    client, cfg = isolated_env
    games_dir = tmp_path / "Games"
    repack_dir = games_dir / "Hades"
    repack_dir.mkdir(parents=True)
    repack_exe = repack_dir / "Hades.exe"
    repack_exe.write_bytes(b"MZ")

    # Multi-game nested PC collection folder
    collection_dir = games_dir / "Indies"
    (collection_dir / "Celeste").mkdir(parents=True)
    (collection_dir / "Celeste" / "Celeste.exe").write_bytes(b"MZ")
    (collection_dir / "Balatro").mkdir(parents=True)
    (collection_dir / "Balatro" / "Balatro.exe").write_bytes(b"MZ")

    monkeypatch.setattr(cfg, "games_dir", games_dir)
    monkeypatch.setattr(cfg, "downloads_dir", tmp_path / "Downloads")
    monkeypatch.setattr(store_mod, "has_steam_install", lambda: False)
    monkeypatch.setattr(store_mod, "has_epic_manifest_source", lambda: False)

    scan = scan_local_directories()
    scanned_names = {i["name"] for i in scan["installed_folders"]}
    assert {"Hades", "Celeste", "Balatro"}.issubset(scanned_names)

    # Create game marked installed
    created = client.post(
        "/api/games",
        json={"title": "Hades", "exe_path": str(repack_exe), "auto_fetch_art": False},
    ).json()
    assert created["install_status"] == "installed"

    # Remove executable -> recheck flips to archived
    repack_exe.unlink()
    recheck1 = client.post("/api/system/recheck-installed").json()
    assert "Hades" in recheck1["uninstalled"]
    assert client.get(f"/api/games/{created['id']}").json()["install_status"] == "archived"

    # Reinstall under a slightly renamed FitGirl folder -> recheck restores to installed & updates exe_path
    new_dir = games_dir / "Hades [FitGirl]"
    new_dir.mkdir(parents=True)
    new_exe = new_dir / "Hades.exe"
    new_exe.write_bytes(b"MZ")
    recheck2 = client.post("/api/system/recheck-installed").json()
    assert "Hades" in recheck2["reinstalled"]
    refreshed = client.get(f"/api/games/{created['id']}").json()
    assert refreshed["install_status"] == "installed"
    assert refreshed["exe_path"] == str(new_exe)


def test_steam_local_manifest_import_skips_redistributables(
    isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.store_import as store_mod

    client, _cfg = isolated_env
    steam_root = tmp_path / "Steam"
    common = steam_root / "steamapps" / "common"
    (common / "Portal").mkdir(parents=True)
    (common / "Steamworks Shared").mkdir(parents=True)
    (steam_root / "steam.exe").write_bytes(b"MZ")

    (steam_root / "steamapps" / "appmanifest_400.acf").write_text(
        '"AppState"\n{\n\t"appid"\t"400"\n\t"name"\t"Portal"\n\t"installdir"\t"Portal"\n}\n',
        encoding="utf-8",
    )
    (steam_root / "steamapps" / "appmanifest_228980.acf").write_text(
        '"AppState"\n{\n\t"appid"\t"228980"\n\t"name"\t"Steamworks Common Redistributables"\n\t"installdir"\t"Steamworks Shared"\n}\n',
        encoding="utf-8",
    )

    monkeypatch.setattr(store_mod, "_find_steam_root", lambda: steam_root)
    monkeypatch.setattr(store_mod, "detect_local_steam_accounts", lambda: [])

    res = client.post("/api/stores/steam/import", json={"mode": "local", "tag_category": True})
    assert res.status_code == 200
    body = res.json()
    assert body["total_found"] == 1
    assert body["imported_count"] == 1
    assert body["titles"] == ["Portal"]

    # Launching installed Steam URI game should not raise "Executable or ROM not found"
    game = client.get("/api/games").json()[0]
    assert game["exe_path"] == "steam://rungameid/400"
    assert game["install_status"] == "installed"
    monkeypatch.setattr("os.startfile", lambda _u: None, raising=False)
    launch_res = client.post(f"/api/games/{game['id']}/launch")
    assert launch_res.status_code == 200
    assert launch_res.json()["pid"] == 0


def test_reorder_tier_persists_positions(isolated_env) -> None:
    client, _cfg = isolated_env
    g1 = client.post(
        "/api/games",
        json={"title": "Game One", "exe_path": "C:/Games/One/one.exe", "tier_rank": "S", "auto_fetch_art": False},
    ).json()
    g2 = client.post(
        "/api/games",
        json={"title": "Game Two", "exe_path": "C:/Games/Two/two.exe", "tier_rank": "S", "auto_fetch_art": False},
    ).json()
    g3 = client.post(
        "/api/games",
        json={"title": "Game Three", "exe_path": "C:/Games/Three/three.exe", "tier_rank": "A", "auto_fetch_art": False},
    ).json()

    # Move g3 into S tier at position 1 (between g1 and g2)
    res = client.post(
        "/api/games/reorder-tier",
        json={"tier_rank": "S", "game_ids": [g1["id"], g3["id"], g2["id"]]},
    )
    assert res.status_code == 200
    assert res.json()["updated_count"] == 3

    by_id = {g["id"]: g for g in client.get("/api/games").json()}
    assert by_id[g1["id"]]["tier_rank"] == "S"
    assert by_id[g1["id"]]["tier_order"] == 0
    assert by_id[g3["id"]]["tier_rank"] == "S"
    assert by_id[g3["id"]]["tier_order"] == 1
    assert by_id[g2["id"]]["tier_rank"] == "S"
    assert by_id[g2["id"]]["tier_order"] == 2


def test_input_hardening_and_safe_scanning(
    isolated_env, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.save_detector import _inspect_game_dir, scan_local_directories

    client, cfg = isolated_env

    # 1. Surrounding quotes and whitespace stripped; steam:// URIs preserved
    created = client.post(
        "/api/games",
        json={
            "title": "Quoted Path Game",
            "exe_path": '  "C:/Games/Quoted/game.exe"  ',
            "save_folder_path": "  'C:/Saves/Quoted'  ",
            "auto_fetch_art": False,
        },
    )
    assert created.status_code == 201
    assert created.json()["exe_path"] == "C:/Games/Quoted/game.exe"
    assert created.json()["save_folder_path"] == "C:/Saves/Quoted"

    steam_game = client.post(
        "/api/games",
        json={
            "title": "URI Game",
            "exe_path": '  "steam://rungameid/400"  ',
            "auto_fetch_art": False,
        },
    )
    assert steam_game.status_code == 201
    assert steam_game.json()["exe_path"] == "steam://rungameid/400"

    # 2. Unclosed quote in launch_args returns 400 cleanly (not 500)
    exe_file = tmp_path / "args_test.exe"
    exe_file.write_bytes(b"MZ")
    bad_args_game = client.post(
        "/api/games",
        json={
            "title": "Bad Args Game",
            "exe_path": str(exe_file),
            "launch_args": '-name "unclosed',
            "auto_fetch_art": False,
        },
    ).json()
    launch_res = client.post(f"/api/games/{bad_args_game['id']}/launch")
    assert launch_res.status_code == 400
    assert "launch arguments" in launch_res.json()["detail"].lower()

    # 3. reorder-tier deduplicates IDs and reports missing/unknown IDs
    reorder = client.post(
        "/api/games/reorder-tier",
        json={
            "tier_rank": "A",
            "game_ids": [steam_game.json()["id"], steam_game.json()["id"], 999999, created.json()["id"]],
        },
    )
    assert reorder.status_code == 200
    rbody = reorder.json()
    assert rbody["updated_count"] == 2
    assert rbody["skipped_ids"] == [999999]
    by_id = {g["id"]: g for g in client.get("/api/games").json()}
    assert by_id[steam_game.json()["id"]]["tier_order"] == 0
    assert by_id[created.json()["id"]]["tier_order"] == 1

    # 4. .ini save hint matches non-C: drive letters (e.g. D:\Users\...)
    emu_dir = tmp_path / "NonCDriveGame"
    emu_dir.mkdir()
    (emu_dir / "steam_emu.ini").write_text(
        "AppId=12345\n### Save path: D:\\Users\\Public\\Documents\\Steam\\CODEX\\12345\n",
        encoding="utf-8",
    )
    app_id, _emu, explicit = _inspect_game_dir(emu_dir)
    assert app_id == "12345"
    assert any(str(p).lower().startswith("d:\\users\\public\\documents") for p in explicit)

    # 5. Deeply nested files beyond MAX_SCAN_DEPTH are skipped without error
    games_dir = tmp_path / "ScanRoot"
    deep = games_dir / "Collection" / "a" / "b" / "c" / "d" / "e"
    deep.mkdir(parents=True)
    (deep / "too_deep.gba").write_bytes(b"ROM")
    shallow = games_dir / "Collection" / "ok.gba"
    shallow.write_bytes(b"ROM")
    monkeypatch.setattr(cfg, "games_dir", games_dir)
    monkeypatch.setattr(cfg, "downloads_dir", tmp_path / "NoDownloads")
    scan = scan_local_directories()
    names = {i["name"] for i in scan["installed_folders"]}
    assert "ok" in names
    assert "too deep" not in names


def test_settings_persistence_and_multi_folder_scan(isolated_env, tmp_path: Path) -> None:
    from backend.save_detector import scan_local_directories

    client, _cfg = isolated_env
    dir_a = tmp_path / "DriveA_Games"
    dir_b = tmp_path / "DriveB_Games"
    (dir_a / "Alpha").mkdir(parents=True)
    (dir_a / "Alpha" / "Alpha.exe").write_bytes(b"MZ")
    (dir_b / "Beta").mkdir(parents=True)
    (dir_b / "Beta" / "Beta.exe").write_bytes(b"MZ")

    patch_res = client.patch(
        "/api/settings",
        json={
            "games_dirs": [f'  "{dir_a}"  ', str(dir_b), str(dir_a)],
            "downloads_dirs": [],
            "steamgriddb_api_key": "test-sgdb-secret",
        },
    )
    assert patch_res.status_code == 200
    sbody = patch_res.json()
    assert len(sbody["games_dirs"]) == 2
    assert sbody["steamgriddb_api_key_configured"] is True
    assert "test-sgdb-secret" not in str(sbody)

    fetched = client.get("/api/settings").json()
    assert fetched["games_dirs"] == [str(dir_a), str(dir_b)]

    scan = scan_local_directories()
    found = {i["name"] for i in scan["installed_folders"]}
    assert {"Alpha", "Beta"}.issubset(found)

    # Single-game folder added directly (exe right inside the configured root)
    direct_game = tmp_path / "SoloGame"
    direct_game.mkdir()
    (direct_game / "SoloGame.exe").write_bytes(b"MZ")
    client.patch("/api/settings", json={"games_dirs": [str(dir_a), str(dir_b), str(direct_game)]})
    scan2 = scan_local_directories()
    found2 = {i["name"] for i in scan2["installed_folders"]}
    assert {"Alpha", "Beta", "SoloGame"}.issubset(found2)



