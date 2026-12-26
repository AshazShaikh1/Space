# Development Roadmap

## Phase 1: Python Backend & SQLite Foundation
**Goal:** Working FastAPI server that manages games, downloads artwork locally, and exposes clean REST endpoints.
* [x] Initialize `backend/` with FastAPI, Uvicorn, SQLite (`library.db`), and `httpx`.
* [x] Implement database models (`games`, `game_assets`, `play_sessions`, `save_backups`).
* [x] Build `scraper.py` using SteamGridDB API v2 to search titles and download vertical covers, wide heroes, and transparent logos into `data/media/`.
* [x] Serve `data/media/` as static files so the frontend loads all images locally at instant speed.
* [x] Test all CRUD and scraper routes via FastAPI's `/docs` Swagger UI.

## Phase 2: Process Watcher & Save-File Backup Engine
**Goal:** Accurate playtime tracking and automatic post-session save backups for standalone installs.
* [x] Build `launcher.py` using `subprocess.Popen` to boot the game `.exe` with optional launch flags.
* [x] Implement `psutil` process tree tracking (handles repack splash screens/launchers that spawn a child game `.exe` and exit early).
* [x] Calculate elapsed session time upon game exit and update `play_sessions` + `games.total_playtime_seconds`.
* [x] Build automatic `.zip` save backup function triggered immediately after process exit, keeping the latest 10 backups per game.
* [x] Add one-click save restore endpoint with automatic pre-restore safety backup.

## Phase 3: Big-Art Fullscreen React UI & Animations
**Goal:** Console-grade, 60fps Steam Big Picture-inspired UI with full keyboard and controller support.
* [x] Scaffold React + TypeScript + Tailwind CSS + Framer Motion frontend.
* [x] Build **Home Showcase View**: Fullscreen cross-fading `HeroBackdrop`, transparent `HeroInfo` overlay, and spring-animated bottom `GameCarousel`.
* [x] Build **Full Grid View** (`Tab` toggle) with instant filters (`S/A/B/C Tiers`, `Installed`, `Playing`, `Completed`, `Archived`).
* [x] Build **`+ Add Game` Modal** with `.exe` selection, SteamGridDB artwork picker, and save-folder path setup.
* [x] Build **Game Detail Drawer** for personal notes, tier/status tagging, session history, and one-click save backup/restore.
* [x] Implement `useKeyboardNav` (`Arrows`, `Enter`, `Esc`, `Tab`) and `useGamepad` (Xbox/PlayStation controller support).

## Phase 4: Tauri v2 Desktop Shell & Optimization
**Goal:** Package into a native, low-RAM Windows desktop app that auto-starts the Python backend silently.
* [x] Wrap React frontend inside Tauri v2 (`src-tauri/`) configured for borderless fullscreen / toggleable windowed mode (`F11`).
* [x] Configure Tauri to spawn the FastAPI backend automatically on launch and terminate it cleanly when the app closes.
* [x] Minimize/hide Tauri window automatically while a game is running so 0% GPU/CPU resources are wasted during gameplay, then restore focus with a session summary toast when the game exits.

## Phase 5: Future Expansion (Physical SD-Card Cartridges — Deferred)
**Goal:** Connect physical SD cards inserted into the laptop's built-in SD slot to the finished library.
* [ ] Add Windows drive-mount listener (`win32api` / `psutil.disk_partitions`) to detect newly inserted SD cards.
* [ ] Add **"Bind to SD Card"** button inside the Game Detail Drawer to write a `cartridge.json` key onto the card.
* [ ] Trigger console pop-up animation and auto-jump/auto-launch when a game cartridge SD card is inserted.
