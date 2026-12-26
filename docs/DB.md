CREATE TABLE games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    exe_path TEXT NOT NULL,
    launch_args TEXT DEFAULT '',
    save_folder_path TEXT DEFAULT '',
    install_status TEXT DEFAULT 'installed', -- 'installed' | 'archived'
    completion_status TEXT DEFAULT 'backlog', -- 'playing' | 'completed' | '100%' | 'backlog' | 'dropped'
    tier_rank TEXT DEFAULT 'Unranked',        -- 'S' | 'A' | 'B' | 'C' | 'Unranked'
    platform TEXT DEFAULT 'PC',               -- 'PC' | 'GBA' | 'Emulated'
    synopsis TEXT DEFAULT '',
    release_year INTEGER,
    notes TEXT DEFAULT '',
    total_playtime_seconds INTEGER DEFAULT 0,
    last_played_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE game_assets (
    game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
    steamgriddb_id INTEGER,
    cover_path TEXT,   -- Relative path in /data/media/
    hero_path TEXT,    -- Relative path in /data/media/
    logo_path TEXT     -- Relative path in /data/media/
);

CREATE TABLE play_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
    started_at DATETIME NOT NULL,
    ended_at DATETIME NOT NULL,
    duration_seconds INTEGER NOT NULL
);

CREATE TABLE save_backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
    zip_path TEXT NOT NULL,
    file_size_bytes INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
