"""Steam and Epic Games library discovery & importer for Space."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import json
import logging
import os
from pathlib import Path
import re
import sys
from urllib.parse import parse_qs, urlparse
import xml.etree.ElementTree as ET

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from backend.config import BACKEND_DIR, ensure_data_dirs, get_settings
from backend.database import Category, Game, GameAsset
from backend.scraper import SteamGridDBScraper, optimize_media_file

logger = logging.getLogger(__name__)

EPIC_CLIENT_ID = "34a02cf8f4414e29b15921876da36f9a"
EPIC_LOGIN_URL = (
    "https://www.epicgames.com/id/login?redirectUrl="
    f"https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D{EPIC_CLIENT_ID}%26responseType%3Dcode"
)
IGNORED_STEAM_APPIDS = {"228980"}  # Steamworks Common Redistributables
IGNORED_STEAM_NAME_TOKENS = ("redistributable", "steamworks shared", "proton ", "steam linux runtime")


class StoreImportError(Exception):
    """Raised when Steam or Epic Games library import fails."""


@dataclass
class LocalSteamAccount:
    steam_id: str
    account_name: str
    persona_name: str
    auto_login: bool


def _normalize_title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9]", "", title.lower())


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


def _find_steam_root() -> Path | None:
    candidates: list[Path] = []
    if sys.platform == "win32":
        try:
            import winreg

            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
                val, _ = winreg.QueryValueEx(k, "SteamPath")
                if val:
                    candidates.append(Path(val))
        except OSError:
            pass
    candidates.extend(
        [
            Path(r"C:\Program Files (x86)\Steam"),
            Path(r"C:\Program Files\Steam"),
            Path(r"D:\Steam"),
            Path(r"D:\SteamLibrary"),
        ]
    )
    for c in candidates:
        if c.is_dir() and (c / "steam.exe").is_file():
            return c
    for c in candidates:
        if c.is_dir() and (c / "config" / "loginusers.vdf").is_file():
            return c
    return None


def detect_local_steam_accounts() -> list[LocalSteamAccount]:
    """Parse Steam's local loginusers.vdf to discover signed-in SteamID64 accounts."""
    steam_root = _find_steam_root()
    if steam_root is None:
        return []
    vdf_path = steam_root / "config" / "loginusers.vdf"
    if not vdf_path.is_file():
        return []

    text = vdf_path.read_text(encoding="utf-8", errors="ignore")
    blocks = re.finditer(r'"(7656\d{13})"\s*\{([^}]*)\}', text, flags=re.DOTALL)
    accounts: list[LocalSteamAccount] = []
    for match in blocks:
        steam_id = match.group(1)
        body = match.group(2)
        acc = re.search(r'"AccountName"\s*"([^"]*)"', body)
        persona = re.search(r'"PersonaName"\s*"([^"]*)"', body)
        auto = re.search(r'"AutoLogin"\s*"([^"]*)"', body)
        accounts.append(
            LocalSteamAccount(
                steam_id=steam_id,
                account_name=acc.group(1) if acc else steam_id,
                persona_name=persona.group(1) if persona else (acc.group(1) if acc else steam_id),
                auto_login=(auto.group(1) == "1") if auto else False,
            )
        )
    accounts.sort(key=lambda a: (not a.auto_login, a.persona_name.lower()))
    return accounts


def _is_ignored_steam_app(appid: str, name: str = "") -> bool:
    if appid in IGNORED_STEAM_APPIDS:
        return True
    low = name.lower()
    return any(tok in low for tok in IGNORED_STEAM_NAME_TOKENS)


def detect_installed_steam_manifests() -> dict[str, dict[str, object]]:
    """Return map of installed Steam AppID -> manifest metadata across all library folders."""
    steam_root = _find_steam_root()
    if steam_root is None:
        return {}

    lib_roots: list[Path] = [steam_root]
    vdf_file = steam_root / "steamapps" / "libraryfolders.vdf"
    if vdf_file.is_file():
        txt = vdf_file.read_text(encoding="utf-8", errors="ignore")
        for m in re.finditer(r'"path"\s*"([^"]+)"', txt):
            p = Path(m.group(1).replace("\\\\", "\\"))
            if p.is_dir() and p not in lib_roots:
                lib_roots.append(p)

    installed: dict[str, dict[str, object]] = {}
    for root in lib_roots:
        steamapps = root / "steamapps"
        if not steamapps.is_dir():
            continue
        for acf in steamapps.glob("appmanifest_*.acf"):
            txt = acf.read_text(encoding="utf-8", errors="ignore")
            app_m = re.search(r'"appid"\s*"(\d+)"', txt)
            dir_m = re.search(r'"installdir"\s*"([^"]+)"', txt)
            name_m = re.search(r'"name"\s*"([^"]+)"', txt)
            played_m = re.search(r'"LastPlayed"\s*"(\d+)"', txt)
            if not (app_m and dir_m):
                continue
            appid = app_m.group(1)
            name = name_m.group(1).strip() if name_m else ""
            if _is_ignored_steam_app(appid, name):
                continue
            install_path = steamapps / "common" / dir_m.group(1)
            if install_path.is_dir():
                installed[appid] = {
                    "appid": appid,
                    "name": name,
                    "install_path": install_path,
                    "last_played": int(played_m.group(1)) if played_m else 0,
                }
    return installed


def _detect_installed_steam_apps() -> dict[str, Path]:
    """Return map of installed Steam AppID -> local install directory."""
    return {
        appid: info["install_path"]  # type: ignore[misc]
        for appid, info in detect_installed_steam_manifests().items()
    }


def detect_local_steam_played_appids() -> dict[str, int]:
    """Parse Steam userdata localconfig.vdf to discover played AppIDs and playtime (minutes)."""
    steam_root = _find_steam_root()
    if steam_root is None:
        return {}
    userdata_dir = steam_root / "userdata"
    if not userdata_dir.is_dir():
        return {}

    found: dict[str, int] = {}
    for cfg in userdata_dir.glob("*/config/localconfig.vdf"):
        text = cfg.read_text(encoding="utf-8", errors="ignore")
        # Extract per-app blocks under Steam/apps that record Playtime or LastPlayed
        for m in re.finditer(r'"(\d{2,8})"\s*\{([^{}]*(?:"LastPlayed"|"Playtime")[^{}]*)\}', text):
            appid = m.group(1)
            if _is_ignored_steam_app(appid):
                continue
            body = m.group(2)
            pt_m = re.search(r'"Playtime"\s*"(\d+)"', body)
            mins = int(pt_m.group(1)) if pt_m else 0
            if appid not in found or mins > found[appid]:
                found[appid] = mins
    return found


def has_steam_install() -> bool:
    return _find_steam_root() is not None


def _epic_launcher_manifests_dir() -> Path:
    program_data = Path(os.getenv("PROGRAMDATA", r"C:\ProgramData"))
    return program_data / "Epic" / "EpicGamesLauncher" / "Data" / "Manifests"


def has_epic_manifest_source() -> bool:
    """Return True if either Epic Games Launcher manifests dir or Legendary installed.json exists."""
    return _epic_launcher_manifests_dir().is_dir() or (_legendary_config_dir() / "installed.json").is_file()


def detect_installed_epic_apps() -> dict[str, dict[str, str]]:
    """Return map of Epic AppName -> {title, install_path, launch_exe} from Epic Launcher and Legendary."""
    installed: dict[str, dict[str, str]] = {}

    manifests_dir = _epic_launcher_manifests_dir()
    if manifests_dir.is_dir():
        for item_file in manifests_dir.glob("*.item"):
            try:
                data = json.loads(item_file.read_text(encoding="utf-8", errors="ignore"))
                app_name = str(data.get("AppName") or "").strip()
                install_loc = str(data.get("InstallLocation") or "").strip()
                launch_exe = str(data.get("LaunchExecutable") or "").strip()
                title = str(data.get("DisplayName") or app_name).strip()
                if app_name and install_loc and Path(install_loc).is_dir():
                    full_exe = str(Path(install_loc) / launch_exe) if launch_exe else ""
                    installed[app_name] = {
                        "app_name": app_name,
                        "title": title,
                        "install_path": install_loc,
                        "launch_exe": full_exe if full_exe and Path(full_exe).is_file() else "",
                    }
            except (OSError, json.JSONDecodeError):
                continue

    legendary_installed = _legendary_config_dir() / "installed.json"
    if legendary_installed.is_file():
        try:
            data = json.loads(legendary_installed.read_text(encoding="utf-8", errors="ignore"))
            if isinstance(data, dict):
                for app_name, info in data.items():
                    if not isinstance(info, dict):
                        continue
                    install_loc = str(info.get("install_path") or "").strip()
                    exe = str(info.get("executable") or "").strip()
                    title = str(info.get("title") or app_name).strip()
                    if app_name and install_loc and Path(install_loc).is_dir():
                        full_exe = str(Path(install_loc) / exe) if exe else ""
                        installed[str(app_name)] = {
                            "app_name": str(app_name),
                            "title": title,
                            "install_path": install_loc,
                            "launch_exe": full_exe if full_exe and Path(full_exe).is_file() else "",
                        }
        except (OSError, json.JSONDecodeError):
            pass

    return installed


def _pick_exe_in_dir(install_dir: Path) -> str | None:
    if not install_dir.is_dir():
        return None
    ignored = ("unins", "setup", "redist", "vcredist", "dxsetup", "crash", "unitycrashhandler", "easyanticheat")
    top_exes = [
        p
        for p in install_dir.glob("*.exe")
        if not any(tok in p.name.lower() for tok in ignored)
    ]
    if top_exes:
        top_exes.sort(key=lambda p: (1 if "launcher" in p.name.lower() else 0, -p.stat().st_size))
        return str(top_exes[0])
    return None


def save_steam_api_key_to_env(api_key: str) -> None:
    """Persist STEAM_API_KEY in backend/.env and update cached Settings."""
    cleaned = api_key.strip()
    if not cleaned:
        return
    env_path = BACKEND_DIR / ".env"
    if env_path.is_file():
        lines = env_path.read_text(encoding="utf-8", errors="ignore").splitlines()
        replaced = False
        new_lines: list[str] = []
        for line in lines:
            if line.strip().startswith("STEAM_API_KEY="):
                new_lines.append(f"STEAM_API_KEY={cleaned}")
                replaced = True
            else:
                new_lines.append(line)
        if not replaced:
            new_lines.append(f"STEAM_API_KEY={cleaned}")
        env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    else:
        env_path.write_text(f"STEAM_API_KEY={cleaned}\n", encoding="utf-8")
    os.environ["STEAM_API_KEY"] = cleaned
    get_settings().steam_api_key = cleaned


def _legendary_config_dir() -> Path:
    cfg_dir = ensure_data_dirs(get_settings()).data_dir / "legendary"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    return cfg_dir


def is_epic_connected() -> bool:
    user_json = _legendary_config_dir() / "user.json"
    return user_json.is_file() and user_json.stat().st_size > 10


def extract_epic_auth_code(raw_input: str) -> str:
    """Accept bare code, JSON response block, or redirect URL from Epic OAuth."""
    raw = raw_input.strip()
    if not raw:
        return ""
    if raw.startswith("{"):
        try:
            payload = json.loads(raw)
            code = str(payload.get("authorizationCode") or payload.get("code") or "").strip()
            if code:
                return code
        except json.JSONDecodeError:
            pass
    m = re.search(r'"authorizationCode"\s*:\s*"([^"]+)"', raw)
    if m:
        return m.group(1).strip()
    if "code=" in raw:
        parsed = urlparse(raw)
        vals = parse_qs(parsed.query).get("code")
        if vals:
            return vals[0].strip()
    return raw.strip('"').strip("'")


def _get_or_create_category(db: Session, name: str) -> Category:
    slug = _slugify(name)
    cat = db.scalar(select(Category).where((Category.name.ilike(name)) | (Category.slug == slug)))
    if cat is None:
        cat = Category(name=name, slug=slug)
        db.add(cat)
        db.flush()
    return cat


async def _cache_remote_assets(
    client: httpx.AsyncClient,
    scraper: SteamGridDBScraper,
    slug: str,
    cover_candidates: list[str],
    hero_candidates: list[str],
    logo_candidates: list[str],
) -> tuple[str | None, str | None, str | None]:
    async def pick(urls: list[str], kind: str) -> str | None:
        for u in urls:
            if not u:
                continue
            try:
                res = await client.get(u, timeout=10.0, follow_redirects=True)
                if res.status_code == 200 and len(res.content) > 512:
                    ct = res.headers.get("content-type", "")
                    if "image" not in ct.lower() and not any(
                        u.lower().split("?")[0].endswith(ext)
                        for ext in (".png", ".jpg", ".jpeg", ".webp")
                    ):
                        continue
                    ext = ".png" if "png" in ct.lower() or u.lower().split("?")[0].endswith(".png") else ".jpg"
                    game_dir = scraper.media_dir / slug
                    game_dir.mkdir(parents=True, exist_ok=True)
                    dest = game_dir / f"{kind}{ext}"
                    dest.write_bytes(res.content)
                    final_dest = optimize_media_file(dest, kind)
                    return f"{slug}/{final_dest.name}"
            except Exception:
                continue
        return None

    cover_path, hero_path, logo_path = await asyncio.gather(
        pick(cover_candidates, "cover"),
        pick(hero_candidates, "hero"),
        pick(logo_candidates, "logo"),
    )
    return cover_path, hero_path, logo_path


def get_store_status() -> dict[str, object]:
    """Return detected Steam accounts, API key status, installed counts, and Epic auth status."""
    cfg = get_settings()
    accounts = detect_local_steam_accounts()
    installed_steam = detect_installed_steam_manifests()
    installed_epic = detect_installed_epic_apps()
    return {
        "steam_accounts": [
            {
                "steam_id": a.steam_id,
                "account_name": a.account_name,
                "persona_name": a.persona_name,
                "auto_login": a.auto_login,
            }
            for a in accounts
        ],
        "steam_api_key_configured": bool(cfg.steam_api_key),
        "steam_installed_count": len(installed_steam),
        "epic_installed_count": len(installed_epic),
        "epic_connected": is_epic_connected(),
        "epic_login_url": EPIC_LOGIN_URL,
    }


async def _fetch_steam_app_name(client: httpx.AsyncClient, appid: str) -> str | None:
    try:
        res = await client.get(
            "https://store.steampowered.com/api/appdetails",
            params={"appids": appid, "filters": "basic"},
            timeout=6.0,
        )
        if res.status_code != 200:
            return None
        entry = res.json().get(appid, {})
        if entry.get("success") and isinstance(entry.get("data"), dict):
            app_type = str(entry["data"].get("type") or "").lower()
            if app_type and app_type not in {"game", "mod"}:
                return None
            name = str(entry["data"].get("name") or "").strip()
            return name or None
    except Exception:
        return None
    return None


async def import_steam_library(
    db: Session,
    scraper: SteamGridDBScraper,
    *,
    steam_id: str | None = None,
    api_key: str | None = None,
    save_api_key: bool = True,
    tag_category: bool = True,
    mode: str = "auto",
) -> dict[str, object]:
    """Import Steam games via local manifests, public profile XML, or optional Web API key."""
    cfg = get_settings()
    target_steam_id = (steam_id or "").strip()
    if not target_steam_id:
        accounts = detect_local_steam_accounts()
        if accounts:
            target_steam_id = accounts[0].steam_id

    effective_key = (api_key or "").strip() or cfg.steam_api_key
    if api_key and api_key.strip() and save_api_key:
        save_steam_api_key_to_env(api_key.strip())

    installed_manifests = detect_installed_steam_manifests()
    installed_map: dict[str, Path] = {
        appid: info["install_path"]  # type: ignore[misc]
        for appid, info in installed_manifests.items()
    }

    by_appid: dict[str, dict[str, object]] = {}
    warning_msg: str | None = None
    remote_ok = False

    def merge_game(appid: str, title: str, mins: int = 0) -> None:
        if not appid or not title or _is_ignored_steam_app(appid, title):
            return
        existing_entry = by_appid.get(appid)
        if existing_entry is None:
            by_appid[appid] = {"appid": appid, "title": title, "playtime_minutes": max(0, mins)}
        else:
            if mins > int(existing_entry["playtime_minutes"]):  # type: ignore[arg-type]
                existing_entry["playtime_minutes"] = mins

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        # 1) Try Web API key when explicitly provided / configured and not forced local-only
        if mode in {"auto", "api"} and effective_key and target_steam_id:
            url = "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/"
            params = {
                "key": effective_key,
                "steamid": target_steam_id,
                "include_appinfo": 1,
                "include_played_free_games": 1,
                "format": "json",
            }
            resp = await client.get(url, params=params)
            if resp.status_code == 403:
                if mode == "api":
                    raise StoreImportError("Steam rejected the Web API key (403 Forbidden).")
                warning_msg = "Steam rejected the saved API key — imported local Steam games instead."
            elif resp.status_code == 200:
                items = resp.json().get("response", {}).get("games") or []
                for item in items:
                    merge_game(
                        str(item.get("appid") or "").strip(),
                        str(item.get("name") or "").strip(),
                        int(item.get("playtime_forever") or 0),
                    )
                remote_ok = True
            elif mode == "api":
                raise StoreImportError(f"Steam API error ({resp.status_code}).")

        # 2) Try keyless Public Profile XML (works even on free/limited accounts if Game Details = Public)
        if not remote_ok and mode in {"auto", "public"} and target_steam_id:
            xml_url = f"https://steamcommunity.com/profiles/{target_steam_id}/games/?tab=all&xml=1"
            try:
                resp = await client.get(xml_url)
                if "/login" not in str(resp.url) and "<gamesList>" in resp.text:
                    root = ET.fromstring(resp.text)
                    for node in root.findall(".//game"):
                        appid = (node.findtext("appID") or "").strip()
                        name = (node.findtext("name") or "").strip()
                        hours_txt = (node.findtext("hoursOnRecord") or "0").replace(",", "").strip()
                        try:
                            mins = int(float(hours_txt) * 60)
                        except ValueError:
                            mins = 0
                        merge_game(appid, name, mins)
                    remote_ok = True
                elif mode == "public":
                    warning_msg = (
                        "Steam profile Game Details are private — imported installed Steam games instead. "
                        "Set Steam Profile → Privacy Settings → Game Details to Public to include uninstalled games (no API key needed)."
                    )
                else:
                    warning_msg = (
                        "Steam profile is private — synced locally installed Steam games (no API key needed). "
                        "Set Game Details to Public on Steam to also import uninstalled titles."
                    )
            except Exception:
                if not installed_manifests:
                    raise StoreImportError("Could not reach Steam profile and no local Steam games were found.")
                warning_msg = "Could not reach Steam online — synced locally installed Steam games."

        # 3) Always merge locally installed Steam appmanifests (works 100% offline & keyless)
        played_local = detect_local_steam_played_appids()
        for appid, info in installed_manifests.items():
            title = str(info.get("name") or "").strip()
            if title:
                merge_game(appid, title, played_local.get(appid, 0))

        # 4) If remote profile wasn't available, also discover played AppIDs from localconfig.vdf
        if not remote_ok and mode in {"auto", "local"}:
            missing_ids = [aid for aid in played_local if aid not in by_appid][:40]
            if missing_ids:
                sem_name = asyncio.Semaphore(6)

                async def resolve_one(aid: str) -> tuple[str, str | None]:
                    async with sem_name:
                        return aid, await _fetch_steam_app_name(client, aid)

                resolved = await asyncio.gather(*(resolve_one(aid) for aid in missing_ids))
                for aid, app_name in resolved:
                    if app_name:
                        merge_game(aid, app_name, played_local.get(aid, 0))

    raw_games = list(by_appid.values())
    if not raw_games:
        raise StoreImportError(
            "No Steam games found locally or online. Make sure Steam has games installed or set Game Details to Public."
        )
    steam_cat = _get_or_create_category(db, "Steam") if tag_category else None

    existing = db.scalars(
        select(Game).options(selectinload(Game.assets), selectinload(Game.categories))
    ).all()
    by_exe = {g.exe_path.strip().lower(): g for g in existing}
    by_title = {_normalize_title_key(g.title): g for g in existing}

    imported_titles: list[str] = []
    updated_count = 0
    skipped_count = 0
    pending_art: list[tuple[Game, str]] = []

    for item in raw_games:
        appid = str(item["appid"])
        title = str(item["title"])
        mins = int(item["playtime_minutes"])  # type: ignore[arg-type]
        title_key = _normalize_title_key(title)

        install_dir = installed_map.get(appid)
        resolved_exe = _pick_exe_in_dir(install_dir) if install_dir else None
        is_installed = install_dir is not None
        exe_value = resolved_exe or (f"steam://rungameid/{appid}" if is_installed else f"steam://install/{appid}")
        desired_status = "installed" if is_installed else "archived"

        existing_game = (
            by_exe.get(exe_value.lower())
            or by_exe.get(f"steam://install/{appid}")
            or by_exe.get(f"steam://rungameid/{appid}")
            or by_title.get(title_key)
        )
        if existing_game is not None:
            changed = False
            if steam_cat is not None and all(c.id != steam_cat.id for c in existing_game.categories):
                existing_game.categories.append(steam_cat)
                changed = True
            if existing_game.install_status == "archived" and is_installed:
                existing_game.install_status = "installed"
                existing_game.exe_path = exe_value
                changed = True
            if mins * 60 > existing_game.total_playtime_seconds and existing_game.total_playtime_seconds == 0:
                existing_game.total_playtime_seconds = mins * 60
                changed = True
            if changed:
                updated_count += 1
            else:
                skipped_count += 1
            continue

        slug = _unique_slug(db, title)
        game = Game(
            title=title,
            slug=slug,
            exe_path=exe_value,
            launch_args="",
            save_folder_path="",
            install_status=desired_status,
            completion_status="backlog",
            tier_rank="Unranked",
            platform="PC",
            launch_mode="auto",
            total_playtime_seconds=mins * 60,
            last_played_at=None,
            synopsis="",
            notes=f"Steam AppID: {appid}",
        )
        if steam_cat is not None:
            game.categories.append(steam_cat)
        db.add(game)
        db.flush()
        by_title[title_key] = game
        by_exe[exe_value.lower()] = game
        imported_titles.append(title)
        pending_art.append((game, appid))

    db.commit()

    if pending_art:
        sem = asyncio.Semaphore(8)
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:

            async def fetch_steam_art(g: Game, appid: str) -> tuple[Game, str | None, str | None, str | None]:
                async with sem:
                    c, h, l = await _cache_remote_assets(
                        client,
                        scraper,
                        g.slug,
                        [
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_600x900_2x.jpg",
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_600x900.jpg",
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/header.jpg",
                        ],
                        [
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_hero.jpg",
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/page_bg_generated_v6b.jpg",
                        ],
                        [
                            f"https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/logo.png",
                        ],
                    )
                    return g, c, h, l

            art_results = await asyncio.gather(*(fetch_steam_art(g, appid) for g, appid in pending_art))
            for g, c, h, l in art_results:
                db.add(GameAsset(game_id=g.id, cover_path=c, hero_path=h, logo_path=l))
            db.commit()

    return {
        "store": "steam",
        "total_found": len(raw_games),
        "imported_count": len(imported_titles),
        "updated_count": updated_count,
        "skipped_count": skipped_count,
        "titles": imported_titles[:25],
        "warning": warning_msg,
    }


def _fetch_epic_games_sync(auth_code: str | None) -> tuple[list[dict[str, object]], set[str]]:
    """Run LegendaryCore synchronously in a worker thread to authenticate & list Epic games."""
    os.environ["LEGENDARY_CONFIG_PATH"] = str(_legendary_config_dir())
    from legendary.core import LegendaryCore  # lazy import so startup stays fast

    core = LegendaryCore()
    if auth_code:
        cleaned_code = extract_epic_auth_code(auth_code)
        if not cleaned_code:
            raise StoreImportError("Epic authorization code was empty.")
        if not core.auth_code(cleaned_code):
            raise StoreImportError(
                "Epic rejected the one-time authorization code (it may have expired — please grab a fresh code)."
            )

    try:
        if not core.login():
            raise StoreImportError("Epic login failed. Please authenticate with a fresh one-time code.")
    except StoreImportError:
        raise
    except Exception as exc:
        raise StoreImportError(f"Epic authentication failed: {exc}") from exc

    installed_names: set[str] = set()
    try:
        for item in core.egl_get_importable():
            name = getattr(item, "app_name", None) or (item.get("AppName") if isinstance(item, dict) else None)
            if name:
                installed_names.add(str(name))
    except Exception:
        pass
    try:
        for ig in core.get_installed_list():
            if getattr(ig, "app_name", None):
                installed_names.add(str(ig.app_name))
    except Exception:
        pass

    games_raw = core.get_game_list(update_assets=True, platform="Windows")
    results: list[dict[str, object]] = []
    for g in games_raw:
        if not getattr(g, "app_title", None) or not getattr(g, "app_name", None):
            continue
        meta = getattr(g, "metadata", {}) or {}
        if meta.get("namespace") == "ue":
            continue
        if core.is_dlc(g.app_name):
            continue

        key_images = meta.get("keyImages") or []
        by_type: dict[str, str] = {}
        for img in key_images:
            t = img.get("type")
            u = img.get("url")
            if t and u and t not in by_type:
                by_type[str(t)] = str(u)

        covers = [
            by_type.get(k, "")
            for k in ("OfferImageTall", "DieselStoreFrontTall", "DieselGameBoxTall", "Thumbnail")
            if by_type.get(k)
        ]
        heroes = [
            by_type.get(k, "")
            for k in ("OfferImageWide", "DieselGameBoxWide", "DieselGameBox", "DieselStoreFrontWide")
            if by_type.get(k)
        ]
        logos = [by_type.get(k, "") for k in ("DieselGameBoxLogo", "ProductLogo") if by_type.get(k)]

        results.append(
            {
                "app_name": str(g.app_name),
                "title": str(g.app_title).strip(),
                "is_installed": str(g.app_name) in installed_names or core.is_installed(g.app_name),
                "covers": covers,
                "heroes": heroes,
                "logos": logos,
            }
        )

    return results, installed_names


async def import_epic_library(
    db: Session,
    scraper: SteamGridDBScraper,
    *,
    auth_code: str | None = None,
    tag_category: bool = True,
) -> dict[str, object]:
    """Authenticate with Epic (saved token or one-time code) and upsert claimed Epic games."""
    if not auth_code and not is_epic_connected():
        raise StoreImportError("Epic Games is not connected yet. Open Epic Login and paste the one-time auth code.")

    raw_games, _installed = await asyncio.to_thread(_fetch_epic_games_sync, auth_code)

    epic_cat = _get_or_create_category(db, "Epic Games") if tag_category else None

    existing = db.scalars(
        select(Game).options(selectinload(Game.assets), selectinload(Game.categories))
    ).all()
    by_exe = {g.exe_path.strip().lower(): g for g in existing}
    by_title = {_normalize_title_key(g.title): g for g in existing}

    imported_titles: list[str] = []
    updated_count = 0
    skipped_count = 0
    pending_art: list[tuple[Game, list[str], list[str], list[str]]] = []

    for item in raw_games:
        app_name = str(item["app_name"])
        title = str(item["title"])
        is_installed = bool(item["is_installed"])
        title_key = _normalize_title_key(title)

        action = "launch" if is_installed else "install"
        exe_value = f"com.epicgames.launcher://apps/{app_name}?action={action}&silent=true"
        desired_status = "installed" if is_installed else "archived"

        existing_game = (
            by_exe.get(exe_value.lower())
            or by_exe.get(f"com.epicgames.launcher://apps/{app_name}?action=install&silent=true")
            or by_title.get(title_key)
        )
        if existing_game is not None:
            changed = False
            if epic_cat is not None and all(c.id != epic_cat.id for c in existing_game.categories):
                existing_game.categories.append(epic_cat)
                changed = True
            if existing_game.install_status == "archived" and is_installed:
                existing_game.install_status = "installed"
                changed = True
            if changed:
                updated_count += 1
            else:
                skipped_count += 1
            continue

        slug = _unique_slug(db, title)
        game = Game(
            title=title,
            slug=slug,
            exe_path=exe_value,
            launch_args="",
            save_folder_path="",
            install_status=desired_status,
            completion_status="backlog",
            tier_rank="Unranked",
            platform="PC",
            launch_mode="auto",
            total_playtime_seconds=0,
            last_played_at=None,
            synopsis="",
            notes=f"Epic App: {app_name}",
        )
        if epic_cat is not None:
            game.categories.append(epic_cat)
        db.add(game)
        db.flush()
        by_title[title_key] = game
        by_exe[exe_value.lower()] = game
        imported_titles.append(title)
        pending_art.append(
            (
                game,
                list(item["covers"]),  # type: ignore[arg-type]
                list(item["heroes"]),  # type: ignore[arg-type]
                list(item["logos"]),   # type: ignore[arg-type]
            )
        )

    db.commit()

    if pending_art:
        sem = asyncio.Semaphore(8)
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:

            async def fetch_epic_art(
                g: Game, covers: list[str], heroes: list[str], logos: list[str]
            ) -> tuple[Game, str | None, str | None, str | None]:
                async with sem:
                    c, h, l = await _cache_remote_assets(client, scraper, g.slug, covers, heroes, logos)
                    return g, c, h, l

            art_results = await asyncio.gather(*(fetch_epic_art(g, c, h, l) for g, c, h, l in pending_art))
            for g, c, h, l in art_results:
                db.add(GameAsset(game_id=g.id, cover_path=c, hero_path=h, logo_path=l))
            db.commit()

    return {
        "store": "epic",
        "total_found": len(raw_games),
        "imported_count": len(imported_titles),
        "updated_count": updated_count,
        "skipped_count": skipped_count,
        "titles": imported_titles[:25],
    }
