"""Standalone stdlib-only Zero-VRAM game watcher.

Runs detached after Space tears down Tauri WebView2 + FastAPI so heavy games
keep 100% of VRAM and system RAM. Uses ~10 MB RSS and 0 MB VRAM while waiting,
then logs the session, zips save backups directly via sqlite3/zipfile, and
relaunches Space when the game exits.
"""

from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import json
import sqlite3
import subprocess
import sys
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path

TH32CS_SNAPPROCESS = 0x00000002
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
SYNCHRONIZE = 0x00100000
WAIT_TIMEOUT = 0x00000102
INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


if sys.platform == "win32":
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32 = ctypes.WinDLL("user32", use_last_error=True)

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    class RECT(ctypes.Structure):
        _fields_ = [
            ("left", ctypes.c_long),
            ("top", ctypes.c_long),
            ("right", ctypes.c_long),
            ("bottom", ctypes.c_long),
        ]

    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel32.GetProcessTimes.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(wintypes.FILETIME),
        ctypes.POINTER(wintypes.FILETIME),
        ctypes.POINTER(wintypes.FILETIME),
        ctypes.POINTER(wintypes.FILETIME),
    ]
    kernel32.GetProcessTimes.restype = wintypes.BOOL
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL


def _query_process_create_time(pid: int) -> float | None:
    """Return process creation epoch seconds on Windows via GetProcessTimes."""
    if sys.platform != "win32":
        return None
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return None
    try:
        ct = wintypes.FILETIME()
        et = wintypes.FILETIME()
        kt = wintypes.FILETIME()
        ut = wintypes.FILETIME()
        if kernel32.GetProcessTimes(h, ctypes.byref(ct), ctypes.byref(et), ctypes.byref(kt), ctypes.byref(ut)):
            ft = (ct.dwHighDateTime << 32) | ct.dwLowDateTime
            # Convert Windows FILETIME (100ns intervals since 1601-01-01) to Unix epoch
            return (ft - 116444736000000000) / 10_000_000.0
        return None
    finally:
        kernel32.CloseHandle(h)


def _query_exe_path(pid: int) -> str:
    if sys.platform != "win32":
        return ""
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return ""
    try:
        size = wintypes.DWORD(520)
        buf = ctypes.create_unicode_buffer(520)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return buf.value
        return ""
    finally:
        kernel32.CloseHandle(h)


def _snapshot_processes() -> list[tuple[int, int, str]]:
    """Return list of (pid, parent_pid, exe_name_lower) using Win32 Toolhelp32."""
    if sys.platform != "win32":
        return []
    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap == INVALID_HANDLE_VALUE or not snap:
        return []
    rows: list[tuple[int, int, str]] = []
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        ok = kernel32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            rows.append((int(entry.th32ProcessID), int(entry.th32ParentProcessID), entry.szExeFile.lower()))
            ok = kernel32.Process32NextW(snap, ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(snap)
    return rows


def _reveal_windows(pids: set[int], revealed_hwnds: set[int]) -> None:
    if sys.platform != "win32" or not pids:
        return
    try:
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
            if user32.GetWindow(hwnd, 4):  # GW_OWNER
                return True
            rect = RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                w = rect.right - rect.left
                h = rect.bottom - rect.top
                if user32.GetWindowTextLengthW(hwnd) > 0 and w >= 160 and h >= 100:
                    matches.append(hwnd)
            return True

        user32.EnumWindows(WNDENUMPROC(callback), 0)
        for hwnd in matches:
            revealed_hwnds.add(hwnd)
            if user32.IsIconic(hwnd):
                user32.ShowWindowAsync(hwnd, 9)
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
    except Exception:
        pass


def _wait_step(pid: int | None, timeout_ms: int = 1000) -> None:
    if sys.platform == "win32" and pid:
        h = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
        if h:
            try:
                kernel32.WaitForSingleObject(h, timeout_ms)
                return
            finally:
                kernel32.CloseHandle(h)
    time.sleep(timeout_ms / 1000.0)


def _watch_windows_tree(
    *,
    root_pid: int,
    game_dir: str,
    launch_epoch: float,
    track_java_handoff: bool,
    poll_ms: int = 1000,
) -> None:
    resolved_dir = str(Path(game_dir).resolve()).lower()
    grace_deadline = launch_epoch + (30.0 if track_java_handoff else 14.0)
    reveal_deadline = launch_epoch + 20.0
    tracked: set[int] = {root_pid}
    revealed_hwnds: set[int] = set()

    while True:
        procs = _snapshot_processes()
        pid_set = {p[0] for p in procs}
        alive = {pid for pid in tracked if pid in pid_set}

        # Expand recursive children of currently tracked PIDs
        changed = True
        while changed and alive:
            changed = False
            for pid, ppid, _name in procs:
                if ppid in alive and pid not in alive:
                    alive.add(pid)
                    changed = True

        now = time.time()
        if not alive and now <= grace_deadline:
            for pid, _ppid, name in procs:
                if pid in alive:
                    continue
                ctime = _query_process_create_time(pid)
                if ctime is not None and ctime < launch_epoch - 1.0:
                    continue
                exe_path = _query_exe_path(pid).lower()
                if exe_path and (
                    exe_path.startswith(resolved_dir)
                    or (track_java_handoff and name in {"javaw.exe", "java.exe"})
                ):
                    alive.add(pid)

        tracked = alive
        if not tracked:
            break

        if now <= reveal_deadline:
            _reveal_windows(tracked, revealed_hwnds)

        primary = root_pid if root_pid in tracked else next(iter(tracked))
        _wait_step(primary, poll_ms)


def _create_backup_sqlite(
    conn: sqlite3.Connection,
    *,
    game_id: int,
    slug: str,
    save_dir: Path,
    backups_dir: Path,
    max_backups: int,
) -> int | None:
    if not save_dir.is_dir():
        return None

    game_backup_dir = backups_dir / slug
    game_backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = utcnow().strftime("%Y%m%d_%H%M%S_%f")
    zip_name = f"auto_{stamp}.zip"
    zip_file = game_backup_dir / zip_name

    with zipfile.ZipFile(zip_file, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for item in sorted(save_dir.rglob("*")):
            rel = item.relative_to(save_dir)
            if item.is_dir():
                if not any(item.iterdir()):
                    zf.writestr(f"{rel.as_posix()}/", b"")
            elif item.is_file():
                zf.write(item, arcname=rel.as_posix())

    rel_zip = f"{slug}/{zip_name}"
    size_bytes = zip_file.stat().st_size
    created_iso = utcnow().strftime("%Y-%m-%d %H:%M:%S.%f")

    cur = conn.execute(
        "INSERT INTO save_backups (game_id, zip_path, file_size_bytes, created_at) VALUES (?, ?, ?, ?)",
        (game_id, rel_zip, size_bytes, created_iso),
    )
    backup_id = cur.lastrowid

    if max_backups > 0:
        rows = conn.execute(
            "SELECT id, zip_path FROM save_backups WHERE game_id = ? ORDER BY created_at DESC, id DESC",
            (game_id,),
        ).fetchall()
        for stale_id, stale_zip in rows[max_backups:]:
            stale_path = Path(stale_zip) if Path(stale_zip).is_absolute() else backups_dir / stale_zip
            stale_path.unlink(missing_ok=True)
            conn.execute("DELETE FROM save_backups WHERE id = ?", (stale_id,))

    return int(backup_id) if backup_id is not None else None


def run_job(job: dict) -> None:
    root_pid = int(job["root_pid"])
    started_at = datetime.fromisoformat(job["started_at_iso"])

    _watch_windows_tree(
        root_pid=root_pid,
        game_dir=job["game_dir"],
        launch_epoch=float(job["launch_epoch"]),
        track_java_handoff=bool(job.get("track_java_handoff", False)),
        poll_ms=int(job.get("poll_ms", 1000)),
    )

    ended_at = utcnow()
    duration_seconds = max(0, int((ended_at - started_at).total_seconds()))
    backup_id: int | None = None
    backup_error: str | None = None

    started_db = started_at.strftime("%Y-%m-%d %H:%M:%S.%f")
    ended_db = ended_at.strftime("%Y-%m-%d %H:%M:%S.%f")

    conn = sqlite3.connect(job["db_path"])
    try:
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute(
            "INSERT INTO play_sessions (game_id, started_at, ended_at, duration_seconds) VALUES (?, ?, ?, ?)",
            (int(job["game_id"]), started_db, ended_db, duration_seconds),
        )
        conn.execute(
            "UPDATE games SET total_playtime_seconds = total_playtime_seconds + ?, last_played_at = ? WHERE id = ?",
            (duration_seconds, ended_db, int(job["game_id"])),
        )

        save_folder = (job.get("save_folder_path") or "").strip()
        if save_folder and Path(save_folder).is_dir():
            try:
                backup_id = _create_backup_sqlite(
                    conn,
                    game_id=int(job["game_id"]),
                    slug=job["slug"],
                    save_dir=Path(save_folder),
                    backups_dir=Path(job["backups_dir"]),
                    max_backups=int(job.get("max_save_backups", 10)),
                )
            except Exception as exc:
                backup_error = str(exc)

        conn.commit()
    finally:
        conn.close()

    pending_path = Path(job["pending_event_path"])
    pending_path.parent.mkdir(parents=True, exist_ok=True)
    pending_path.write_text(
        json.dumps(
            {
                "game_id": int(job["game_id"]),
                "title": job["title"],
                "started_at": started_at.isoformat(),
                "ended_at": ended_at.isoformat(),
                "duration_seconds": duration_seconds,
                "backup_id": backup_id,
                "backup_error": backup_error,
            }
        ),
        encoding="utf-8",
    )

    relaunch_cmd = job.get("relaunch_cmd") or []
    relaunch_cwd = job.get("relaunch_cwd") or None
    if relaunch_cmd and Path(relaunch_cmd[0]).is_file():
        kwargs: dict = {}
        if sys.platform == "win32":
            si = subprocess.STARTUPINFO()
            si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            si.wShowWindow = 1
            kwargs["startupinfo"] = si
            kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        subprocess.Popen(relaunch_cmd, cwd=relaunch_cwd, **kwargs)


def main() -> None:
    parser = argparse.ArgumentParser(description="Space Zero-VRAM Eco Watcher")
    parser.add_argument("--job", required=True, help="Path to JSON watcher job file")
    args = parser.parse_args()

    job_path = Path(args.job)
    job = json.loads(job_path.read_text(encoding="utf-8"))
    try:
        job_path.unlink(missing_ok=True)
    except OSError:
        pass

    run_job(job)


if __name__ == "__main__":
    main()
