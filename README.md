
<div align="center">

# S P A C E

**Your games. Your library. Your space.**

A minimalist, console-inspired desktop game launcher, playtime tracker, tier board, and save backup manager for Windows.

<br>

![Platform](https://img.shields.io/badge/Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-22C55E?style=for-the-badge)

![Tauri](https://img.shields.io/badge/Tauri_v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)

<br>

[Download](#-quick-download) ·
[Features](#-features) ·
[Developer Setup](#-developer-setup) ·
[Controls](#-controls) ·
[Project Structure](#-project-structure)

</div>

---

## ↓ Quick Download

**Get up and running in three simple steps.**

1. Go to the **Releases** page of this repository and download the latest Windows installer (`Space_*_x64-setup.exe` or `.msi`).
2. Run the installer — it bundles the frontend, Tauri desktop shell, and standalone backend (`space-backend.exe`).
3. Launch **Space**.

> [!NOTE]
> No Python or Node.js setup is required when using the installer.

Your local library database, cached artwork, and save backups are stored in:

```text
%LOCALAPPDATA%\Space\data
```

> [!TIP]
> Configure **multiple game folders** (across `C:\`, `D:\`, `E:\`, etc.), **Browse...** for files/folders, and add your free SteamGridDB API key from [steamgriddb.com/profile/preferences/api](https://www.steamgriddb.com/profile/preferences/api) directly inside the in-app **Settings** modal (top-right gear icon) — no manual `.env` editing required.

### One-Click From Source

If you cloned or downloaded the repository ZIP, simply double-click:

```text
Start Space.bat
```

The script automatically:

- Checks for Python 3.11+ and Node.js 20+.
- Creates `backend\.venv`.
- Installs dependencies.
- Generates `backend\.env`.
- Launches Space in desktop Tauri mode if Rust/Cargo is installed, or browser mode at `http://127.0.0.1:5173`.

---

## ✦ Features

### Your Library

#### Curated Home Screen

A console-inspired home screen featuring:

- Your **2 most recently played games**.
- Up to **3 favorites**.
- A **2×2 Live Cover Mosaic** `All Games` card.
- Full-bleed hero artwork and game logos.

#### All Games & Custom Categories

A fast, in-place library grid with live search, custom categories, and built-in filters:

`All` · `Installed` · `Uninstalled` · `PC` · `ROM / Emulated`

Uninstalled titles are subtly dimmed so you can spot what's installed at a glance while still recognizing the artwork.

#### Tier Ranking Board

Organize your games into personal tiers:

| Tier | Rank |
| :---: | :--- |
| **S** | S Tier |
| **A** | A Tier |
| **B** | B Tier |
| **C** | C Tier |
| **U** | Unranked |

- Drag games across tiers.
- Reorder individual positions inside each tier (e.g. move #3 to #2).
- Ranking order persists in SQLite.
- Keyboard support: `Shift + ←/→`, `[` / `]`, `S/A/B/C/U`.
- Controller support: `LB/RB`, `LT/RT`.

---

### Store Integration

#### Keyless Steam & Epic Games Import

| Store | Integration |
| :--- | :--- |
| **Steam** | Scans local installed manifests (`appmanifest_*.acf`) and optionally your public Steam profile XML. No Web API key required. |
| **Epic Games** | One-time OAuth code sync via `legendary-gl`, plus local manifest detection. |

**Steam**

- Redistributables (`Steamworks Shared`, Proton) are skipped automatically.
- An optional Web API key is available under *Advanced* for private profiles.

**Epic Games**

Local manifests are detected from:

```text
%PROGRAMDATA%\Epic\EpicGamesLauncher\Data\Manifests
```

#### Automatic Reinstall / Uninstall Detection

Space scans the following sources on startup and every hour (or anytime via **Settings → Recheck Installed / Scan Folders Now**):

- All configured **Game Folders** (auto-discovers existing `C:/D:/E:/F:\Games` & `XboxGames` on first run, including nested multi-game collection folders and ROMs such as `Pokemon/`).
- Steam manifests.
- Epic Games manifests.

Games automatically switch between `Installed` and `Uninstalled` without touching the network.

---

### Play Your Way

#### PC & Emulator Support

| Platform | Supported Launch Method |
| :--- | :--- |
| Native PC | Game executables |
| Steam | `steam://` URIs |
| Epic Games | `com.epicgames.launcher://` URIs |
| Game Boy Advance | `.gba` via **mGBA** |
| Nintendo DS | `.nds` / `.zip` via **melonDS** |

#### Full Keyboard & Controller Support

Navigate every screen without a mouse.

- Automatic Xbox button glyph detection (`A/B/X/Y/LB/RB/LT/RT/Menu`).
- Automatic PlayStation button glyph detection (`×/○/□/△/L1/R1/L2/R2/Options`).
- Right Stick scrolling.
- Hold-to-repeat D-pad navigation.

See the complete [Controls](#-controls) reference below.

---

### Performance & Game Saves

#### Eco Zero-VRAM & Minimize Modes

Optionally tears down the launcher shell via a lightweight Win32 watcher (`eco_watcher.py`) while heavy 3D games run and relaunches it on exit.

#### Playtime Tracking & Save Backups

- Logs gameplay sessions.
- Automatically detects common save directories.
- Creates timestamped ZIP backups on game exit.
- Retains the latest **10 backups**.
- Creates a pre-restore safety backup before restoring older snapshots.

---

## ⚙ Developer Setup

### 01 — Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

#### Environment Variables

Optional configuration in `backend/.env`:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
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

### 02 — Frontend & Tauri Desktop

Install dependencies:

```powershell
npm install
```

Choose your development mode:

| Command | Description |
| :--- | :--- |
| `npm run tauri dev` | Desktop window with Vite HMR |
| `npm run dev` | Browser mode (proxies `/api` and `/media` to 8742) |
| `npm run build` | Type-check and build production bundle into `dist/` |

### 03 — Tests

```powershell
pytest backend/tests/test_api.py -v
```

### 04 — Building a Public Release

Push a version tag:

```powershell
git tag v0.1.1
git push origin v0.1.1
```

GitHub Actions (`.github/workflows/release.yml`) automatically:

1. Bundles the Python backend into `space-backend.exe` with PyInstaller.
2. Builds the Tauri Windows NSIS (`.exe`) and MSI installers with the backend embedded.
3. Publishes them directly to the GitHub Release page.

---

## ◈ Controls

### Keyboard

<details open>
<summary><b>Global & Navigation</b></summary>

<br>

| Context | Key | Action |
| :--- | :--- | :--- |
| Global | <kbd>Ctrl</kbd> + <kbd>Space</kbd> | Open Add Game modal |
| Global | <kbd>/</kbd> | Toggle Search |
| Global | <kbd>Tab</kbd> | Toggle All Games / Home |
| Global | <kbd>F11</kbd> | Toggle fullscreen |
| Home / Library | <kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Navigate zones and cards |
| Home / Details | <kbd>Enter</kbd> | Activate selected card or button |
| Overlays | <kbd>Esc</kbd> | Close overlay or cancel search |

</details>

<details open>
<summary><b>Game Actions & Ranking</b></summary>

<br>

| Context | Key | Action |
| :--- | :--- | :--- |
| Game Focus | <kbd>P</kbd> | Play or Stop |
| Game Focus | <kbd>D</kbd> | Details |
| Game Focus | <kbd>F</kbd> | Favorite |
| All Games | <kbd>C</kbd> | Assign custom categories |
| Ranking | <kbd>S</kbd> <kbd>A</kbd> <kbd>B</kbd> <kbd>C</kbd> <kbd>U</kbd> | Move focused game to tier (`1`–`4` / `0` also work) |
| Ranking | <kbd>Shift</kbd> + <kbd>←</kbd> / <kbd>→</kbd> or <kbd>[</kbd> / <kbd>]</kbd> | Reorder focused game inside its tier |

</details>

### Controller

<details open>
<summary><b>Xbox & PlayStation Controls</b></summary>

<br>

| Xbox | PlayStation | Action |
| :---: | :---: | :--- |
| D-Pad / Left Stick | D-Pad / Left Stick | Navigate |
| Right Stick | Right Stick | Scroll lists and panels |
| <kbd>A</kbd> | <kbd>×</kbd> | Confirm / Launch / Open |
| <kbd>B</kbd> | <kbd>○</kbd> | Back / Close |
| <kbd>X</kbd> | <kbd>□</kbd> | Details (Home) · Play/Stop (All Games) |
| <kbd>Y</kbd> | <kbd>△</kbd> | Toggle Favorite |
| <kbd>LB</kbd> / <kbd>RB</kbd> | <kbd>L1</kbd> / <kbd>R1</kbd> | Switch Tabs / Filters · Reorder inside Tier (Ranking) |
| <kbd>LT</kbd> / <kbd>RT</kbd> | <kbd>L2</kbd> / <kbd>R2</kbd> | Promote / Demote Tier (Ranking) |
| <kbd>Menu</kbd> | <kbd>Options</kbd> | Add Game (Home) · Categories (All Games) · Manage (Details) |
| <kbd>View</kbd> | <kbd>Create</kbd> | Search (Home) · Store Import (All Games) |

</details>

---

## ▦ Project Structure

```text
Space/
│
├── .github/workflows/    # CI (pytest + build) and Windows Release packaging
│
├── backend/              # FastAPI API, launcher, watchers, DB, store importer
│   ├── main.py           # FastAPI app & REST endpoints (port 8742)
│   ├── run_server.py     # Standalone entrypoint for PyInstaller releases
│   ├── auto_sync.py      # Folder sync + hourly local/Steam/Epic install checks
│   ├── store_import.py   # Keyless Steam & Epic (legendary) library sync
│   ├── launcher.py       # Process launching, URI launch, & save ZIP backups
│   ├── eco_watcher.py    # Zero-VRAM background session watcher
│   ├── save_detector.py  # Save folder heuristics & recursive PC/ROM scanner
│   ├── scraper.py        # SteamGridDB v2 client & Pillow image downscaler
│   └── tests/            # Pytest suite (19 tests)
│
├── scripts/
│   └── setup.ps1         # One-click Windows environment setup script
│
├── Start Space.bat       # Double-click launcher from source
│
├── src/                  # React 19 + TypeScript frontend (Vite port 5173)
│   ├── api/              # Typed API client & formatting helpers
│   ├── components/       # HUD, Hero, Carousel, All Games, Details, Ranking, Settings, Modals
│   └── hooks/            # Keyboard & Gamepad navigation hooks
│
└── src-tauri/            # Tauri v2 config & Rust shell (auto-spawns backend)
```

---

## License

Space is licensed under the [MIT License](LICENSE).

---

<div align="center">

### S P A C E

*Your games. Your library. Your space.*

![Windows](https://img.shields.io/badge/Made_for-Windows-0078D6?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)

[Back to top](#s-p-a-c-e)

</div>
