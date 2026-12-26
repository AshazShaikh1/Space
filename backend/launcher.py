"""Process launcher, universal ROM/shortcut/Java resolver, psutil watcher, and save backup engine."""

from __future__ import annotations

import ctypes
import json
import logging
import os
import shlex
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal

import psutil
from sqlalchemy import select
from sqlalchemy.orm import Session

import backend.database as db_mod
from backend.config import ensure_data_dirs, get_settings
from backend.database import Game, PlaySession, SaveBackup, utcnow

logger = logging.getLogger(__name__)

GBA_EXTS = {".gba", ".gb", ".gbc"}
NDS_EXTS = {".nds"}
DOLPHIN_EXTS = {".iso", ".gcz", ".rvz", ".wbfs", ".wad"}
ROM_EXTS = GBA_EXTS | NDS_EXTS | DOLPHIN_EXTS


class LauncherError(Exception):
    """Raised when a game cannot be launched."""


class GameAlreadyRunningError(LauncherError):
    """Raised when attempting to launch a game that is already being tracked."""


class BackupError(Exception):
    """Raised when creating or restoring a save backup fails."""


@dataclass
class ActiveLaunch:
    """In-memory state for a currently running game session."""

    game_id: int
    title: str
    pid: int
    started_at: datetime
    launch_mode: Literal["eco", "minimize"] = "minimize"
    teardown: bool = False
    tracked_pids: set[int] | None = None

    def __post_init__(self) -> None:
        if self.tracked_pids is None:
            self.tracked_pids = {self.pid}


def resolve_effective_launch_mode(game: Game) -> Literal["eco", "minimize"]:
    """Resolve whether a game should use Zero-VRAM Eco teardown or lightweight minimize."""
    mode = (getattr(game, "launch_mode", "auto") or "auto").strip().lower()
    if mode in {"eco", "minimize"}:
        return mode  # type: ignore[return-value]

    if game.platform in {"GBA", "Emulated"}:
        return "minimize"
    ext = Path(game.exe_path).suffix.lower()
    if ext in {".gba", ".gb", ".gbc", ".nds", ".lnk", ".jar"}:
        return "minimize"
    low = f"{game.title} {game.exe_path}".lower()
    if "minecraft" in low or "sklauncher" in low:
        return "minimize"
    return "eco"


@dataclass
class CompletedLaunchEvent:
    """Summary of the most recently finished game session for UI toasts."""

    game_id: int
    title: str
    started_at: datetime
    ended_at: datetime
    duration_seconds: int
    backup_id: int | None = None
    backup_error: str | None = None


class ProcessTracker:
    """Thread-safe tracker for active launched games and recent exit summaries."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active: dict[int, ActiveLaunch] = {}
        self._recent: dict[int, CompletedLaunchEvent] = {}

    def register(self, info: ActiveLaunch) -> None:
        with self._lock:
            if info.game_id in self._active:
                raise GameAlreadyRunningError(f"Game '{info.title}' is already running.")
            self._active[info.game_id] = info

    def complete(self, event: CompletedLaunchEvent) -> None:
        with self._lock:
            self._active.pop(event.game_id, None)
            self._recent[event.game_id] = event

    def clear_active(self, game_id: int) -> None:
        with self._lock:
            self._active.pop(game_id, None)

    def update_tracked_pids(self, game_id: int, pids: set[int]) -> None:
        with self._lock:
            active = self._active.get(game_id)
            if active is not None:
                active.tracked_pids = set(pids)

    def get_tracked_pids(self, game_id: int) -> list[int]:
        with self._lock:
            active = self._active.get(game_id)
            if active is None:
                return []
            return list(active.tracked_pids or {active.pid})

    def get_active(self, game_id: int) -> ActiveLaunch | None:
        with self._lock:
            return self._active.get(game_id)

    def list_active(self) -> list[ActiveLaunch]:
        with self._lock:
            return list(self._active.values())

    def get_recent(self, game_id: int) -> CompletedLaunchEvent | None:
        with self._lock:
            return self._recent.get(game_id)

    def reset(self) -> None:
        with self._lock:
            self._active.clear()
            self._recent.clear()


tracker = ProcessTracker()


def _parse_launch_args(raw_args: str) -> list[str]:
    if not raw_args.strip():
        return []
    try:
        parts = shlex.split(raw_args, posix=False)
    except ValueError as exc:
        raise LauncherError(f"Invalid launch arguments: {exc}") from exc
    return [p.strip('"') if len(p) >= 2 and p.startswith('"') and p.endswith('"') else p for p in parts]


def _resolve_backup_path(zip_path_str: str) -> Path:
    path = Path(zip_path_str)
    if path.is_absolute():
        return path
    return get_settings().backups_dir / path


def _enforce_backup_retention(db: Session, game_id: int, keep_limit: int) -> None:
    """Keep only the latest `keep_limit` backups per game, deleting older records and files."""
    if keep_limit <= 0:
        return
    backups = db.scalars(
        select(SaveBackup)
        .where(SaveBackup.game_id == game_id)
        .order_by(SaveBackup.created_at.desc(), SaveBackup.id.desc())
    ).all()
    for stale in backups[keep_limit:]:
        stale_file = _resolve_backup_path(stale.zip_path)
        stale_file.unlink(missing_ok=True)
        db.delete(stale)


def create_save_backup(
    db: Session,
    game: Game,
    prefix: str = "backup",
    *,
    enforce_retention: bool = True,
) -> SaveBackup:
    """Compress a game's save_folder_path into a timestamped .zip and enforce retention."""
    save_dir_str = (game.save_folder_path or "").strip()
    if not save_dir_str:
        raise BackupError("Save folder path is not configured for this game.")

    save_dir = Path(save_dir_str)
    if not save_dir.is_dir():
        raise BackupError(f"Save folder does not exist: {save_dir}")

    settings = ensure_data_dirs(get_settings())
    game_backup_dir = settings.backups_dir / game.slug
    game_backup_dir.mkdir(parents=True, exist_ok=True)

    stamp = utcnow().strftime("%Y%m%d_%H%M%S_%f")
    zip_filename = f"{prefix}_{stamp}.zip"
    zip_file = game_backup_dir / zip_filename

    with zipfile.ZipFile(zip_file, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for item in sorted(save_dir.rglob("*")):
            rel = item.relative_to(save_dir)
            if item.is_dir():
                if not any(item.iterdir()):
                    zf.writestr(f"{rel.as_posix()}/", b"")
            elif item.is_file():
                zf.write(item, arcname=rel.as_posix())

    rel_zip_path = f"{game.slug}/{zip_filename}"
    size_bytes = zip_file.stat().st_size

    record = SaveBackup(
        game_id=game.id,
        zip_path=rel_zip_path,
        file_size_bytes=size_bytes,
    )
    db.add(record)
    db.flush()

    if enforce_retention:
        _enforce_backup_retention(db, game.id, settings.max_save_backups)
    db.commit()
    db.refresh(record)
    return record


def restore_save_backup(db: Session, backup_id: int) -> tuple[SaveBackup, SaveBackup | None, str]:
    """Restore a .zip save snapshot after creating an automatic pre-restore safety backup."""
    backup = db.scalar(select(SaveBackup).where(SaveBackup.id == backup_id))
    if backup is None:
        raise BackupError("Backup snapshot not found.")

    game = db.scalar(select(Game).where(Game.id == backup.game_id))
    if game is None:
        raise BackupError("Associated game not found.")

    save_dir_str = (game.save_folder_path or "").strip()
    if not save_dir_str:
        raise BackupError("Save folder path is not configured for this game.")

    zip_file = _resolve_backup_path(backup.zip_path)
    if not zip_file.is_file():
        raise BackupError(f"Backup archive missing on disk: {zip_file}")

    save_dir = Path(save_dir_str)
    save_dir.mkdir(parents=True, exist_ok=True)
    resolved_save_dir = save_dir.resolve()

    with zipfile.ZipFile(zip_file, mode="r") as zf:
        corrupt = zf.testzip()
        if corrupt is not None:
            raise BackupError(f"Backup archive is corrupted at entry: {corrupt}")
        for member in zf.infolist():
            target = (resolved_save_dir / member.filename).resolve()
            if target != resolved_save_dir and resolved_save_dir not in target.parents:
                raise BackupError(f"Unsafe path in backup archive: {member.filename}")

    safety_backup: SaveBackup | None = None
    if any(save_dir.iterdir()):
        safety_backup = create_save_backup(db, game, prefix="pre_restore", enforce_retention=False)

    for existing in list(save_dir.iterdir()):
        if existing.is_dir():
            shutil.rmtree(existing)
        else:
            existing.unlink()

    with zipfile.ZipFile(zip_file, mode="r") as zf:
        zf.extractall(save_dir)

    _enforce_backup_retention(db, game.id, get_settings().max_save_backups)
    db.commit()

    return backup, safety_backup, str(save_dir)


def _resolve_windows_shortcut(lnk_path: Path) -> tuple[Path, list[str], Path | None]:
    """Resolve a Windows .lnk shortcut to (target_path, args, working_dir)."""
    if sys.platform != "win32":
        raise LauncherError(f"Shortcuts (.lnk) are only supported on Windows: {lnk_path}")

    ps_script = (
        "$sh = New-Object -ComObject WScript.Shell; "
        f"$sc = $sh.CreateShortcut('{str(lnk_path).replace(chr(39), chr(39)*2)}'); "
        "[PSCustomObject]@{ TargetPath=$sc.TargetPath; Arguments=$sc.Arguments; WorkingDirectory=$sc.WorkingDirectory } | ConvertTo-Json -Compress"
    )
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    res = subprocess.run(
        ["powershell", "-NoProfile", "-Command", ps_script],
        capture_output=True,
        text=True,
        timeout=8,
        startupinfo=si,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if res.returncode != 0 or not res.stdout.strip():
        raise LauncherError(f"Failed to read shortcut: {lnk_path}")

    data = json.loads(res.stdout.strip())
    target = Path(data.get("TargetPath") or "")
    if not target.is_file():
        raise LauncherError(f"Shortcut target not found: {target}")
    args = _parse_launch_args(data.get("Arguments") or "")
    wd_str = (data.get("WorkingDirectory") or "").strip()
    wd = Path(wd_str) if wd_str and Path(wd_str).is_dir() else None
    return target, args, wd


def _find_emulator_binary(kind: str) -> Path | None:
    """Locate local emulator or Java binaries on Windows."""
    home = Path.home()
    appdata = Path(os.getenv("APPDATA", ""))
    program_files = Path(os.getenv("ProgramFiles", r"C:\Program Files"))
    program_files_x86 = Path(os.getenv("ProgramFiles(x86)", r"C:\Program Files (x86)"))

    if kind == "mgba":
        env_path = os.getenv("SPACE_MGBA_PATH", "").strip()
        candidates = [
            Path(env_path) if env_path else None,
            program_files / "mGBA" / "mGBA.exe",
            program_files_x86 / "mGBA" / "mGBA.exe",
            Path(shutil.which("mGBA") or "") if shutil.which("mGBA") else None,
            Path(shutil.which("mgba-sdl") or "") if shutil.which("mgba-sdl") else None,
        ]
        for c in candidates:
            if c and c.is_file():
                return c
        return None

    if kind == "melonds":
        env_path = os.getenv("SPACE_MELONDS_PATH", "").strip()
        candidates: list[Path | None] = [
            Path(env_path) if env_path else None,
            Path(shutil.which("melonDS") or "") if shutil.which("melonDS") else None,
        ]
        for docs_root in (home / "OneDrive" / "Documents", home / "Documents", program_files, Path(r"C:\Games")):
            if docs_root.is_dir():
                for hit in docs_root.glob("melonDS*/melonDS.exe"):
                    candidates.append(hit)
                direct = docs_root / "melonDS.exe"
                if direct.is_file():
                    candidates.append(direct)
        for c in candidates:
            if c and c.is_file():
                return c
        return None

    if kind == "dolphin":
        env_path = os.getenv("SPACE_DOLPHIN_PATH", "").strip()
        candidates = [
            Path(env_path) if env_path else None,
            Path(r"C:\Dolphin-x64\Dolphin.exe"),
            program_files / "Dolphin" / "Dolphin.exe",
            Path(shutil.which("Dolphin") or "") if shutil.which("Dolphin") else None,
        ]
        desktop_lnk = home / "Desktop" / "Dolphin.lnk"
        if desktop_lnk.is_file():
            try:
                tgt, _, _ = _resolve_windows_shortcut(desktop_lnk)
                candidates.append(tgt)
            except Exception:
                pass
        for c in candidates:
            if c and c.is_file():
                return c
        return None

    if kind == "java":
        env_path = os.getenv("SPACE_JAVA_PATH", "").strip()
        java_home = os.getenv("JAVA_HOME", "").strip()
        candidates = [
            Path(env_path) if env_path else None,
            appdata / "sklauncher" / "jre" / "bin" / "javaw.exe",
            Path(java_home) / "bin" / "javaw.exe" if java_home else None,
            Path(shutil.which("javaw") or "") if shutil.which("javaw") else None,
            Path(shutil.which("java") or "") if shutil.which("java") else None,
        ]
        for c in candidates:
            if c and c.is_file():
                return c
        return None

    return None


def _inspect_zip_rom(zip_path: Path) -> tuple[str | None, Path]:
    """Inspect a zipped ROM to identify its ROM extension and extract Dolphin ISOs if needed."""
    try:
        with zipfile.ZipFile(zip_path, mode="r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                ext = Path(info.filename).suffix.lower()
                if ext in GBA_EXTS | NDS_EXTS:
                    # Keep passing .zip directly to mGBA/melonDS so existing .sav files in zip_path.parent load.
                    return ext, zip_path
                if ext in DOLPHIN_EXTS:
                    cache_dir = ensure_data_dirs(get_settings()).data_dir / "cache" / "roms"
                    cache_dir.mkdir(parents=True, exist_ok=True)
                    dest = cache_dir / Path(info.filename).name
                    if not dest.is_file() or dest.stat().st_size != info.file_size:
                        with zf.open(info, "r") as src, open(dest, "wb") as out:
                            shutil.copyfileobj(src, out)
                    return ext, dest
    except zipfile.BadZipFile:
        return None, zip_path
    return None, zip_path


def _resolve_target_path(raw_path: str) -> Path:
    """Resolve exact file path, missing extension, folder ROM, or SKlauncher shortcut fallback."""
    path = Path(raw_path.strip())
    if path.is_file():
        return path

    # Handle missing file extension (e.g. "Pokemon - Emerald Version (USA, Europe)")
    if not path.is_dir():
        for ext in (".exe", ".lnk", ".jar", ".gba", ".nds", ".gbc", ".gb", ".zip", ".bat", ".cmd"):
            candidate = Path(f"{path}{ext}")
            if candidate.is_file():
                return candidate

        # Fallback for SKlauncher.jar stored under C:\Games\Launchers\SKlauncher\
        if path.name.lower() == "sklauncher.jar":
            sibling_lnk = path.parent / "SKlauncher.lnk"
            if sibling_lnk.is_file():
                return sibling_lnk
            appdata_jar = Path(os.getenv("APPDATA", "")) / "sklauncher" / "SKlauncher.jar"
            if appdata_jar.is_file():
                return appdata_jar

        raise LauncherError(f"Executable or ROM not found: {path}")

    # If a folder was provided, check for a launcher or ROM inside
    for ext_glob in ("*.gba", "*.nds", "*.gbc", "*.gb", "*.lnk", "*.jar"):
        matches = sorted(path.glob(ext_glob))
        if matches:
            return matches[0]
    exes = [p for p in sorted(path.glob("*.exe")) if not p.name.lower().startswith("unins")]
    if exes:
        return exes[0]
    zips = sorted(path.glob("*.zip"))
    if zips:
        return zips[0]

    raise LauncherError(f"No launchable executable or ROM found inside: {path}")


def _resolve_launch_command(raw_path: str, raw_args: str) -> tuple[list[str], Path, Path, bool]:
    """Resolve an executable, shortcut, .jar, or emulator ROM into (cmd, cwd, watch_dir, track_java)."""
    target = _resolve_target_path(raw_path)
    user_args = _parse_launch_args(raw_args)
    ext = target.suffix.lower()

    if ext == ".lnk":
        lnk_target, lnk_args, lnk_wd = _resolve_windows_shortcut(target)
        cmd = [str(lnk_target), *lnk_args, *user_args]
        cwd = lnk_wd or lnk_target.parent
        track_java = lnk_target.name.lower() in {"java.exe", "javaw.exe"}
        return cmd, cwd, lnk_target.parent, track_java

    if ext == ".jar":
        java_bin = _find_emulator_binary("java")
        if java_bin is None:
            raise LauncherError("Java runtime (javaw.exe) not found to launch .jar file.")
        cmd = [str(java_bin), "-Xmx512M", "-jar", str(target), *user_args]
        return cmd, target.parent, target.parent, True

    if ext in {".bat", ".cmd"}:
        cmd = ["cmd.exe", "/c", str(target), *user_args]
        return cmd, target.parent, target.parent, False

    if ext == ".zip":
        rom_ext, rom_file = _inspect_zip_rom(target)
        if rom_ext is None:
            raise LauncherError(f"Archive does not contain a supported ROM (.gba/.nds/.iso): {target.name}")
        ext = rom_ext
        target = rom_file

    if ext in GBA_EXTS:
        mgba = _find_emulator_binary("mgba")
        if mgba is None:
            raise LauncherError("mGBA emulator not found (expected C:\\Program Files\\mGBA\\mGBA.exe).")
        cmd = [str(mgba), *user_args, str(target)]
        return cmd, mgba.parent, mgba.parent, False

    if ext in NDS_EXTS:
        melonds = _find_emulator_binary("melonds")
        if melonds is None:
            raise LauncherError("melonDS emulator not found for Nintendo DS (.nds) ROM.")
        cmd = [str(melonds), *user_args, str(target)]
        return cmd, melonds.parent, melonds.parent, False

    if ext in DOLPHIN_EXTS:
        dolphin = _find_emulator_binary("dolphin")
        if dolphin is None:
            raise LauncherError("Dolphin emulator not found.")
        cmd = [str(dolphin), "-b", "-e", str(target), *user_args]
        return cmd, dolphin.parent, dolphin.parent, False

    return [str(target), *user_args], target.parent, target.parent, False


def _windows_popen_kwargs() -> dict[str, object]:
    """Ensure GUI apps launched on Windows never inherit SW_HIDE from a background backend."""
    if sys.platform != "win32":
        return {}
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 1  # SW_SHOWNORMAL
    return {
        "startupinfo": si,
        "creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_DEFAULT_ERROR_MODE,
    }


def _bring_process_windows_to_front(pids: set[int], revealed_hwnds: set[int]) -> None:
    """On Windows, ensure newly created game/emulator windows are unhidden and focused."""
    if sys.platform != "win32" or not pids:
        return

    try:
        user32 = ctypes.windll.user32

        class RECT(ctypes.Structure):
            _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]

        WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        matches: list[int] = []

        def callback(hwnd: int, _lparam: int) -> bool:
            if hwnd in revealed_hwnds:
                return True
            if not user32.IsWindowVisible(hwnd):
                return True
            proc_id = ctypes.c_ulong()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(proc_id))
            if proc_id.value not in pids:
                return True
            if user32.GetWindow(hwnd, 4):  # GW_OWNER -> skip owned helper windows
                return True
            rect = RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                w = rect.right - rect.left
                h = rect.bottom - rect.top
                title_len = user32.GetWindowTextLengthW(hwnd)
                if title_len > 0 and w >= 160 and h >= 100:
                    matches.append(hwnd)
            return True

        user32.EnumWindows(WNDENUMPROC(callback), 0)
        for hwnd in matches:
            revealed_hwnds.add(hwnd)
            if user32.IsIconic(hwnd):
                user32.ShowWindowAsync(hwnd, 9)  # SW_RESTORE
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
    except Exception:
        pass


def _is_alive(pid: int, create_time: float | None) -> bool:
    try:
        proc = psutil.Process(pid)
        if not proc.is_running() or proc.status() == psutil.STATUS_ZOMBIE:
            return False
        if create_time is not None and abs(proc.create_time() - create_time) > 1.0:
            return False
        return True
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return False


def _monitor_process_tree(
    *,
    game_id: int,
    title: str,
    root_pid: int,
    game_dir: Path,
    started_at: datetime,
    launch_epoch: float,
    track_java_handoff: bool = False,
    poll_interval: float = 1.0,
) -> None:
    """Wait for the launched process and any child/repack/Java handoff processes to exit."""
    tracked: dict[int, float] = {}
    try:
        root_proc = psutil.Process(root_pid)
        tracked[root_pid] = root_proc.create_time()
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        tracked[root_pid] = launch_epoch

    resolved_game_dir = str(game_dir.resolve()).lower()
    grace_window = 30.0 if track_java_handoff else 14.0
    grace_deadline = launch_epoch + grace_window
    window_reveal_deadline = launch_epoch + 20.0
    revealed_hwnds: set[int] = set()

    try:
        while True:
            alive_pids: dict[int, float] = {}

            for pid, ctime in list(tracked.items()):
                if not _is_alive(pid, ctime):
                    continue
                alive_pids[pid] = ctime
                try:
                    proc = psutil.Process(pid)
                    for child in proc.children(recursive=True):
                        if child.pid not in alive_pids:
                            try:
                                alive_pids[child.pid] = child.create_time()
                            except (psutil.NoSuchProcess, psutil.AccessDenied):
                                pass
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    pass

            now_epoch = time.time()
            if not alive_pids and now_epoch <= grace_deadline:
                for proc in psutil.process_iter(["pid", "name", "exe", "create_time"]):
                    try:
                        p_pid = proc.info["pid"]
                        p_exe = proc.info.get("exe")
                        p_name = (proc.info.get("name") or "").lower()
                        p_ctime = proc.info.get("create_time")
                        if not p_exe or p_ctime is None or p_pid in alive_pids:
                            continue
                        if p_ctime < launch_epoch - 1.0:
                            continue
                        exe_resolved = str(Path(p_exe).resolve()).lower()
                        if exe_resolved.startswith(resolved_game_dir) or (
                            track_java_handoff and p_name in {"javaw.exe", "java.exe"}
                        ):
                            alive_pids[p_pid] = p_ctime
                    except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
                        continue

            tracked = alive_pids
            tracker.update_tracked_pids(game_id, set(tracked.keys()))

            if tracked and now_epoch <= window_reveal_deadline:
                _bring_process_windows_to_front(set(tracked.keys()), revealed_hwnds)

            if not tracked:
                break

            time.sleep(poll_interval)
    finally:
        ended_at = utcnow()
        duration_seconds = max(0, int((ended_at - started_at).total_seconds()))
        backup_id: int | None = None
        backup_error: str | None = None

        db = db_mod.SessionLocal()
        try:
            game = db.scalar(select(Game).where(Game.id == game_id))
            if game is not None:
                session_row = PlaySession(
                    game_id=game.id,
                    started_at=started_at,
                    ended_at=ended_at,
                    duration_seconds=duration_seconds,
                )
                db.add(session_row)
                game.total_playtime_seconds += duration_seconds
                game.last_played_at = ended_at
                db.commit()

                if (game.save_folder_path or "").strip() and Path(game.save_folder_path).is_dir():
                    try:
                        backup = create_save_backup(db, game, prefix="auto")
                        backup_id = backup.id
                    except Exception as exc:
                        backup_error = str(exc)
                        logger.warning("Auto-backup failed for game %s: %s", game.title, exc)
        except Exception:
            db.rollback()
            logger.exception("Failed recording play session for game_id=%s", game_id)
        finally:
            db.close()

        tracker.complete(
            CompletedLaunchEvent(
                game_id=game_id,
                title=title,
                started_at=started_at,
                ended_at=ended_at,
                duration_seconds=duration_seconds,
                backup_id=backup_id,
                backup_error=backup_error,
            )
        )


def _spawn_detached_eco_watcher(
    *,
    game: Game,
    root_pid: int,
    watch_dir: Path,
    started_at: datetime,
    launch_epoch: float,
    track_java: bool,
    relaunch_exe: str | None,
    relaunch_cwd: str | None,
) -> None:
    """Spawn standalone stdlib eco_watcher.py detached from uvicorn/Tauri job objects."""
    settings = ensure_data_dirs(get_settings())
    job_file = settings.data_dir / f"eco_job_{game.id}_{int(launch_epoch * 1000)}.json"
    pending_file = settings.data_dir / "last_eco_session.json"

    relaunch_cmd = [relaunch_exe] if relaunch_exe and Path(relaunch_exe).is_file() else []
    job_payload = {
        "game_id": game.id,
        "title": game.title,
        "slug": game.slug,
        "root_pid": root_pid,
        "game_dir": str(watch_dir),
        "launch_epoch": launch_epoch,
        "started_at_iso": started_at.isoformat(),
        "track_java_handoff": track_java,
        "db_path": str(settings.db_path),
        "backups_dir": str(settings.backups_dir),
        "max_save_backups": settings.max_save_backups,
        "save_folder_path": (game.save_folder_path or "").strip(),
        "pending_event_path": str(pending_file),
        "relaunch_cmd": relaunch_cmd,
        "relaunch_cwd": relaunch_cwd,
    }
    job_file.write_text(json.dumps(job_payload), encoding="utf-8")

    watcher_script = Path(__file__).resolve().with_name("eco_watcher.py")
    pythonw_bin = Path(sys.executable).with_name("pythonw.exe")
    watcher_python = str(pythonw_bin) if pythonw_bin.is_file() else sys.executable
    cmd = [watcher_python, str(watcher_script), "--job", str(job_file)]

    if sys.platform == "win32":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        base_flags = (
            subprocess.CREATE_NEW_PROCESS_GROUP
            | getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
            | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        )
        breakaway_flags = base_flags | getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0x01000000)
        try:
            subprocess.Popen(
                cmd,
                cwd=str(settings.data_dir.parent),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                startupinfo=si,
                creationflags=breakaway_flags,
            )
            return
        except OSError:
            subprocess.Popen(
                cmd,
                cwd=str(settings.data_dir.parent),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                startupinfo=si,
                creationflags=base_flags,
            )
            return

    subprocess.Popen(
        cmd,
        cwd=str(settings.data_dir.parent),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )


def launch_game(
    db: Session,
    game_id: int,
    poll_interval: float = 1.0,
    *,
    eco_teardown: bool = False,
    relaunch_exe: str | None = None,
    relaunch_cwd: str | None = None,
) -> ActiveLaunch:
    """Spawn a game (.exe, .lnk, .jar, or emulator ROM) and track its process tree."""
    game = db.scalar(select(Game).where(Game.id == game_id))
    if game is None:
        raise LauncherError("Game not found.")
    if game.install_status != "installed":
        raise LauncherError(f"Game '{game.title}' is marked as archived and cannot be launched.")

    raw_exe = (game.exe_path or "").strip()
    if raw_exe.lower().startswith(("steam://", "com.epicgames.launcher://")):
        started_at = utcnow()
        try:
            if sys.platform == "win32":
                os.startfile(raw_exe)  # noqa: S606
            else:
                import webbrowser

                webbrowser.open(raw_exe)
        except OSError as exc:
            raise LauncherError(f"Failed to open store URI: {exc}") from exc
        return ActiveLaunch(
            game_id=game.id,
            title=game.title,
            pid=0,
            started_at=started_at,
            launch_mode="minimize",
            teardown=False,
        )

    if tracker.get_active(game.id) is not None:
        raise GameAlreadyRunningError(f"Game '{game.title}' is already running.")

    effective_mode = resolve_effective_launch_mode(game)
    should_teardown = effective_mode == "eco" and eco_teardown

    cmd, cwd, watch_dir, track_java = _resolve_launch_command(game.exe_path, game.launch_args)
    started_at = utcnow()
    launch_epoch = time.time()

    try:
        proc = subprocess.Popen(cmd, cwd=str(cwd), **_windows_popen_kwargs())
    except OSError as exc:
        raise LauncherError(f"Failed to start executable: {exc}") from exc

    active = ActiveLaunch(
        game_id=game.id,
        title=game.title,
        pid=proc.pid,
        started_at=started_at,
        launch_mode=effective_mode,
        teardown=should_teardown,
    )

    if should_teardown:
        _spawn_detached_eco_watcher(
            game=game,
            root_pid=proc.pid,
            watch_dir=watch_dir,
            started_at=started_at,
            launch_epoch=launch_epoch,
            track_java=track_java,
            relaunch_exe=relaunch_exe,
            relaunch_cwd=relaunch_cwd,
        )
        return active

    tracker.register(active)

    watcher = threading.Thread(
        target=_monitor_process_tree,
        kwargs={
            "game_id": game.id,
            "title": game.title,
            "root_pid": proc.pid,
            "game_dir": watch_dir,
            "started_at": started_at,
            "launch_epoch": launch_epoch,
            "track_java_handoff": track_java,
            "poll_interval": poll_interval,
        },
        name=f"space-watcher-{game.id}",
        daemon=True,
    )
    watcher.start()
    return active


def stop_game(db: Session, game_id: int) -> list[int]:
    """Terminate all tracked processes for a currently running game."""
    game = db.scalar(select(Game).where(Game.id == game_id))
    if game is None:
        raise LauncherError("Game not found.")

    active = tracker.get_active(game_id)
    if active is None:
        raise LauncherError(f"Game '{game.title}' is not currently running.")

    pids = tracker.get_tracked_pids(game_id)
    targets: dict[int, psutil.Process] = {}

    for pid in pids:
        try:
            proc = psutil.Process(pid)
            targets[pid] = proc
            for child in proc.children(recursive=True):
                targets[child.pid] = child
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue

    stopped_pids: list[int] = []
    for pid, proc in targets.items():
        try:
            proc.terminate()
            stopped_pids.append(pid)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue

    _gone, alive = psutil.wait_procs(list(targets.values()), timeout=1.5)
    for proc in alive:
        try:
            proc.kill()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass

        # Windows taskkill /F /T fallback if a protected game process ignores psutil kill
        if sys.platform == "win32":
            try:
                si = subprocess.STARTUPINFO()
                si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                si.wShowWindow = 0
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    capture_output=True,
                    timeout=4,
                    startupinfo=si,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except Exception:
                pass

    return stopped_pids
