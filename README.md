# Space

A minimalist, console-inspired desktop game launcher, playtime tracker, tier board, and save backup manager for Windows — built with **Tauri v2**, **React 19**, **Tailwind CSS v4**, and **FastAPI**.

---

## Features

- **Curated Home Experience**: Displays your **2 most recently played games**, up to **3 favorites**, and a **2×2 Live Cover Mosaic `All Games`** card against full-bleed hero artwork and logos.
- **All Games Overlay & Custom Categories**: Smooth in-place library browser with instant search, built-in filters (`All`, `Installed`, `Uninstalled`, `PC`, `ROM / Emulated`), and user-created custom categories.
- **Personal Tier Ranking (`S / A / B / C / Unranked`)**: Drag-and-drop and keyboard-driven tier board that opens new games in `Unranked` and remembers your saved ranks.
- **Keyboard & Gamepad First**: Navigate the entire app without touching the mouse — including `/` to toggle search on/off, `Ctrl + Space` to add games, arrow-key zone navigation, and clean white-text focus highlights.
- **PC & Emulator Support**: Launches native PC executables as well as GBA (`.gba`) via **mGBA** and Nintendo DS (`.nds` / zipped ROMs) via **melonDS**, with automatic ROM/game discovery and folder sync (`SPACE_GAMES_DIR`).
- **Eco Zero-VRAM & Minimize Modes**: Automatically frees GPU/UI VRAM while heavy 3D games run by closing the desktop shell under a lightweight Python watcher (`eco_watcher.py`) and relaunching it on exit — or minimizes the window for lightweight/emulated titles.
- **Playtime & Save Snapshots**: Tracks active process trees, logs play sessions, auto-detects common save folders, creates automatic ZIP save backups on exit (retaining the latest 10 snapshots), and creates a safety backup before restoring older saves.
- **SteamGridDB Artwork**: Fetches cover, hero, and logo assets automatically or via the Add Game / Manage search picker.

---

## Tech Stack

- **Desktop Shell**: Tauri v2 (`src-tauri/`)
- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Framer Motion, Embla Carousel, `@dnd-kit/core`, Lucide Icons
- **Backend**: FastAPI, SQLAlchemy 2, SQLite, Pydantic Settings, HTTPX, `psutil`

---

## Project Structure

```text
Space/
├── backend/              # FastAPI API, launcher, process/eco watchers, DB & auto-sync
│   ├── main.py           # FastAPI app entrypoint (default port 8742)
│   ├── auto_sync.py      # Scans local game & download directories
│   ├── eco_watcher.py    # Zero-VRAM background session watcher
│   ├── launcher.py       # Process launching, tracking, & save ZIP backups
│   ├── save_detector.py  # Save directory & local folder heuristics
│   ├── scraper.py        # SteamGridDB artwork integration
│   ├── .env.example      # Example environment config
│   └── tests/            # Pytest API & launcher tests
├── src/                  # React + TypeScript frontend (Vite dev port 5173)
│   ├── api/              # Backend API client
│   ├── components/       # HUD, Hero, Carousel, All Games, Details, Ranking, Modals
│   └── hooks/            # Keyboard & Gamepad navigation hooks
├── src-tauri/            # Tauri v2 configuration & Rust shell
└── docs/                 # Architecture & UI design notes
```

---

## Getting Started

### 1. Backend Setup

Create a virtual environment, install Python dependencies, and configure `backend/.env`:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Edit `backend/.env` and add your SteamGridDB API key (optional, required for online artwork search):

```env
STEAMGRIDDB_API_KEY=your_api_key_here
# SPACE_GAMES_DIR=C:\Games
# SPACE_DOWNLOADS_DIR=C:\GameDownload
```

Start the FastAPI backend from the repository root:

```powershell
uvicorn backend.main:app --host 127.0.0.1 --port 8742 --reload
```

### 2. Frontend / Desktop App

Install Node dependencies from the repository root:

```powershell
npm install
```

Run in desktop mode (Tauri + Vite):

```powershell
npm run tauri dev
```

Or run the web frontend in a browser (with `/api` and `/media` proxied to `127.0.0.1:8742`):

```powershell
npm run dev
```

Build commands:

```powershell
npm run build        # Type-check and build Vite bundle into dist/
npm run tauri build  # Build standalone desktop installer
```

### 3. Running Backend Tests

```powershell
pytest backend/tests/test_api.py -v
```

---

## Keyboard Shortcuts

| Context | Key | Action |
| --- | --- | --- |
| Global | `Ctrl + Space` | Open Add Game modal |
| Global | `/` | Toggle Search open / closed |
| Global | `F11` | Toggle fullscreen |
| Home / Library | `←` `→` `↑` `↓` | Move between Top Nav, Hero actions, and Carousel / Grid |
| Home / Details | `Enter` | Activate selected card or button |
| Game Focus | `P` | Play / Stop focused game |
| Game Focus | `D` | Open Game Details |
| Game Focus | `F` | Toggle Favorite |
| All Games | `C` | Assign custom categories |
| Ranking | `S` / `A` / `B` / `C` / `U` | Move focused game to tier (`1`–`4` / `0` also supported) |
| Overlays / Search | `Esc` | Close active overlay / cancel search |

---

## Publishing Notes

`.gitignore` excludes `backend/.env`, `data/` (local SQLite DB, cached artwork, and save backups), `backend/.venv/`, `node_modules/`, `dist/`, and `src-tauri/target/` so personal keys and local game data stay out of Git history.
