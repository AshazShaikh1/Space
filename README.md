# Space

A minimalist, console-inspired desktop game launcher, playtime tracker, tier board, and save backup manager for Windows — built with **Tauri v2**, **React 19**, **Tailwind CSS v4**, and **FastAPI**.

![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square)
![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)

---

## Quick Download (One Click)

1. Go to the **Releases** page of this repository and download the latest Windows installer (`Space_*_x64-setup.exe` or `.msi`).
2. Run the installer — it bundles the frontend, Tauri desktop shell, and standalone backend (`space-backend.exe`) with **no Python or Node setup required**.
3. Launch **Space**. Your local library database, cached artwork, and save backups are stored in `%LOCALAPPDATA%\Space\data`.

> **Tip:** To enable automatic cover/hero/logo fetching from SteamGridDB, grab a free API key at [steamgriddb.com/profile/preferences/api](https://www.steamgriddb.com/profile/preferences/api) and save it in `%LOCALAPPDATA%\Space\data\.env` as `STEAMGRIDDB_API_KEY=your_key`.

### One-Click From Source (No Installer)

If you cloned or downloaded the repo ZIP:

- Double-click **`Start Space.bat`**.
- It checks for Python 3.11+ and Node.js 20+, creates `backend\.venv`, installs dependencies, generates `backend\.env`, and launches Space (desktop Tauri mode if Rust/Cargo is installed, or browser mode at `http://127.0.0.1:5173`).

---

## Features

- **Curated Home Screen**: Shows your **2 most recently played games**, up to **3 favorites**, and a **2×2 Live Cover Mosaic `All Games`** card against full-bleed hero artwork and logos.
- **All Games Library & Custom Categories**: Fast in-place library grid with live search, built-in filters (`All`, `Installed`, `Uninstalled`, `PC`, `ROM / Emulated`), and custom categories. Uninstalled titles are subtly dimmed so you can spot what's installed at a glance while still recognizing the artwork.
- **Tier Ranking Board (`S / A / B / C / Unranked`)**: Drag games across tiers **and reorder individual positions inside each tier** (e.g. move #3 to #2). Order persists in SQLite. Also supports keyboard (`Shift + ←/→`, `[`/`]`, `S/A/B/C/U`) and controller (`LB/RB`, `LT/RT`).
- **Full Keyboard & Controller Support**: Navigate every screen without a mouse — automatic Xbox (`A/B/X/Y/LB/RB/LT/RT/Menu`) and PlayStation (`×/○/□/△/L1/R1/L2/R2/Options`) button glyph detection, Right Stick scrolling, and hold-to-repeat D-pad navigation.
- **Keyless Steam & Epic Games Import**:
  - **Steam**: Scans local installed manifests (`appmanifest_*.acf`) and optionally your public Steam profile XML (**no Web API key required**). Redistributables (`Steamworks Shared`, Proton) are skipped automatically. Optional Web API key lives under *Advanced* for private profiles.
  - **Epic Games**: One-time OAuth code sync via `legendary-gl`, plus local manifest detection (`%PROGRAMDATA%\Epic\EpicGamesLauncher\Data\Manifests`).
- **Automatic Reinstall / Uninstall Detection**: Scans `SPACE_GAMES_DIR` (including nested multi-game collection folders and ROMs like `Pokemon/`), Steam manifests, and Epic manifests on startup and every hour — automatically toggling games between `Installed` and `Uninstalled` without touching network.
- **PC & Emulator Support**: Launches native PC executables, `steam://` / `com.epicgames.launcher://` URIs, GBA ROMs (`.gba`) via **mGBA**, and DS ROMs (`.nds` / `.zip`) via **melonDS**.
- **Eco Zero-VRAM & Minimize Modes**: Optionally tears down the launcher shell via a lightweight Win32 watcher (`eco_watcher.py`) while heavy 3D games run and relaunches it on exit.
- **Playtime Tracking & Save Backups**: Logs sessions, auto-detects common save directories, creates timestamped ZIP backups on exit (retaining the latest 10), and creates a pre-restore safety backup before restoring older snapshots.

---

## Manual Developer Setup

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Optional environment variables in `backend/.env`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `STEAMGRIDDB_API_KEY` | *(empty)* | Free key for automatic SteamGridDB cover/hero/logo artwork |
| `STEAM_API_KEY` | *(empty)* | Optional fallback for private Steam profiles |
| `SPACE_GAMES_DIR` | `C:\Games` | Local folder scanned for PC games and ROM collections |
| `SPACE_DOWNLOADS_DIR` | `C:\GameDownload` | Optional downloads folder surfaced in Add Game |
| `SPACE_INSTALL_CHECK_INTERVAL` | `3600` | Background reinstall/uninstall check interval (seconds) |
| `SPACE_AUTO_SYNC` | `1` | Set to `0` to disable background folder scanning |

Start the backend from the repository root:

```powershell
uvicorn backend.main:app --host 127.0.0.1 --port 8742 --reload
```

### 2. Frontend & Tauri Desktop

```powershell
npm install
npm run tauri dev   # Desktop window with Vite HMR
npm run dev         # Browser mode (proxies /api and /media to 8742)
npm run build       # Type-check and build production bundle into dist/
```

### 3. Tests

```powershell
pytest backend/tests/test_api.py -v
```

### 4. Building a Public Release

Push a version tag (e.g. `git tag v0.1.0 && git push origin v0.1.0`). GitHub Actions (`.github/workflows/release.yml`) automatically:
1. Bundles the Python backend into `space-backend.exe` with PyInstaller.
2. Builds the Tauri Windows NSIS (`.exe`) and MSI installers with the backend embedded.
3. Publishes them directly to the GitHub Release page.

---

## Controls

### Keyboard

| Context | Key | Action |
| --- | --- | --- |
| Global | `Ctrl + Space` | Open Add Game modal |
| Global | `/` | Toggle Search |
| Global | `Tab` | Toggle All Games / Home |
| Global | `F11` | Toggle fullscreen |
| Home / Library | `←` `→` `↑` `↓` | Navigate zones and cards |
| Home / Details | `Enter` | Activate selected card or button |
| Game Focus | `P` / `D` / `F` | Play or Stop / Details / Favorite |
| All Games | `C` | Assign custom categories |
| Ranking | `S` / `A` / `B` / `C` / `U` | Move focused game to tier (`1`–`4` / `0` also work) |
| Ranking | `Shift + ←/→` or `[` / `]` | Reorder focused game inside its tier |
| Overlays | `Esc` | Close overlay or cancel search |

### Controller (Xbox / PlayStation)

| Input | Action |
| --- | --- |
| `D-Pad` / Left Stick | Navigate |
| Right Stick | Scroll lists and panels |
| `A` / `×` | Confirm / Launch / Open |
| `B` / `○` | Back / Close |
| `X` / `□` | Details (Home) · Play/Stop (All Games) |
| `Y` / `△` | Toggle Favorite |
| `LB/RB` / `L1/R1` | Switch Tabs / Filters · Reorder inside Tier (Ranking) |
| `LT/RT` / `L2/R2` | Promote / Demote Tier (Ranking) |
| `Menu` / `Options` | Add Game (Home) · Categories (All Games) · Manage (Details) |
| `View` / `Create` | Search (Home) · Store Import (All Games) |

---

## Project Structure

```text
Space/
├── .github/workflows/    # CI (pytest + build) and Windows Release packaging
├── backend/              # FastAPI API, launcher, watchers, DB, store importer
│   ├── main.py           # FastAPI app & REST endpoints (port 8742)
│   ├── run_server.py     # Standalone entrypoint for PyInstaller releases
│   ├── auto_sync.py      # Folder sync + hourly local/Steam/Epic install checks
│   ├── store_import.py   # Keyless Steam & Epic (legendary) library sync
│   ├── launcher.py       # Process launching, URI launch, & save ZIP backups
│   ├── eco_watcher.py    # Zero-VRAM background session watcher
│   ├── save_detector.py  # Save folder heuristics & recursive PC/ROM scanner
│   ├── scraper.py        # SteamGridDB v2 client & Pillow image downscaler
│   └── tests/            # Pytest suite (17 tests)
├── scripts/setup.ps1     # One-click Windows environment setup script
├── Start Space.bat       # Double-click launcher from source
├── src/                  # React 19 + TypeScript frontend (Vite port 5173)
│   ├── api/              # Typed API client & formatting helpers
│   ├── components/       # HUD, Hero, Carousel, All Games, Details, Ranking, Modals
│   └── hooks/            # Keyboard & Gamepad navigation hooks
└── src-tauri/            # Tauri v2 config & Rust shell (auto-spawns backend)
```

---

## License

[MIT](LICENSE)
