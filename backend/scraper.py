"""SteamGridDB API v2 async client and local media cache downloader."""

from __future__ import annotations

import io
import logging
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlparse

import httpx

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    Image = None

from backend.config import ensure_data_dirs, get_settings
from backend.schemas import ScraperAssetCandidate, ScraperGameResult, ScraperSearchResponse

logger = logging.getLogger(__name__)


class ScraperError(Exception):
    """Raised when SteamGridDB cannot be queried or artwork download fails."""


class MissingApiKeyError(ScraperError):
    """Raised when STEAMGRIDDB_API_KEY is not configured."""


def _guess_extension(url: str, content_type: str | None = None, fallback: str = ".png") -> str:
    """Infer file extension from HTTP Content-Type or URL path."""
    if content_type:
        ct = content_type.split(";")[0].strip().lower()
        mapping = {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/jpg": ".jpg",
            "image/webp": ".webp",
            "image/x-icon": ".ico",
        }
        if ct in mapping:
            return mapping[ct]

    ext = Path(urlparse(url).path).suffix.lower()
    if ext in {".png", ".jpg", ".jpeg", ".webp", ".ico"}:
        return ".jpg" if ext == ".jpeg" else ext
    return fallback


def _clean_search_title(title: str) -> str:
    """Strip common repack/bracket tags when falling back to a cleaner SteamGridDB query."""
    cleaned = re.sub(r"\[.*?\]|\(.*?\)", " ", title)
    cleaned = re.sub(
        r"\b(fitgirl|dodi|repack|complete edition|ultimate edition|definitive edition|goty|game of the year)\b",
        " ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\s*[-–—:]\s*$", "", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _has_alpha_channel(img: "Image.Image") -> bool:
    if img.mode in {"RGBA", "LA"}:
        extrema = img.getextrema()
        if extrema and len(extrema) >= 4:
            return extrema[3][0] < 255
        if len(extrema) == 2:
            return extrema[1][0] < 255
    return "transparency" in img.info


def optimize_media_file(dest: Path, asset_kind: str) -> Path:
    """Resize oversized 4K artwork cleanly while keeping full crisp HD resolution."""
    if Image is None or not dest.is_file():
        return dest
    max_widths = {"hero": 1920, "cover": 600, "logo": 960}
    max_w = max_widths.get(asset_kind)
    if not max_w:
        return dest
    try:
        raw = dest.read_bytes()
        with Image.open(io.BytesIO(raw)) as img:
            is_opaque_bg = asset_kind in {"cover", "hero"} and not _has_alpha_channel(img)
            needs_resize = img.width > max_w
            convert_to_jpg = is_opaque_bg and dest.suffix.lower() != ".jpg"
            if not needs_resize and not convert_to_jpg and len(raw) <= 1_200_000:
                return dest

            working = img
            if needs_resize:
                ratio = max_w / float(img.width)
                new_size = (max_w, max(1, int(img.height * ratio)))
                working = img.resize(new_size, Image.Resampling.LANCZOS)

            out = io.BytesIO()
            target_path = dest.with_suffix(".jpg") if convert_to_jpg else dest
            fmt = "PNG" if target_path.suffix.lower() == ".png" else "WEBP" if target_path.suffix.lower() == ".webp" else "JPEG"
            save_kwargs: dict[str, object] = {"optimize": True}
            if fmt == "JPEG":
                if working.mode != "RGB":
                    working = working.convert("RGB")
                save_kwargs["quality"] = 92
                save_kwargs["subsampling"] = 0
            working.save(out, format=fmt, **save_kwargs)
            target_path.write_bytes(out.getvalue())
            if target_path != dest:
                dest.unlink(missing_ok=True)
            return target_path
    except Exception:
        return dest


def _downscale_image_if_needed(dest: Path, asset_kind: str) -> None:
    """Resize oversized 4K hero/logo/cover images while preserving crisp HD sharpness."""
    if Image is None or not dest.is_file():
        return
    max_widths = {"hero": 1920, "cover": 600, "logo": 960}
    max_w = max_widths.get(asset_kind)
    if not max_w:
        return
    try:
        raw = dest.read_bytes()
        with Image.open(io.BytesIO(raw)) as img:
            if img.width <= max_w:
                return
            ratio = max_w / float(img.width)
            new_size = (max_w, max(1, int(img.height * ratio)))
            resized = img.resize(new_size, Image.Resampling.LANCZOS)
            out = io.BytesIO()
            fmt = "PNG" if dest.suffix.lower() == ".png" else "WEBP" if dest.suffix.lower() == ".webp" else "JPEG"
            save_kwargs: dict[str, object] = {"optimize": True}
            if fmt == "JPEG":
                if resized.mode in {"RGBA", "LA", "P"}:
                    resized = resized.convert("RGB")
                save_kwargs["quality"] = 92
                save_kwargs["subsampling"] = 0
            resized.save(out, format=fmt, **save_kwargs)
            dest.write_bytes(out.getvalue())
    except Exception:
        # Leave unparseable or mock test image bytes untouched
        pass


class SteamGridDBScraper:
    """Async client for SteamGridDB API v2 with local /data/media caching."""

    def __init__(self, api_key: str | None = None, base_url: str | None = None, media_dir: Path | None = None) -> None:
        settings = get_settings()
        self.api_key = (api_key if api_key is not None else settings.steamgriddb_api_key).strip()
        self.base_url = (base_url or settings.steamgriddb_base_url).rstrip("/")
        self.media_dir = media_dir or ensure_data_dirs(settings).media_dir

    @property
    def has_api_key(self) -> bool:
        return bool(self.api_key)

    def _headers(self) -> dict[str, str]:
        if not self.has_api_key:
            raise MissingApiKeyError(
                "STEAMGRIDDB_API_KEY is not set. Add it to backend/.env or environment variables."
            )
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
        }

    async def _get_json(self, client: httpx.AsyncClient, path: str, params: dict[str, str] | None = None) -> dict:
        response = await client.get(f"{self.base_url}{path}", headers=self._headers(), params=params)
        if response.status_code == 401:
            raise ScraperError("SteamGridDB rejected the API key (401 Unauthorized).")
        response.raise_for_status()
        payload = response.json()
        if not payload.get("success", True):
            raise ScraperError(f"SteamGridDB API error: {payload.get('errors', 'unknown error')}")
        return payload

    @staticmethod
    def _to_candidates(items: list[dict], limit: int = 8) -> list[ScraperAssetCandidate]:
        candidates: list[ScraperAssetCandidate] = []
        for item in items[:limit]:
            url = item.get("url")
            if not url:
                continue
            candidates.append(
                ScraperAssetCandidate(
                    id=int(item["id"]),
                    url=url,
                    thumb=item.get("thumb"),
                    width=item.get("width"),
                    height=item.get("height"),
                    mime=item.get("mime"),
                )
            )
        return candidates

    async def fetch_assets_for_game(
        self,
        client: httpx.AsyncClient,
        game_id: int,
        limit_per_type: int = 8,
    ) -> tuple[list[ScraperAssetCandidate], list[ScraperAssetCandidate], list[ScraperAssetCandidate]]:
        """Fetch cover (600x900), hero (1920x620 / 3840x1240), and logo candidates for a SteamGridDB game ID."""
        grids_payload = await self._get_json(
            client, f"/grids/game/{game_id}", params={"dimensions": "600x900", "types": "static"}
        )
        grids = grids_payload.get("data", [])
        if not grids:
            all_grids = (await self._get_json(client, f"/grids/game/{game_id}")).get("data", [])
            # Prefer portrait aspect ratios (avoid landscape header banners masquerading as covers)
            portrait = [
                g for g in all_grids
                if g.get("width") and g.get("height") and 0.55 <= (g["width"] / g["height"]) <= 0.85
            ]
            grids = portrait or all_grids

        heroes_payload = await self._get_json(
            client, f"/heroes/game/{game_id}", params={"dimensions": "1920x620,3840x1240,1600x650", "types": "static"}
        )
        heroes = heroes_payload.get("data", [])
        if not heroes:
            heroes = (await self._get_json(client, f"/heroes/game/{game_id}", params={"types": "static"})).get("data", [])
        if not heroes:
            heroes = (await self._get_json(client, f"/heroes/game/{game_id}")).get("data", [])

        logos = (await self._get_json(client, f"/logos/game/{game_id}", params={"types": "static"})).get("data", [])
        if not logos:
            logos = (await self._get_json(client, f"/logos/game/{game_id}")).get("data", [])

        return (
            self._to_candidates(grids, limit_per_type),
            self._to_candidates(heroes, limit_per_type),
            self._to_candidates(logos, limit_per_type),
        )

    async def search(self, query: str, limit_games: int = 5, limit_assets: int = 8) -> ScraperSearchResponse:
        """Search SteamGridDB by title and return candidate covers, heroes, and logos."""
        if not self.has_api_key:
            raise MissingApiKeyError(
                "STEAMGRIDDB_API_KEY is not configured. Set it in backend/.env to query SteamGridDB."
            )

        encoded_path = f"/search/autocomplete/{quote(query, safe='')}"
        async with httpx.AsyncClient(timeout=15.0) as client:
            search_payload = await self._get_json(client, encoded_path)
            matches = search_payload.get("data", [])[:limit_games]

            results: list[ScraperGameResult] = []
            for item in matches:
                sgdb_id = int(item["id"])
                release_ts = item.get("release_date")
                release_year = (
                    datetime.fromtimestamp(release_ts, tz=timezone.utc).year
                    if isinstance(release_ts, (int, float)) and release_ts > 0
                    else None
                )
                covers, heroes, logos = await self.fetch_assets_for_game(
                    client, sgdb_id, limit_per_type=limit_assets
                )
                results.append(
                    ScraperGameResult(
                        steamgriddb_id=sgdb_id,
                        name=item.get("name", query),
                        release_year=release_year,
                        covers=covers,
                        heroes=heroes,
                        logos=logos,
                    )
                )

        return ScraperSearchResponse(
            query=query,
            api_key_configured=True,
            results=results,
        )

    async def cache_image(self, source: str, slug: str, asset_kind: str) -> str | None:
        """Download an image URL or copy a local image file into data/media/<slug>/<asset_kind>.<ext>.

        Returns the relative path under media_dir (POSIX format, e.g. 'control/cover.png').
        """
        if not source:
            return None

        target_dir = self.media_dir / slug
        target_dir.mkdir(parents=True, exist_ok=True)

        # Remove previous files of the same asset kind to avoid stale extensions
        for existing in target_dir.glob(f"{asset_kind}.*"):
            existing.unlink(missing_ok=True)

        parsed = urlparse(source)
        if parsed.scheme in {"http", "https"}:
            async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
                response = await client.get(source)
                response.raise_for_status()
                ext = _guess_extension(source, response.headers.get("content-type"))
                dest = target_dir / f"{asset_kind}{ext}"
                dest.write_bytes(response.content)
                _downscale_image_if_needed(dest, asset_kind)
                return f"{slug}/{dest.name}"

        local_src = Path(source)
        if local_src.is_file():
            ext = local_src.suffix.lower() or ".png"
            dest = target_dir / f"{asset_kind}{ext}"
            shutil.copy2(local_src, dest)
            _downscale_image_if_needed(dest, asset_kind)
            return f"{slug}/{dest.name}"

        logger.warning("Artwork source not found or unsupported: %s", source)
        return None

    async def resolve_and_cache_game_assets(
        self,
        *,
        slug: str,
        title: str,
        steamgriddb_id: int | None = None,
        cover_url: str | None = None,
        hero_url: str | None = None,
        logo_url: str | None = None,
        auto_fetch: bool = True,
    ) -> tuple[int | None, str | None, str | None, str | None]:
        """Resolve artwork from explicit URLs/files or SteamGridDB search and cache locally."""
        resolved_sgdb_id = steamgriddb_id
        chosen_cover = cover_url
        chosen_hero = hero_url
        chosen_logo = logo_url

        if auto_fetch and self.has_api_key and not (chosen_cover and chosen_hero and chosen_logo):
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    if resolved_sgdb_id is None:
                        search_payload = await self._get_json(
                            client, f"/search/autocomplete/{quote(title, safe='')}"
                        )
                        matches = search_payload.get("data", [])
                        if not matches:
                            cleaned = _clean_search_title(title)
                            if cleaned and cleaned.lower() != title.strip().lower():
                                search_payload = await self._get_json(
                                    client, f"/search/autocomplete/{quote(cleaned, safe='')}"
                                )
                                matches = search_payload.get("data", [])
                        if matches:
                            resolved_sgdb_id = int(matches[0]["id"])

                    if resolved_sgdb_id is not None:
                        covers, heroes, logos = await self.fetch_assets_for_game(
                            client, resolved_sgdb_id, limit_per_type=1
                        )
                        if not chosen_cover and covers:
                            chosen_cover = covers[0].url
                        if not chosen_hero and heroes:
                            chosen_hero = heroes[0].url
                        if not chosen_logo and logos:
                            chosen_logo = logos[0].url
            except Exception as exc:
                logger.warning("SteamGridDB auto-fetch skipped for %r: %s", title, exc)

        cover_rel = await self.cache_image(chosen_cover, slug, "cover") if chosen_cover else None
        hero_rel = await self.cache_image(chosen_hero, slug, "hero") if chosen_hero else None
        logo_rel = await self.cache_image(chosen_logo, slug, "logo") if chosen_logo else None
        return resolved_sgdb_id, cover_rel, hero_rel, logo_rel
