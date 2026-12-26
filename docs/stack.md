# Technical Stack & Architecture

## 1. Core Stack Overview

| Layer | Technology | Version / Notes | Why This Choice |
| :--- | :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** (`@tauri-apps/api`, `tauri`) | v2.13+ (Windows WebView2) | Uses native Windows WebView2 instead of bundling Chromium—keeps idle RAM around ~50 MB vs. Electron's ~300 MB. |
| **Frontend UI** | **React + TypeScript + Vite** | React 19 + Tailwind CSS | Fast component architecture, strict typing for game/session schemas, instant HMR during dev. |
| **Animation Engine** | **Framer Motion** | Latest | Hardware-accelerated spring physics, `AnimatePresence` hero cross-fades, and smooth carousel transitions. |
| **Backend API** | **Python + FastAPI + Uvicorn** | Python 3.12+ / FastAPI 0.165+ | Clean async REST API running locally on `127.0.0.1:8742` for OS operations, scraping, and file management. |
| **Database** | **SQLite + SQLAlchemy (or SQLModel)** | Local `library.db` file | Zero-config single-file database; easy to back up, inspect, and migrate. |
| **OS & Process Control** | **`psutil` + `subprocess`** | Python standard + `psutil` | Tracks game launch PIDs, child processes (for repack launchers), and exact playtime until exit. |
| **Artwork Scraper** | **`httpx` + SteamGridDB API v2** | Async HTTP client | Fetches vertical grids, wide heroes, and transparent logos and saves them to local `/media`. |

---

## 2. Folder Structure

```text
game-vault/
├── src-tauri/                  # Tauri v2 desktop window & sidecar config
│   ├── tauri.conf.json         # Fullscreen / borderless window & sidecar permissions
│   └── src/main.rs             # Minimal Rust entrypoint (spawns FastAPI sidecar)
├── src/                        # React + TypeScript Frontend
│   ├── components/
│   │   ├── HeroBackdrop.tsx    # Cross-fading background + gradient vignette
│   │   ├── HeroInfo.tsx        # Transparent logo, badges, Play button
│   │   ├── GameCarousel.tsx    # Bottom horizontal cover strip with spring physics
│   │   ├── GameGrid.tsx        # Full library grid view
│   │   ├── GameDetailModal.tsx # Notes, tier editor, session log, save restore
│   │   └── AddGameModal.tsx    # .exe picker + SteamGridDB art selector
│   ├── hooks/
│   │   ├── useGamepad.ts       # Xbox/PS controller polling via Gamepad API
│   │   └── useKeyboardNav.ts   # Arrow keys, Enter, Esc navigation
│   └── api/client.ts           # Typed fetch wrapper for FastAPI endpoints
├── backend/                    # Python FastAPI Backend
│   ├── main.py                 # FastAPI app, CORS, static /media mount
│   ├── database.py             # SQLite connection & SQLModel/SQLAlchemy models
│   ├── launcher.py             # subprocess launcher + psutil PID watcher + save zipper
│   ├── scraper.py              # SteamGridDB API v2 client & local image downloader
│   └── requirements.txt
└── data/                       # User-generated local data (gitignored)
    ├── library.db              # SQLite database
    ├── media/                  # Cached covers, heroes, and logos
    └── backups/                # Timestamped .zip save file snapshots
