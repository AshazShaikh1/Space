# Project Concept: Custom Console-Grade PC Game Library

## 1. Vision
A personal, offline-first, full-screen PC game launcher inspired by **Steam Big Picture / SteamOS**, built specifically for standalone PC game installs (such as FitGirl repacks) and emulators.

Unlike standard PC folders or launchers that scatter shortcuts without tracking, this application treats every downloaded game like a curated console library—preserving lifetime play history, playtime, save file snapshots, personal tier rankings, and rich artwork in one unified interface.

*(Future Phase 2 Expansion: Physical SD-card "cartridge" integration via the laptop's built-in SD slot to launch or jump directly to games upon insertion.)*

---

## 2. Target Hardware & Constraints
* **Primary Machine:** Windows 11 laptop (AMD Ryzen 5 5600H, NVIDIA RTX 3050 4GB VRAM, 8GB System RAM).
* **Resource Budget:** Must remain ultra-lightweight (~40–80 MB idle RAM) while minimized or idle in the background so heavy games (*Red Dead Redemption 2*, *Control*, *Elden Ring*) retain maximum system memory and VRAM.
* **Offline-First:** Once game metadata and artwork are scraped, the entire library, cover art, hero banners, logos, and save backups must operate 100% locally without internet access.

---

## 3. Core Features (Version 1 — Software Only)

### A. Unified Lifetime Library (Installed + Archived)
* Add any standalone `.exe` (PC games) or emulator ROM shortcut.
* Track **lifetime history**: Games remain in the library even after uninstalling to free up SSD space, toggled cleanly between **`Installed (Ready)`** and **`Archived (Uninstalled)`** states.

### B. Automated Artwork & Metadata Scraper
* On adding a game, query **SteamGridDB API v2** (and optional IGDB/RAWG fallback) to automatically fetch and cache locally:
  * Vertical Cover Grid (`600x900`)
  * Wide Hero Banner (`1920x620` / `3840x1240`)
  * Transparent Game Logo PNG
  * Release year, developer, genre tags, and short synopsis.
* Manual override support to swap any cover/hero image with a local file.

### C. Automatic Playtime & Process Tracking
* Clicking **Play** launches the target `.exe` with optional custom launch arguments (e.g., `-vulkan`, `-dx11`).
* Background process monitor (`psutil`) tracks the game's PID—including child processes spawned by repack splash launchers—until the game closes.
* Automatically records exact session duration, updates **Total Playtime**, and logs **Last Played** timestamps.

### D. Automated Save-File Backup & Restore Engine
* Each game entry maps to its local Windows save directory (e.g., `Documents`, `AppData\Local`, `AppData\Roaming`, `Saved Games`).
* **Auto-Backup on Exit:** The moment a game closes, the backend automatically compresses the save folder into a timestamped `.zip` archive inside a dedicated `/backups/<game_slug>/` directory (retaining the last N snapshots to save disk space).
* **One-Click Restore:** Restore any previous save snapshot directly from the game's detail view.

### E. Personal Curation & Tier System
* **Completion Status:** `Playing`, `Completed`, `100%`, `Backlog`, `Dropped`.
* **Personal Tier Rank:** `S`, `A`, `B`, `C`, or `Unranked`.
* **Personal Notes:** Short markdown/text field for build notes, graphics tweaks, or personal review thoughts.
* **Custom Collections / Shelves:** Filter by Tier (`S-Tier Favorites`), Status (`Currently Playing`), or Platform (`PC`, `GBA / Emulators`).
