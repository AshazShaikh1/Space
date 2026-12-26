"""FitGirl repack & Windows game save-folder discovery + Games/GameDownload scanner."""

from __future__ import annotations

import os
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path

from backend.config import get_downloads_dirs, get_games_dirs, get_settings


@dataclass
class SaveDetectionResult:
    """Result from scanning a game's install directory and Windows save paths."""

    app_id: str | None
    emulator: str | None
    detected_save_path: str | None
    candidates: list[dict[str, str]]


def _normalize_name(text: str) -> str:
    """Strip common repack suffixes and non-alphanumerics for fuzzy folder matching."""
    cleaned = re.sub(r"\[.*?\]|\(.*?\)", "", text)
    cleaned = re.sub(r"\b(fitgirl|repack|ultimate edition|definitive edition|goty|dx11|dx12)\b", "", cleaned, flags=re.I)
    return re.sub(r"[^a-z0-9]", "", cleaned.lower())


def _extract_ini_value(content: str, pattern: str) -> str | None:
    match = re.search(pattern, content, flags=re.IGNORECASE | re.MULTILINE)
    return match.group(1).strip().strip('"').strip("'") if match else None


def _inspect_game_dir(game_dir: Path) -> tuple[str | None, str | None, list[Path]]:
    """Inspect .ini / .txt emulator configs inside a game directory for AppId and save hints."""
    app_id: str | None = None
    emulator: str | None = None
    explicit_paths: list[Path] = []

    if not game_dir.exists() or not game_dir.is_dir():
        return None, None, []

    # Check common Steam emulator config files in root and steam_settings / steam_configs
    config_candidates = [
        game_dir / "steam_emu.ini",
        game_dir / "codex.ini",
        game_dir / "rune.ini",
        game_dir / "tenoke.ini",
        game_dir / "flt.ini",
        game_dir / "steam_appid.txt",
        game_dir / "steam_settings" / "steam_appid.txt",
        game_dir / "steam_configs" / "steam_appid.txt",
    ]

    for cfg in config_candidates:
        if not cfg.is_file():
            continue
        text = cfg.read_text(encoding="utf-8", errors="ignore")

        if cfg.name == "steam_appid.txt":
            stripped = text.strip()
            if stripped.isdigit() and not app_id:
                app_id = stripped
            continue

        if not app_id:
            found_id = _extract_ini_value(text, r"^\s*AppId\s*=\s*(\d+)")
            if found_id:
                app_id = found_id

        # Detect emulator brand from filename or header comment
        lower_text = text.lower()
        if not emulator:
            if "rune" in cfg.name.lower() or "steam\\rune" in lower_text:
                emulator = "RUNE"
            elif "codex" in cfg.name.lower() or "steam\\codex" in lower_text or (game_dir / "steam_api64.cdx").exists():
                emulator = "CODEX"
            elif "tenoke" in cfg.name.lower() or "tenoke" in lower_text:
                emulator = "TENOKE"
            elif "goldberg" in lower_text or (game_dir / "steam_settings").is_dir():
                emulator = "Goldberg"

        # Parse explicit Windows path comments like:
        # "### Game data is stored at %SystemDrive%\Users\Public\Documents\Steam\CODEX\870780"
        for raw_path in re.findall(r"(?:%SystemDrive%|[A-Z]:)[\\/](?:Users|ProgramData)[^\r\n\"']+", text, flags=re.IGNORECASE):
            expanded = os.path.expandvars(raw_path.replace("%SystemDrive%", os.getenv("SystemDrive", "C:")))
            explicit_paths.append(Path(expanded))

    if not emulator:
        if (game_dir / "steam_api64.cdx").exists() or (game_dir / "steam_api.cdx").exists():
            emulator = "CODEX"
        elif (game_dir / "steam_settings").is_dir():
            emulator = "Goldberg"

    return app_id, emulator, explicit_paths


def detect_save_folder(exe_path: str | None = None, title: str | None = None) -> SaveDetectionResult:
    """Detect likely FitGirl / Windows / emulator save directories for a game."""
    candidates: list[dict[str, str]] = []
    seen: set[str] = set()

    def add_candidate(path: Path, source: str) -> None:
        resolved = str(path)
        key = resolved.lower()
        if key in seen or not path.exists() or not path.is_dir():
            return
        seen.add(key)
        candidates.append({"path": resolved, "source": source})

    app_id: str | None = None
    emulator: str | None = None
    explicit_paths: list[Path] = []

    if exe_path:
        exe = Path(exe_path)
        game_dir = (
            exe.parent
            if exe.suffix.lower()
            in {".exe", ".bat", ".cmd", ".lnk", ".jar", ".gba", ".gb", ".gbc", ".nds", ".iso", ".gcz", ".rvz", ".nsp", ".zip"}
            or exe.is_file()
            else exe
        )
        app_id, emulator, explicit_paths = _inspect_game_dir(game_dir)

        # Also check one level up in case exe is inside Binaries/Win64/
        if not app_id and game_dir.parent.exists():
            parent_app_id, parent_emu, parent_explicit = _inspect_game_dir(game_dir.parent)
            app_id = app_id or parent_app_id
            emulator = emulator or parent_emu
            explicit_paths.extend(parent_explicit)

        for p in explicit_paths:
            add_candidate(p, f"{emulator or 'Emulator'} Config")

        # Portable / in-folder saves (common for emulators like GBA/NDS or TENOKE/FLT)
        for sub in ("saves", "Saves", "Saved", "save", "UserData"):
            add_candidate(game_dir / sub, "Game Folder")

        # If emulator save files (.sav, .sa2, .dsv, .srm) live alongside the ROM, treat game_dir as save folder
        try:
            if game_dir.is_dir() and any(
                p.is_file() and p.suffix.lower() in {".sav", ".sa2", ".dsv", ".srm"}
                for p in game_dir.iterdir()
            ):
                add_candidate(game_dir, "Emulator Save Folder")
        except OSError:
            pass

        # Minecraft / SKlauncher saves
        if "sklauncher" in str(exe).lower() or "minecraft" in (title or "").lower():
            mc_saves = Path(os.getenv("APPDATA", "")) / ".minecraft" / "saves"
            add_candidate(mc_saves, "Minecraft Saves")

    public_docs = Path(os.getenv("PUBLIC", r"C:\Users\Public")) / "Documents"
    appdata = Path(os.getenv("APPDATA", ""))
    local_appdata = Path(os.getenv("LOCALAPPDATA", ""))
    user_docs = Path.home() / "Documents"
    saved_games = Path.home() / "Saved Games"

    if app_id:
        emu_roots = [
            (public_docs / "Steam" / "CODEX" / app_id, "CODEX (Public Docs)"),
            (public_docs / "Steam" / "RUNE" / app_id, "RUNE (Public Docs)"),
            (appdata / "Goldberg SteamEmu Saves" / app_id, "Goldberg SteamEmu"),
            (appdata / "GSE Saves" / app_id, "GSE Saves"),
            (appdata / "Steam" / "CODEX" / app_id, "CODEX (AppData)"),
            (public_docs / "EMPRESS" / app_id, "EMPRESS"),
            (appdata / "EMPRESS" / app_id, "EMPRESS (AppData)"),
            (appdata / "Goldberg UplayEmu Saves" / app_id, "Goldberg UplayEmu"),
        ]
        for path, source in emu_roots:
            add_candidate(path, source)

    # Fuzzy title matching across standard Windows save locations
    search_title = title or (Path(exe_path).parent.name if exe_path else "")
    norm_title = _normalize_name(search_title)
    if len(norm_title) >= 3:
        for base, label in (
            (saved_games, "Saved Games"),
            (user_docs, "Documents"),
            (local_appdata, "AppData\\Local"),
            (appdata, "AppData\\Roaming"),
        ):
            if not base.is_dir():
                continue
            try:
                for entry in base.iterdir():
                    if not entry.is_dir():
                        continue
                    entry_norm = _normalize_name(entry.name)
                    if entry_norm and (norm_title in entry_norm or entry_norm in norm_title):
                        add_candidate(entry, label)
            except OSError:
                continue

    return SaveDetectionResult(
        app_id=app_id,
        emulator=emulator,
        detected_save_path=candidates[0]["path"] if candidates else None,
        candidates=candidates,
    )


IGNORE_EXE_NAMES = {
    "quicksfv.exe",
    "dxwebsetup.exe",
    "vc_redist.x64.exe",
    "vc_redist.x86.exe",
    "vcredist_x64.exe",
    "vcredist_x86.exe",
    "dxsetup.exe",
}
IGNORE_PATH_TOKENS = (
    "shiny",
    "copy",
    "bios",
    "pokerando",
    "uninstall",
    "backup",
    "_redist",
    "easyanticheat",
    "minecraftserver",
    "unitycrashhandler",
    "ue4prereq",
    "crashreport",
)


def _is_valid_game_exe(exe: Path) -> bool:
    name = exe.name.lower()
    if exe.suffix.lower() != ".exe":
        return False
    if name.startswith("unins") or name in IGNORE_EXE_NAMES:
        return False
    if any(tok in name for tok in ("setup", "redist", "crash", "reporter", "easyanticheat")):
        return False
    return True


def _pick_best_exe(exes: list[Path], folder_name: str = "") -> Path | None:
    valid = [p for p in exes if _is_valid_game_exe(p)]
    if not valid:
        return None
    norm_folder = _normalize_name(folder_name)

    def sort_key(p: Path) -> tuple[int, int, int, str]:
        stem_lower = p.stem.lower()
        is_launcher = 1 if ("launcher" in stem_lower or "updater" in stem_lower) else 0
        exact_match = 0 if norm_folder and _normalize_name(p.stem) == norm_folder else 1
        try:
            size = -p.stat().st_size
        except OSError:
            size = 0
        return (is_launcher, exact_match, size, stem_lower)

    return sorted(valid, key=sort_key)[0]


MAX_SCAN_DEPTH = 4
SKIP_DIR_NAMES = {
    "$recycle.bin",
    "system volume information",
    "windows",
    "node_modules",
    ".git",
    "__pycache__",
}


def _safe_walk_files(root: Path, max_depth: int = MAX_SCAN_DEPTH) -> list[Path]:
    """Walk files up to max_depth without following symlinks or crashing on unreadable folders."""
    files: list[Path] = []
    root_depth = len(root.parts)

    def _on_error(_err: OSError) -> None:
        return None

    try:
        for dirpath, dirnames, filenames in os.walk(root, onerror=_on_error, followlinks=False):
            cur = Path(dirpath)
            rel_depth = len(cur.parts) - root_depth
            if rel_depth >= max_depth:
                dirnames[:] = []
            else:
                dirnames[:] = [
                    d
                    for d in sorted(dirnames, key=str.lower)
                    if d.lower() not in SKIP_DIR_NAMES
                    and not any(tok in d.lower() for tok in IGNORE_PATH_TOKENS)
                ]
            for fname in sorted(filenames, key=str.lower):
                files.append(cur / fname)
    except OSError:
        return files
    return files


def scan_local_directories() -> dict[str, list[dict[str, str]]]:
    """Scan all configured local game directories (including nested folders) and download directories."""
    settings = get_settings()
    installed: list[dict[str, str]] = []
    downloads: list[dict[str, str]] = []
    seen_installed_exes: set[str] = set()

    for games_dir in get_games_dirs(settings):
        if not games_dir.is_dir():
            continue
        try:
            dir_items = sorted(games_dir.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue

        # Handle the case where the user added a single game folder directly (e.g. D:\Hades with Hades.exe inside)
        root_exes: list[Path] = []
        root_subdirs: list[Path] = []
        for item in dir_items:
            try:
                if item.is_dir():
                    root_subdirs.append(item)
                elif item.is_file() and _is_valid_game_exe(item):
                    root_exes.append(item)
                elif item.is_file() and item.suffix.lower() in {".gba", ".gbc", ".gb", ".nds", ".lnk"}:
                    if item.suffix.lower() == ".lnk" and "uninstall" in item.stem.lower():
                        continue
                    key = str(item).lower()
                    if key in seen_installed_exes:
                        continue
                    seen_installed_exes.add(key)
                    ext = item.suffix.lower()
                    kind = "GBA" if ext in {".gba", ".gbc", ".gb"} else "NDS" if ext == ".nds" else "Shortcut"
                    clean_name = re.sub(r"\s*\([^)]*\)", "", item.stem).replace("_", " ").strip()
                    clean_name = re.sub(r"\s+", " ", clean_name)
                    save_info = detect_save_folder(str(item), title=clean_name)
                    installed.append(
                        {
                            "name": clean_name,
                            "path": str(games_dir),
                            "suggested_exe": str(item),
                            "detected_save_path": save_info.detected_save_path or "",
                            "emulator": save_info.emulator or kind,
                            "app_id": save_info.app_id or "",
                            "platform": "GBA" if kind == "GBA" else "Emulated" if kind == "NDS" else "PC",
                        }
                    )
            except OSError:
                continue

        if root_exes:
            best_root_exe = _pick_best_exe(root_exes, games_dir.name)
            if best_root_exe is not None:
                exe_key = str(best_root_exe).lower()
                if exe_key not in seen_installed_exes:
                    seen_installed_exes.add(exe_key)
                    save_info = detect_save_folder(str(best_root_exe), title=games_dir.name)
                    installed.append(
                        {
                            "name": games_dir.name,
                            "path": str(games_dir),
                            "suggested_exe": str(best_root_exe),
                            "detected_save_path": save_info.detected_save_path or "",
                            "emulator": save_info.emulator or "",
                            "app_id": save_info.app_id or "",
                            "platform": "PC",
                        }
                    )
                continue

        for entry in root_subdirs:
            if entry.name.lower() in SKIP_DIR_NAMES or any(skip in entry.name.lower() for skip in ("minecraftserver", "backup")):
                continue

            try:
                top_exes = [p for p in entry.iterdir() if p.is_file() and _is_valid_game_exe(p)]
            except OSError:
                continue
            best_top_exe = _pick_best_exe(top_exes, entry.name)
            if best_top_exe is not None:
                exe_key = str(best_top_exe).lower()
                if exe_key not in seen_installed_exes:
                    seen_installed_exes.add(exe_key)
                    save_info = detect_save_folder(str(best_top_exe), title=entry.name)
                    installed.append(
                        {
                            "name": entry.name,
                            "path": str(entry),
                            "suggested_exe": str(best_top_exe),
                            "detected_save_path": save_info.detected_save_path or "",
                            "emulator": save_info.emulator or "",
                            "app_id": save_info.app_id or "",
                        }
                    )
                continue

            # Discover nested ROMs (.gba/.gb/.gbc/.nds/zipped), shortcuts (.lnk), and nested PC game folders (.exe)
            found_nested = False
            seen_nested: set[str] = set()
            nested_exe_dirs: dict[Path, list[Path]] = {}

            for sub in _safe_walk_files(entry):
                try:
                    if not sub.is_file():
                        continue
                except OSError:
                    continue
                low_path = str(sub).lower()
                if any(skip in low_path for skip in IGNORE_PATH_TOKENS):
                    continue
                ext = sub.suffix.lower()
                detected_kind: str | None = None
                if ext == ".exe" and _is_valid_game_exe(sub):
                    nested_exe_dirs.setdefault(sub.parent, []).append(sub)
                    continue
                if ext in {".gba", ".gbc", ".gb"}:
                    detected_kind = "GBA"
                elif ext == ".nds":
                    detected_kind = "NDS"
                elif ext == ".lnk":
                    if "uninstall" in sub.stem.lower():
                        continue
                    detected_kind = "Shortcut"
                elif ext == ".zip":
                    try:
                        with zipfile.ZipFile(sub, mode="r") as zf:
                            exts_in_zip = {
                                Path(info.filename).suffix.lower()
                                for info in zf.infolist()
                                if not info.is_dir()
                            }
                            if exts_in_zip & {".gba", ".gbc", ".gb"}:
                                detected_kind = "GBA"
                            elif ".nds" in exts_in_zip:
                                detected_kind = "NDS"
                    except (zipfile.BadZipFile, OSError):
                        detected_kind = None

                if detected_kind:
                    key = str(sub).lower()
                    if key in seen_nested or key in seen_installed_exes:
                        continue
                    seen_nested.add(key)
                    seen_installed_exes.add(key)
                    found_nested = True
                    clean_name = re.sub(r"\s*\([^)]*\)", "", sub.stem).replace("_", " ").strip()
                    clean_name = re.sub(r"\s+", " ", clean_name)
                    save_info = detect_save_folder(str(sub), title=clean_name)
                    installed.append(
                        {
                            "name": clean_name,
                            "path": str(sub.parent),
                            "suggested_exe": str(sub),
                            "detected_save_path": save_info.detected_save_path or "",
                            "emulator": save_info.emulator or detected_kind,
                            "app_id": save_info.app_id or "",
                            "platform": "GBA" if detected_kind == "GBA" else "Emulated" if detected_kind == "NDS" else "PC",
                        }
                    )

            # Pick one representative exe per nested PC game subfolder (preferring shallowest folders)
            accepted_exe_dirs: list[Path] = []
            for exe_dir in sorted(nested_exe_dirs.keys(), key=lambda p: (len(p.parts), str(p).lower())):
                if any(parent in exe_dir.parents for parent in accepted_exe_dirs):
                    continue
                chosen = _pick_best_exe(nested_exe_dirs[exe_dir], exe_dir.name)
                if chosen is None:
                    continue
                accepted_exe_dirs.append(exe_dir)
                key = str(chosen).lower()
                if key in seen_nested or key in seen_installed_exes:
                    continue
                seen_nested.add(key)
                seen_installed_exes.add(key)
                found_nested = True
                save_info = detect_save_folder(str(chosen), title=exe_dir.name)
                installed.append(
                    {
                        "name": exe_dir.name,
                        "path": str(exe_dir),
                        "suggested_exe": str(chosen),
                        "detected_save_path": save_info.detected_save_path or "",
                        "emulator": save_info.emulator or "",
                        "app_id": save_info.app_id or "",
                        "platform": "PC",
                    }
                )

            if not found_nested:
                save_info = detect_save_folder(str(entry), title=entry.name)
                installed.append(
                    {
                        "name": entry.name,
                        "path": str(entry),
                        "suggested_exe": "",
                        "detected_save_path": save_info.detected_save_path or "",
                        "emulator": save_info.emulator or "",
                        "app_id": save_info.app_id or "",
                    }
                )

    seen_downloads: set[str] = set()
    for dl_dir in get_downloads_dirs(settings):
        if not dl_dir.is_dir():
            continue
        try:
            dl_entries = sorted(dl_dir.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for entry in dl_entries:
            key = str(entry).lower()
            if key in seen_downloads:
                continue
            try:
                is_dir = entry.is_dir()
            except OSError:
                continue
            seen_downloads.add(key)
            kind = "repack_folder" if is_dir else "torrent_file" if entry.suffix.lower() == ".torrent" else "file"
            downloads.append(
                {
                    "name": entry.name,
                    "path": str(entry),
                    "kind": kind,
                }
            )

    return {"installed_folders": installed, "downloads": downloads}
