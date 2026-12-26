GET /api/games — List all games with cached asset URLs, playtime, tier, and status filters.

POST /api/games — Add a new game, trigger artwork download to /data/media/, and save to SQLite.

PATCH /api/games/{id} — Update tier rank, completion status, notes, .exe path, or installed/archived status.

POST /api/games/{id}/launch — Launch .exe via subprocess.Popen, monitor process tree with psutil in a background task, record play_sessions on exit, and trigger save backup.

GET /api/scraper/search?query=... — Search SteamGridDB for matching games and return candidate covers, heroes, and logos.

POST /api/games/{id}/backups — Manually trigger a .zip backup of save_folder_path.

POST /api/backups/{backup_id}/restore — Extract selected .zip snapshot back into the game's save_folder_path (creating a safety backup first).
