/** Typed API client and formatting helpers for Space backend. */

export type InstallStatus = "installed" | "archived";
export type CompletionStatus = "playing" | "completed" | "100%" | "backlog" | "dropped";
export type TierRank = "S" | "A" | "B" | "C" | "Unranked";
export type PlatformType = "PC" | "GBA" | "Emulated";
export type LaunchMode = "auto" | "eco" | "minimize";

export interface Category {
  id: number;
  name: string;
  slug: string;
}

export interface GameAssets {
  steamgriddb_id: number | null;
  cover_path: string | null;
  hero_path: string | null;
  logo_path: string | null;
  cover_url: string | null;
  hero_url: string | null;
  logo_url: string | null;
}

export interface PlaySession {
  id: number;
  game_id: number;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
}

export interface SaveBackup {
  id: number;
  game_id: number;
  zip_path: string;
  file_size_bytes: number | null;
  created_at: string;
}

export interface Game {
  id: number;
  title: string;
  slug: string;
  exe_path: string;
  launch_args: string;
  save_folder_path: string;
  install_status: InstallStatus;
  completion_status: CompletionStatus;
  tier_rank: TierRank;
  tier_order: number;
  platform: PlatformType;
  launch_mode: LaunchMode;
  is_favorite: boolean;
  categories: Category[];
  synopsis: string;
  release_year: number | null;
  notes: string;
  total_playtime_seconds: number;
  last_played_at: string | null;
  created_at: string;
  assets: GameAssets | null;
}

export interface GameDetail extends Game {
  play_sessions: PlaySession[];
  save_backups: SaveBackup[];
}

export interface GameCreatePayload {
  title: string;
  exe_path: string;
  launch_args?: string;
  save_folder_path?: string;
  install_status?: InstallStatus;
  completion_status?: CompletionStatus;
  tier_rank?: TierRank;
  tier_order?: number;
  platform?: PlatformType;
  launch_mode?: LaunchMode;
  is_favorite?: boolean;
  category_ids?: number[];
  synopsis?: string;
  release_year?: number | null;
  notes?: string;
  steamgriddb_id?: number | null;
  cover_url?: string | null;
  hero_url?: string | null;
  logo_url?: string | null;
  auto_fetch_art?: boolean;
}

export type GameUpdatePayload = Partial<Omit<GameCreatePayload, "auto_fetch_art">>;

export interface ScraperAssetCandidate {
  id: number;
  url: string;
  thumb: string | null;
  width: number | null;
  height: number | null;
  mime: string | null;
}

export interface ScraperGameResult {
  steamgriddb_id: number;
  name: string;
  release_year: number | null;
  covers: ScraperAssetCandidate[];
  heroes: ScraperAssetCandidate[];
  logos: ScraperAssetCandidate[];
}

export interface ScraperSearchResponse {
  query: string;
  api_key_configured: boolean;
  results: ScraperGameResult[];
}

export interface SaveDetectionCandidate {
  path: string;
  source: string;
}

export interface SaveDetectionResponse {
  app_id: string | null;
  emulator: string | null;
  detected_save_path: string | null;
  candidates: SaveDetectionCandidate[];
}

export interface ScannedGameFolder {
  name: string;
  path: string;
  suggested_exe: string;
  detected_save_path: string;
  emulator: string;
  app_id: string;
  platform?: PlatformType;
}

export interface ScannedDownloadItem {
  name: string;
  path: string;
  kind: string;
}

export interface DirectoryScanResponse {
  installed_folders: ScannedGameFolder[];
  downloads: ScannedDownloadItem[];
}

export interface LaunchResponse {
  status: string;
  game_id: number;
  title: string;
  pid: number;
  started_at: string;
  launch_mode: "eco" | "minimize";
  teardown: boolean;
}

export interface CompletedSessionEvent {
  game_id: number;
  title: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  backup_id: number | null;
  backup_error: string | null;
}

export interface GameStatusResponse {
  game_id: number;
  running: boolean;
  pid: number | null;
  started_at: string | null;
  last_completed_session: CompletedSessionEvent | null;
}

export interface RestoreBackupResponse {
  restored_backup_id: number;
  restored_to: string;
  safety_backup: SaveBackup | null;
}

export interface SteamAccountInfo {
  steam_id: string;
  account_name: string;
  persona_name: string;
  auto_login: boolean;
}

export interface StoreStatusResponse {
  steam_accounts: SteamAccountInfo[];
  steam_api_key_configured: boolean;
  steam_installed_count: number;
  epic_installed_count?: number;
  epic_connected: boolean;
  epic_login_url: string;
}

export interface StoreImportResponse {
  store: string;
  total_found: number;
  imported_count: number;
  updated_count: number;
  skipped_count: number;
  titles: string[];
  warning?: string | null;
}

export interface RecheckInstalledResponse {
  reinstalled: string[];
  uninstalled: string[];
  updated_count: number;
  version: number;
}

export interface AppSettings {
  games_dirs: string[];
  downloads_dirs: string[];
  steamgriddb_api_key_configured: boolean;
  steam_api_key_configured: boolean;
  auto_sync_enabled: boolean;
  install_check_interval_seconds: number;
}

export interface AppSettingsUpdatePayload {
  games_dirs?: string[];
  downloads_dirs?: string[];
  steamgriddb_api_key?: string;
  steam_api_key?: string;
  auto_sync_enabled?: boolean;
  install_check_interval_seconds?: number;
}

const DIRECT_BACKEND = "http://127.0.0.1:8742";

function resolveBase(): string {
  if (typeof window === "undefined") return DIRECT_BACKEND;
  const { protocol, port } = window.location;
  // In Vite dev (port 5173), relative /api & /media paths proxy cleanly to 8742.
  if (port === "5173") return "";
  if (protocol === "tauri:" || protocol === "file:" || port !== "8742") {
    return DIRECT_BACKEND;
  }
  return "";
}

export function mediaUrl(relOrPath: string | null | undefined): string | null {
  if (!relOrPath) return null;
  if (relOrPath.startsWith("http://") || relOrPath.startsWith("https://")) return relOrPath;
  const normalized = relOrPath.startsWith("/media/") ? relOrPath : `/media/${relOrPath}`;
  return `${resolveBase()}${normalized}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${resolveBase()}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) message = data.detail;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  health: () =>
    request<{ status: string; app: string; api_key_configured: boolean; games_dir: string; downloads_dir: string }>(
      "/api/health"
    ),

  listGames: (params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
    return request<Game[]>(`/api/games${qs}`);
  },

  getGame: (id: number) => request<GameDetail>(`/api/games/${id}`),

  createGame: (payload: GameCreatePayload) =>
    request<Game>("/api/games", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateGame: (id: number, payload: GameUpdatePayload) =>
    request<Game>(`/api/games/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  reorderTier: (tierRank: TierRank, gameIds: number[]) =>
    request<{ status: string; updated_count: number }>("/api/games/reorder-tier", {
      method: "POST",
      body: JSON.stringify({ tier_rank: tierRank, game_ids: gameIds }),
    }),

  deleteGame: (id: number) =>
    request<void>(`/api/games/${id}`, {
      method: "DELETE",
    }),

  refreshArt: (id: number) =>
    request<Game>(`/api/games/${id}/refresh-art`, {
      method: "POST",
    }),

  launchGame: (
    id: number,
    options?: { eco_teardown?: boolean; relaunch_exe?: string | null; relaunch_cwd?: string | null }
  ) =>
    request<LaunchResponse>(`/api/games/${id}/launch`, {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    }),

  stopGame: (id: number) =>
    request<{ status: string; game_id: number; stopped_pids: number[] }>(`/api/games/${id}/stop`, {
      method: "POST",
    }),

  getGameStatus: (id: number) => request<GameStatusResponse>(`/api/games/${id}/status`),

  getRunningGames: () =>
    request<{ running: Array<{ game_id: number; title: string; pid: number; started_at: string }> }>(
      "/api/system/running"
    ),

  searchScraper: (query: string) =>
    request<ScraperSearchResponse>(`/api/scraper/search?query=${encodeURIComponent(query)}`),

  detectSave: (exePath?: string, title?: string) => {
    const qs = new URLSearchParams();
    if (exePath) qs.set("exe_path", exePath);
    if (title) qs.set("title", title);
    return request<SaveDetectionResponse>(`/api/system/detect-save?${qs.toString()}`);
  },

  scanDirectories: () => request<DirectoryScanResponse>("/api/system/scan"),

  syncLibrary: () =>
    request<{ added: string[]; reconciled?: RecheckInstalledResponse; version: number }>(
      "/api/system/sync",
      {
        method: "POST",
      }
    ),

  recheckInstalled: () =>
    request<RecheckInstalledResponse>("/api/system/recheck-installed", {
      method: "POST",
    }),

  getSyncStatus: () =>
    request<{
      version: number;
      recent_added: string[];
      recent_status_changes?: string[];
      auto_sync_enabled: boolean;
    }>("/api/system/sync-status"),

  getPendingSession: () =>
    request<{ session: CompletedSessionEvent | null }>("/api/system/pending-session"),

  createBackup: (gameId: number) =>
    request<SaveBackup>(`/api/games/${gameId}/backups`, {
      method: "POST",
    }),

  restoreBackup: (backupId: number) =>
    request<RestoreBackupResponse>(`/api/backups/${backupId}/restore`, {
      method: "POST",
    }),

  listCategories: () => request<Category[]>("/api/categories"),

  createCategory: (name: string) =>
    request<Category>("/api/categories", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  deleteCategory: (id: number) =>
    request<void>(`/api/categories/${id}`, {
      method: "DELETE",
    }),

  getStoreStatus: () => request<StoreStatusResponse>("/api/stores/status"),

  importSteam: (payload: {
    steam_id?: string;
    api_key?: string;
    save_api_key?: boolean;
    tag_category?: boolean;
    mode?: "auto" | "local" | "public" | "api";
  }) =>
    request<StoreImportResponse>("/api/stores/steam/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  importEpic: (payload: { auth_code?: string; tag_category?: boolean }) =>
    request<StoreImportResponse>("/api/stores/epic/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  openExternalUrl: (url: string) =>
    request<{ status: string }>("/api/system/open-url", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),

  getSettings: () => request<AppSettings>("/api/settings"),

  updateSettings: (payload: AppSettingsUpdatePayload) =>
    request<AppSettings>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  pickPath: (kind: "file" | "folder", title?: string) =>
    request<{ path: string | null }>("/api/system/pick-path", {
      method: "POST",
      body: JSON.stringify({ kind, title: title ?? (kind === "file" ? "Select executable or ROM" : "Select folder") }),
    }),
};

export function formatPlaytime(seconds: number): string {
  if (!seconds || seconds < 60) return `${Math.max(0, seconds)}s`;
  const hours = seconds / 3600;
  if (hours >= 1) return `${hours.toFixed(1)} hrs`;
  const mins = Math.round(seconds / 60);
  return `${mins} min`;
}

export function formatDurationShort(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seconds}s`;
}

export function formatLastPlayed(iso: string | null): string {
  if (!iso) return "Never played";
  const date = new Date(iso.endsWith("Z") ? iso : `${iso}Z`);
  if (Number.isNaN(date.getTime())) return "Recently";
  const diffDays = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 30) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export function formatBytes(bytes: number | null): string {
  if (!bytes) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
