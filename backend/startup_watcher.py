"""Lightweight Windows startup watcher for externally launched games.

Runs silently in the background (~10 MB RAM, 0 MB VRAM) via pythonw.exe.
Whenever a game in Space's library is started outside Space (Explorer,
Desktop shortcut, SKlauncher, mGBA/melonDS, etc.):
- Lightweight games ('minimize' mode: Minecraft, GBA/NDS ROMs, etc.):
  starts/minimizes Space while playing, tracks playtime + save backups,
  and brings Space UI back up when the game closes.
- Heavy games ('eco' mode: Control, 3D PC titles):
  keeps Space UI closed (0 MB VRAM) under this small watcher while playing,
  tracks playtime + auto-backups on exit, and opens Space UI when closed.
"""

from __future__ import annotations

import argparse
import ctypes
from dataclasses import dataclass
from datetime import datetime
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request

BACKEND_DIR = Path(__file__).resolve().parent
BASE_DIR = BACKEND_DIR.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from backend.eco_watcher import (  # noqa: E402
    _create_backup_sqlite,
    _query_exe_path,
    _snapshot_processes,
    _watch_windows_tree,
    utcnow,
)

MUTEX_NAME = "Local\\SpaceGameStartupWatcher"
RUN_REG_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_REG_NAME = "SpaceGameWatcher"

SKIP_PROC_NAMES = {
    "system",
    "idle",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "fontdrvhost.exe",
    "dwm.exe",
    "winlogon.exe",
    "conhost.exe",
    "sihost.exe",
    "taskhostw.exe",
    "explorer.exe",
    "ctfmon.exe",
    "runtimebroker.exe",
    "searchhost.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "textinputhost.exe",
    "applicationframehost.exe",
    "dllhost.exe",
    "spoolsv.exe",
    "audiodg.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "python.exe",
    "pythonw.exe",
    "uvicorn.exe",
    "space.exe",
    "msedgewebview2.exe",
    "node.exe",
    "code.exe",
}

IGNORE_GAME_SUB_EXES = (
    "unins",
    "setup",
    "redist",
    "vcredist",
    "dxsetup",
    "crash",
    "reporter",
    "unitycrashhandler",
    "ue4prereq",
)

EMULATOR_PROC_NAMES = {"mgba.exe", "mgba-sdl.exe", "melonds.exe", "dolphin.exe"}
JAVA_PROC_NAMES = {"javaw.exe", "java.exe", "sklauncher.exe"}


@dataclass
class LibraryGame:
    id: int
    title: str
    slug: str
    exe_path: str
    save_folder_path: str
    platform: str
    launch_mode: str
    effective_mode: str  # "eco" | "minimize"
    exe_lower: str
    game_dir_lower: str
    rom_name_lower: str
    is_minecraft: bool


def _resolve_mode(title: str, exe_path: str, platform: str, launch_mode: str) -> str:
    mode = (launch_mode or "auto").strip().lower()
    if mode in {"eco", "minimize"}:
        return mode
    if platform in {"GBA", "Emulated"}:
        return "minimize"
    ext = Path(exe_path).suffix.lower()
    if ext in {".gba", ".gb", ".gbc", ".nds", ".lnk", ".jar"}:
        return "minimize"
    low = f"{title} {exe_path}".lower()
    if "minecraft" in low or "sklauncher" in low:
        return "minimize"
    return "eco"


def _db_path() -> Path:
    env_db = os.getenv("SPACE_DB_PATH", "").strip()
    if env_db:
        return Path(env_db)
    data_dir = Path(os.getenv("SPACE_DATA_DIR", BASE_DIR / "data"))
    return data_dir / "library.db"


def _backups_dir() -> Path:
    env_b = os.getenv("SPACE_BACKUPS_DIR", "").strip()
    if env_b:
        return Path(env_b)
    data_dir = Path(os.getenv("SPACE_DATA_DIR", BASE_DIR / "data"))
    return data_dir / "backups"


def _pending_event_path() -> Path:
    data_dir = Path(os.getenv("SPACE_DATA_DIR", BASE_DIR / "data"))
    return data_dir / "last_eco_session.json"


def _load_library_games(db_file: Path) -> list[LibraryGame]:
    if not db_file.is_file():
        return []
    conn = sqlite3.connect(f"file:{db_file}?mode=ro", uri=True, timeout=5.0)
    try:
        rows = conn.execute(
            """
            SELECT id, title, slug, exe_path, save_folder_path, platform, launch_mode
            FROM games
            WHERE install_status = 'installed'
            """
        ).fetchall()
    except sqlite3.Error:
        return []
    finally:
        conn.close()

    games: list[LibraryGame] = []
    for gid, title, slug, exe_path, save_folder, platform, launch_mode in rows:
        exe_str = (exe_path or "").strip()
        if not exe_str:
            continue
        p = Path(exe_str)
        try:
            exe_resolved = str(p.resolve()).lower()
        except OSError:
            exe_resolved = exe_str.lower()
        try:
            dir_resolved = str(p.parent.resolve()).lower()
        except OSError:
            dir_resolved = str(p.parent).lower()

        low = f"{title} {exe_str}".lower()
        games.append(
            LibraryGame(
                id=int(gid),
                title=str(title),
                slug=str(slug),
                exe_path=exe_str,
                save_folder_path=(save_folder or "").strip(),
                platform=str(platform or "PC"),
                launch_mode=str(launch_mode or "auto"),
                effective_mode=_resolve_mode(str(title), exe_str, str(platform or "PC"), str(launch_mode or "auto")),
                exe_lower=exe_resolved,
                game_dir_lower=dir_resolved,
                rom_name_lower=p.name.lower(),
                is_minecraft=("minecraft" in low or "sklauncher" in low),
            )
        )
    return games


def _find_space_exe() -> Path | None:
    local_app = Path(os.getenv("LOCALAPPDATA", ""))
    candidates = [
        local_app / "Space" / "space.exe",
        BASE_DIR / "src-tauri" / "target" / "release" / "space.exe",
        BASE_DIR / "src-tauri" / "target" / "debug" / "space.exe",
    ]
    for c in candidates:
        if c.is_file():
            return c
    return None


def _get_space_pids(procs: list[tuple[int, int, str]]) -> list[int]:
    return [pid for pid, _ppid, name in procs if name == "space.exe"]


def _get_process_cmdline(pid: int) -> str:
    if sys.platform != "win32":
        return ""
    try:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        res = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine",
            ],
            capture_output=True,
            text=True,
            timeout=4,
            startupinfo=si,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return (res.stdout or "").strip()
    except Exception:
        return ""


def _space_running_game_ids() -> set[int]:
    try:
        req = urllib.request.Request("http://127.0.0.1:8742/api/system/running")
        with urllib.request.urlopen(req, timeout=0.6) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            return {int(r["game_id"]) for r in payload.get("running", []) if "game_id" in r}
    except (urllib.error.URLError, OSError, ValueError, KeyError):
        return set()


def _eco_watcher_active() -> bool:
    data_dir = _db_path().parent
    return any(data_dir.glob("eco_job_*.json"))


def _control_space_windows(action: str) -> None:
    """Minimize, restore, or gracefully close Space UI windows on Windows."""
    if sys.platform != "win32":
        return
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    procs = _snapshot_processes()
    space_pids = set(_get_space_pids(procs))
    if not space_pids:
        return

    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    targets: list[int] = []

    def cb(hwnd: int, _lparam: int) -> bool:
        if action != "restore" and not user32.IsWindowVisible(hwnd):
            return True
        pid = ctypes.c_ulong()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in space_pids:
            return True
        if user32.GetWindow(hwnd, 4):  # GW_OWNER
            return True
        tlen = user32.GetWindowTextLengthW(hwnd)
        if tlen > 0:
            buf = ctypes.create_unicode_buffer(tlen + 1)
            user32.GetWindowTextW(hwnd, buf, tlen + 1)
            if buf.value == "Space":
                targets.append(hwnd)
        return True

    user32.EnumWindows(WNDENUMPROC(cb), 0)
    for hwnd in targets:
        if action == "minimize":
            user32.ShowWindowAsync(hwnd, 6)  # SW_MINIMIZE
        elif action == "restore":
            user32.ShowWindowAsync(hwnd, 9)  # SW_RESTORE
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
        elif action == "close":
            user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE


def _launch_space_ui(*, minimized: bool) -> None:
    exe = _find_space_exe()
    if exe is None:
        return
    cmd = [str(exe)]
    if minimized:
        cmd.append("--minimized")

    kwargs: dict = {"cwd": str(exe.parent)}
    if sys.platform == "win32":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7 if minimized else 1
        kwargs["startupinfo"] = si
        kwargs["creationflags"] = (
            subprocess.CREATE_NEW_PROCESS_GROUP
            | getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
        )
    try:
        subprocess.Popen(cmd, **kwargs)
    except OSError:
        pass


def _ensure_space_open() -> None:
    procs = _snapshot_processes()
    if _get_space_pids(procs):
        _control_space_windows("restore")
    else:
        _launch_space_ui(minimized=False)


def _match_process_to_game(
    pid: int,
    name_lower: str,
    games: list[LibraryGame],
) -> tuple[LibraryGame | None, bool, Path | None]:
    """Return (matched_game, is_lightweight_unmatched_emu, watch_dir)."""
    if name_lower in EMULATOR_PROC_NAMES:
        cmdline = _get_process_cmdline(pid).lower()
        for g in games:
            if g.exe_lower in cmdline or (g.rom_name_lower and g.rom_name_lower in cmdline):
                return g, False, Path(g.exe_path).parent
        # Unmatched standalone emulator session (still minimize Space while open & restore on exit)
        exe_p = _query_exe_path(pid)
        return None, True, Path(exe_p).parent if exe_p else BASE_DIR

    if name_lower in JAVA_PROC_NAMES or "sklauncher" in name_lower:
        cmdline = _get_process_cmdline(pid).lower()
        exe_path = _query_exe_path(pid).lower()
        if "sklauncher" in name_lower or "sklauncher" in cmdline or ".minecraft" in cmdline or "sklauncher" in exe_path:
            for g in games:
                if g.is_minecraft:
                    return g, False, Path(g.exe_path).parent
        return None, False, None

    if any(tok in name_lower for tok in IGNORE_GAME_SUB_EXES):
        return None, False, None

    exe_path = _query_exe_path(pid)
    if not exe_path:
        return None, False, None
    try:
        resolved = str(Path(exe_path).resolve()).lower()
    except OSError:
        resolved = exe_path.lower()

    for g in games:
        if g.platform != "PC" and not g.exe_lower.endswith(".exe"):
            continue
        if resolved == g.exe_lower:
            return g, False, Path(g.exe_path).parent
        if g.game_dir_lower and resolved.startswith(g.game_dir_lower + "\\"):
            return g, False, Path(g.exe_path).parent

    return None, False, None


def _record_external_session(game: LibraryGame, started_at: datetime, ended_at: datetime) -> None:
    duration_seconds = max(0, int((ended_at - started_at).total_seconds()))
    started_db = started_at.strftime("%Y-%m-%d %H:%M:%S.%f")
    ended_db = ended_at.strftime("%Y-%m-%d %H:%M:%S.%f")
    backup_id: int | None = None
    backup_error: str | None = None

    db_file = _db_path()
    conn = sqlite3.connect(str(db_file), timeout=15.0)
    try:
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        conn.execute(
            "INSERT INTO play_sessions (game_id, started_at, ended_at, duration_seconds) VALUES (?, ?, ?, ?)",
            (game.id, started_db, ended_db, duration_seconds),
        )
        conn.execute(
            "UPDATE games SET total_playtime_seconds = total_playtime_seconds + ?, last_played_at = ? WHERE id = ?",
            (duration_seconds, ended_db, game.id),
        )
        save_dir = Path(game.save_folder_path) if game.save_folder_path else None
        if save_dir and save_dir.is_dir():
            try:
                max_backups = int(os.getenv("SPACE_MAX_SAVE_BACKUPS", "10"))
                backup_id = _create_backup_sqlite(
                    conn,
                    game_id=game.id,
                    slug=game.slug,
                    save_dir=save_dir,
                    backups_dir=_backups_dir(),
                    max_backups=max_backups,
                )
            except Exception as exc:
                backup_error = str(exc)
        conn.commit()
    finally:
        conn.close()

    pending = _pending_event_path()
    pending.parent.mkdir(parents=True, exist_ok=True)
    pending.write_text(
        json.dumps(
            {
                "game_id": game.id,
                "title": game.title,
                "started_at": started_at.isoformat(),
                "ended_at": ended_at.isoformat(),
                "duration_seconds": duration_seconds,
                "backup_id": backup_id,
                "backup_error": backup_error,
            }
        ),
        encoding="utf-8",
    )


def _acquire_single_instance() -> int | None:
    if sys.platform != "win32":
        return 1
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
    if not handle:
        return None
    if ctypes.get_last_error() == 183:  # ERROR_ALREADY_EXISTS
        kernel32.CloseHandle(handle)
        return None
    return handle


def install_startup_entry() -> str:
    if sys.platform != "win32":
        return "Startup registration is only supported on Windows."
    import winreg

    pythonw = Path(sys.executable).with_name("pythonw.exe")
    launcher = pythonw if pythonw.is_file() else Path(sys.executable)
    cmd = f'"{launcher}" "{Path(__file__).resolve()}"'
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_REG_PATH, 0, winreg.KEY_SET_VALUE) as key:
        winreg.SetValueEx(key, RUN_REG_NAME, 0, winreg.REG_SZ, cmd)
    return cmd


def uninstall_startup_entry() -> None:
    if sys.platform != "win32":
        return
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_REG_PATH, 0, winreg.KEY_SET_VALUE) as key:
            winreg.DeleteValue(key, RUN_REG_NAME)
    except FileNotFoundError:
        pass


def watch_loop() -> None:
    db_file = _db_path()
    wal_file = db_file.with_name(f"{db_file.name}-wal")
    cached_sig: tuple[float, float] = (-1.0, -1.0)
    games: list[LibraryGame] = []

    # Baseline currently running processes so pre-existing processes at watcher start aren't treated as new launches
    seen_pids: set[int] = {pid for pid, _ppid, _name in _snapshot_processes()}

    while True:
        try:
            db_mtime = db_file.stat().st_mtime if db_file.is_file() else -1.0
            wal_mtime = wal_file.stat().st_mtime if wal_file.is_file() else -1.0
            sig = (db_mtime, wal_mtime)
            if sig != cached_sig:
                games = _load_library_games(db_file)
                cached_sig = sig
        except OSError:
            pass

        procs = _snapshot_processes()
        current_pids = {pid for pid, _ppid, _name in procs}
        seen_pids &= current_pids  # Prune exited PIDs

        new_procs = [
            (pid, name)
            for pid, _ppid, name in procs
            if pid not in seen_pids and name not in SKIP_PROC_NAMES
        ]

        if new_procs and games:
            active_space_ids: set[int] | None = None
            eco_busy = _eco_watcher_active()

            for pid, name in new_procs:
                seen_pids.add(pid)
                if eco_busy:
                    continue

                matched, unmatched_emu, watch_dir = _match_process_to_game(pid, name, games)
                if matched is None and not unmatched_emu:
                    continue

                if active_space_ids is None:
                    active_space_ids = _space_running_game_ids()

                if matched is not None and matched.id in active_space_ids:
                    # Launched directly from inside Space; Space handles tracking & window lifecycle.
                    continue

                mode = matched.effective_mode if matched else "minimize"
                started_at = utcnow()
                launch_epoch = time.time()

                if mode == "eco":
                    # Heavy game (e.g., Control): keep Space closed (0 VRAM), track in small script,
                    # then open Space UI as soon as the game exits.
                    if _get_space_pids(procs):
                        _control_space_windows("close")
                    _watch_windows_tree(
                        root_pid=pid,
                        game_dir=str(watch_dir or BASE_DIR),
                        launch_epoch=launch_epoch,
                        track_java_handoff=bool(matched and matched.is_minecraft),
                        poll_ms=1000,
                    )
                    ended_at = utcnow()
                    if matched is not None:
                        _record_external_session(matched, started_at, ended_at)
                    _launch_space_ui(minimized=False)
                else:
                    # Lightweight game (Minecraft, GBA/NDS ROMs): behave identically to Space's
                    # minimize mode while playing, then bring Space UI up when the game exits.
                    if _get_space_pids(procs):
                        _control_space_windows("minimize")
                    else:
                        _launch_space_ui(minimized=True)

                    _watch_windows_tree(
                        root_pid=pid,
                        game_dir=str(watch_dir or BASE_DIR),
                        launch_epoch=launch_epoch,
                        track_java_handoff=bool(matched and matched.is_minecraft),
                        poll_ms=1000,
                    )
                    ended_at = utcnow()
                    if matched is not None:
                        _record_external_session(matched, started_at, ended_at)
                    _ensure_space_open()

                # Refresh baseline after tracked session ends so newly spawned Space/children aren't re-evaluated
                seen_pids = {p[0] for p in _snapshot_processes()}
                break

        time.sleep(2.0)


def main() -> None:
    parser = argparse.ArgumentParser(description="Space Windows Startup Game Watcher")
    parser.add_argument("--install-startup", action="store_true", help="Register watcher at Windows login")
    parser.add_argument("--uninstall-startup", action="store_true", help="Remove Windows login registration")
    args = parser.parse_args()

    if args.install_startup:
        print(install_startup_entry())
        return
    if args.uninstall_startup:
        uninstall_startup_entry()
        return

    mutex = _acquire_single_instance()
    if not mutex:
        return
    watch_loop()


if __name__ == "__main__":
    main()
