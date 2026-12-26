import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ExternalLink, FolderOpen, KeyRound, Loader2, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { AppSettings, api } from "../api/client";
import { useGamepad } from "../hooks/useGamepad";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (title: string, subtitle?: string, variant?: "success" | "error") => void;
}

export function SettingsModal({ open, onClose, onSaved, onNotify }: SettingsModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  const [gamesDirs, setGamesDirs] = useState<string[]>([]);
  const [initialGamesDirs, setInitialGamesDirs] = useState<string[]>([]);
  const [downloadsDirs, setDownloadsDirs] = useState<string[]>([]);
  const [newGameDir, setNewGameDir] = useState("");
  const [newDownloadDir, setNewDownloadDir] = useState("");
  const [sgdbKey, setSgdbKey] = useState("");
  const [sgdbConfigured, setSgdbConfigured] = useState(false);

  const applySettings = (s: AppSettings) => {
    setGamesDirs(s.games_dirs);
    setInitialGamesDirs(s.games_dirs);
    setDownloadsDirs(s.downloads_dirs);
    setSgdbConfigured(s.steamgriddb_api_key_configured);
  };

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setSgdbKey("");
    setNewGameDir("");
    setNewDownloadDir("");
    api
      .getSettings()
      .then(applySettings)
      .catch((err) => onNotify("Failed to load settings", (err as Error).message, "error"))
      .finally(() => setLoading(false));
  }, [open, onNotify]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useGamepad({
    enabled: open,
    onBack: onClose,
  });

  const handleBrowseAdd = async (target: "games" | "downloads") => {
    try {
      const res = await api.pickPath("folder", target === "games" ? "Select Game Library Folder" : "Select Downloads Folder");
      if (!res.path) return;
      if (target === "games") {
        setGamesDirs((prev) => (prev.some((p) => p.toLowerCase() === res.path!.toLowerCase()) ? prev : [...prev, res.path!]));
      } else {
        setDownloadsDirs((prev) => (prev.some((p) => p.toLowerCase() === res.path!.toLowerCase()) ? prev : [...prev, res.path!]));
      }
    } catch (err) {
      onNotify("Folder picker unavailable", (err as Error).message, "error");
    }
  };

  const addManualDir = (target: "games" | "downloads") => {
    const raw = (target === "games" ? newGameDir : newDownloadDir).trim().replace(/^["']|["']$/g, "");
    if (!raw) return;
    if (target === "games") {
      setGamesDirs((prev) => (prev.some((p) => p.toLowerCase() === raw.toLowerCase()) ? prev : [...prev, raw]));
      setNewGameDir("");
    } else {
      setDownloadsDirs((prev) => (prev.some((p) => p.toLowerCase() === raw.toLowerCase()) ? prev : [...prev, raw]));
      setNewDownloadDir("");
    }
  };

  const mergedDirs = (list: string[], pending: string) => {
    const raw = pending.trim().replace(/^["']|["']$/g, "");
    if (!raw) return list;
    return list.some((p) => p.toLowerCase() === raw.toLowerCase()) ? list : [...list, raw];
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const nextGamesDirs = mergedDirs(gamesDirs, newGameDir);
      const nextDownloadsDirs = mergedDirs(downloadsDirs, newDownloadDir);
      const dirsChanged =
        nextGamesDirs.length !== initialGamesDirs.length ||
        nextGamesDirs.some((d, i) => d.toLowerCase() !== (initialGamesDirs[i] ?? "").toLowerCase());

      const payload: {
        games_dirs: string[];
        downloads_dirs: string[];
        steamgriddb_api_key?: string;
      } = {
        games_dirs: nextGamesDirs,
        downloads_dirs: nextDownloadsDirs,
      };
      if (sgdbKey.trim()) {
        payload.steamgriddb_api_key = sgdbKey.trim();
      }
      const updated = await api.updateSettings(payload);
      applySettings(updated);
      setSgdbKey("");
      setNewGameDir("");
      setNewDownloadDir("");

      if (dirsChanged) {
        const syncRes = await api.syncLibrary();
        onSaved();
        onNotify(
          "Settings Saved",
          syncRes.added.length > 0
            ? `Added ${syncRes.added.length} new game(s) from ${updated.games_dirs.length} folder(s)`
            : `Scanned ${updated.games_dirs.length} folder(s) — no new games found`
        );
      } else {
        onSaved();
        onNotify("Settings Saved", `${updated.games_dirs.length} game folder(s) active`);
      }
      onClose();
    } catch (err) {
      onNotify("Failed to save settings", (err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleScanNow = async () => {
    setSyncing(true);
    try {
      const nextGamesDirs = mergedDirs(gamesDirs, newGameDir);
      const nextDownloadsDirs = mergedDirs(downloadsDirs, newDownloadDir);
      setGamesDirs(nextGamesDirs);
      setDownloadsDirs(nextDownloadsDirs);
      setNewGameDir("");
      setNewDownloadDir("");
      await api.updateSettings({ games_dirs: nextGamesDirs, downloads_dirs: nextDownloadsDirs });
      const res = await api.syncLibrary();
      onSaved();
      onNotify(
        "Scan Complete",
        res.added.length > 0 ? `Added ${res.added.length} new game(s)` : "No new games found"
      );
    } catch (err) {
      onNotify("Scan failed", (err as Error).message, "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleRecheck = async () => {
    setRechecking(true);
    try {
      const nextGamesDirs = mergedDirs(gamesDirs, newGameDir);
      const nextDownloadsDirs = mergedDirs(downloadsDirs, newDownloadDir);
      setGamesDirs(nextGamesDirs);
      setDownloadsDirs(nextDownloadsDirs);
      setNewGameDir("");
      setNewDownloadDir("");
      await api.updateSettings({ games_dirs: nextGamesDirs, downloads_dirs: nextDownloadsDirs });
      const res = await api.recheckInstalled();
      onSaved();
      onNotify(
        "Install Check Complete",
        res.updated_count > 0
          ? `${res.reinstalled.length} reinstalled · ${res.uninstalled.length} uninstalled`
          : "All statuses up to date"
      );
    } catch (err) {
      onNotify("Recheck failed", (err as Error).message, "error");
    } finally {
      setRechecking(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#090B0F]/95 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <h2 className="text-sm font-medium uppercase tracking-[0.16em] text-white">Settings</h2>
              <button
                type="button"
                aria-label="Close Settings"
                onClick={onClose}
                className="cursor-pointer rounded-full p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="custom-scroll flex-1 space-y-6 overflow-y-auto p-6">
              {loading ? (
                <div className="flex items-center justify-center py-10">
                  <Loader2 className="h-5 w-5 animate-spin text-white/60" />
                </div>
              ) : (
                <>
                  {/* Game Folders */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-[0.16em] text-white/50">
                        Game Folders ({gamesDirs.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleBrowseAdd("games")}
                        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-white/80 hover:border-white/40 hover:text-white"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Browse...</span>
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {gamesDirs.map((dir) => (
                        <div
                          key={dir}
                          className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                        >
                          <span className="truncate font-mono text-white/85">{dir}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${dir}`}
                            onClick={() => setGamesDirs((prev) => prev.filter((p) => p !== dir))}
                            className="cursor-pointer text-white/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      {gamesDirs.length === 0 && (
                        <p className="text-xs text-white/35">No local game folders configured.</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newGameDir}
                        onChange={(e) => setNewGameDir(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addManualDir("games");
                          }
                        }}
                        placeholder="Paste folder path (e.g. D:\Games)"
                        className="flex-1 border-b border-white/20 bg-transparent py-1.5 font-mono text-xs text-white placeholder-white/25 focus:border-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => addManualDir("games")}
                        className="flex cursor-pointer items-center gap-1 rounded-full border border-white/15 px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-white/75 hover:border-white/35 hover:text-white"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>

                  {/* Downloads Folders */}
                  <div className="space-y-2.5 border-t border-white/10 pt-5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase tracking-[0.16em] text-white/50">
                        Downloads Folders (Optional)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleBrowseAdd("downloads")}
                        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-white/80 hover:border-white/40 hover:text-white"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Browse...</span>
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {downloadsDirs.map((dir) => (
                        <div
                          key={dir}
                          className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                        >
                          <span className="truncate font-mono text-white/85">{dir}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${dir}`}
                            onClick={() => setDownloadsDirs((prev) => prev.filter((p) => p !== dir))}
                            className="cursor-pointer text-white/40 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newDownloadDir}
                        onChange={(e) => setNewDownloadDir(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addManualDir("downloads");
                          }
                        }}
                        placeholder="Paste downloads path (e.g. D:\GameDownload)"
                        className="flex-1 border-b border-white/20 bg-transparent py-1.5 font-mono text-xs text-white placeholder-white/25 focus:border-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => addManualDir("downloads")}
                        className="flex cursor-pointer items-center gap-1 rounded-full border border-white/15 px-3 py-1 text-[11px] uppercase tracking-[0.12em] text-white/75 hover:border-white/35 hover:text-white"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>

                  {/* SteamGridDB API Key */}
                  <div className="space-y-2 border-t border-white/10 pt-5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.16em] text-white/50">
                        <KeyRound className="h-3.5 w-3.5" />
                        SteamGridDB API Key {sgdbConfigured ? "(Saved)" : "(Optional)"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void api.openExternalUrl("https://www.steamgriddb.com/profile/preferences/api")
                        }
                        className="flex cursor-pointer items-center gap-1 text-[11px] text-white/65 hover:text-white"
                      >
                        <span>Get Free Key</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                    <input
                      type="password"
                      value={sgdbKey}
                      onChange={(e) => setSgdbKey(e.target.value)}
                      placeholder={
                        sgdbConfigured
                          ? "Leave blank to keep saved key, or paste a new key"
                          : "Paste SteamGridDB API key for auto covers, heroes & logos"
                      }
                      className="w-full border-b border-white/20 bg-transparent py-2 font-mono text-xs text-white placeholder-white/25 focus:border-white focus:outline-none"
                    />
                  </div>

                  {/* Maintenance actions */}
                  <div className="flex flex-wrap items-center gap-2.5 border-t border-white/10 pt-5">
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void handleScanNow()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-4 py-1.5 text-[11px] uppercase tracking-[0.12em] text-white/85 hover:border-white/40 hover:text-white disabled:opacity-50"
                    >
                      {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      <span>Scan Folders Now</span>
                    </button>
                    <button
                      type="button"
                      disabled={rechecking}
                      onClick={() => void handleRecheck()}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.04] px-4 py-1.5 text-[11px] uppercase tracking-[0.12em] text-white/85 hover:border-white/40 hover:text-white disabled:opacity-50"
                    >
                      {rechecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                      <span>Recheck Installed</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-3 border-t border-white/10 px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-full border border-white/15 px-5 py-2 text-xs uppercase tracking-[0.14em] text-white/70 transition hover:border-white/35 hover:text-white"
              >
                Close
              </button>
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => void handleSave()}
                className="flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-6 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#07080B] transition hover:bg-white/90 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>Save Settings</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
