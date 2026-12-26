import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CloudDownload,
  FolderDown,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Square,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  Category,
  CompletionStatus,
  GameDetail,
  InstallStatus,
  LaunchMode,
  PlatformType,
  TierRank,
  api,
  formatBytes,
  formatDurationShort,
  formatLastPlayed,
  formatPlaytime,
  mediaUrl,
} from "../api/client";
import { useGamepad } from "../hooks/useGamepad";
import { NavDirection, findSpatialTarget } from "../utils/spatialNav";

interface GameDetailPageProps {
  gameId: number | null;
  categories: Category[];
  isRunning: boolean;
  launching: boolean;
  stopping: boolean;
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: (gameId: number) => void;
  onLaunch: (gameId: number) => void;
  onStop: (gameId: number) => void;
  onNotify: (title: string, subtitle?: string, variant?: "success" | "error") => void;
}

const TIERS: TierRank[] = ["S", "A", "B", "C", "Unranked"];
const STATUSES: CompletionStatus[] = ["playing", "completed", "100%", "backlog", "dropped"];
const PLATFORMS: PlatformType[] = ["PC", "GBA", "Emulated"];

type DetailActionId = "play" | "install" | "backup" | "favorite" | "manage" | "restore";

export function GameDetailPage({
  gameId,
  categories,
  isRunning,
  launching,
  stopping,
  onClose,
  onUpdated,
  onDeleted,
  onLaunch,
  onStop,
  onNotify,
}: GameDetailPageProps) {
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [focusedBtnIdx, setFocusedBtnIdx] = useState(0);
  const actionRefs = useRef<Partial<Record<DetailActionId, HTMLButtonElement | null>>>({});

  const [saving, setSaving] = useState(false);
  const [refreshingArt, setRefreshingArt] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Editable fields inside Manage slide-over
  const [exePath, setExePath] = useState("");
  const [launchArgs, setLaunchArgs] = useState("");
  const [saveFolder, setSaveFolder] = useState("");
  const [installStatus, setInstallStatus] = useState<InstallStatus>("installed");
  const [completionStatus, setCompletionStatus] = useState<CompletionStatus>("backlog");
  const [tierRank, setTierRank] = useState<TierRank>("Unranked");
  const [platform, setPlatform] = useState<PlatformType>("PC");
  const [launchMode, setLaunchMode] = useState<LaunchMode>("auto");
  const [isFavorite, setIsFavorite] = useState(false);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<number[]>([]);
  const [synopsis, setSynopsis] = useState("");
  const [notes, setNotes] = useState("");

  const fetchDetail = useCallback(
    async (id: number) => {
      setLoading(true);
      try {
        const data = await api.getGame(id);
        setDetail(data);
        setExePath(data.exe_path);
        setLaunchArgs(data.launch_args);
        setSaveFolder(data.save_folder_path);
        setInstallStatus(data.install_status);
        setCompletionStatus(data.completion_status);
        setTierRank(data.tier_rank);
        setPlatform(data.platform);
        setLaunchMode(data.launch_mode ?? "auto");
        setIsFavorite(Boolean(data.is_favorite));
        setSelectedCategoryIds((data.categories ?? []).map((c) => c.id));
        setSynopsis(data.synopsis);
        setNotes(data.notes);
        setConfirmDelete(false);
      } catch (err) {
        onNotify("Failed to load game details", (err as Error).message, "error");
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (gameId !== null) {
      setManageOpen(false);
      setFocusedBtnIdx(0);
      void fetchDetail(gameId);
    } else {
      setDetail(null);
      setManageOpen(false);
    }
  }, [gameId, fetchDetail]);

  const handleToggleFavoriteQuick = useCallback(async () => {
    if (!detail) return;
    const next = !detail.is_favorite;
    setIsFavorite(next);
    setDetail((prev) => (prev ? { ...prev, is_favorite: next } : prev));
    try {
      await api.updateGame(detail.id, { is_favorite: next });
      onUpdated();
      onNotify(next ? "Added to Favorites" : "Removed from Favorites", detail.title);
    } catch (err) {
      onNotify("Could not update favorite", (err as Error).message, "error");
    }
  }, [detail, onUpdated, onNotify]);

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      await api.updateGame(detail.id, {
        exe_path: exePath,
        launch_args: launchArgs,
        save_folder_path: saveFolder,
        install_status: installStatus,
        completion_status: completionStatus,
        tier_rank: tierRank,
        platform,
        launch_mode: launchMode,
        is_favorite: isFavorite,
        category_ids: selectedCategoryIds,
        synopsis,
        notes,
      });
      onNotify("Changes saved", detail.title);
      onUpdated();
      await fetchDetail(detail.id);
      setManageOpen(false);
    } catch (err) {
      onNotify("Save failed", (err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshArt = async () => {
    if (!detail) return;
    setRefreshingArt(true);
    try {
      await api.refreshArt(detail.id);
      onNotify("Artwork Updated", detail.title);
      onUpdated();
      await fetchDetail(detail.id);
    } catch (err) {
      onNotify("Artwork fetch failed", (err as Error).message, "error");
    } finally {
      setRefreshingArt(false);
    }
  };

  const handleAutoDetectSave = async () => {
    if (!detail) return;
    try {
      const res = await api.detectSave(exePath, detail.title);
      if (res.detected_save_path) {
        setSaveFolder(res.detected_save_path);
        onNotify(
          "Save Folder Detected",
          `${res.emulator ? `${res.emulator} • ` : ""}${res.detected_save_path}`
        );
      } else {
        onNotify("No save folder detected", "Enter the path manually", "error");
      }
    } catch (err) {
      onNotify("Detection failed", (err as Error).message, "error");
    }
  };

  const handleBackupNow = useCallback(async () => {
    if (!detail) return;
    setBackingUp(true);
    try {
      await api.createBackup(detail.id);
      onNotify("Save Backup Created", detail.title);
      await fetchDetail(detail.id);
    } catch (err) {
      onNotify("Backup failed", (err as Error).message, "error");
    } finally {
      setBackingUp(false);
    }
  }, [detail, fetchDetail, onNotify]);

  const handleRestore = useCallback(
    async (backupId: number) => {
      if (!detail) return;
      setRestoringId(backupId);
      try {
        const res = await api.restoreBackup(backupId);
        onNotify(
          "Save Restored",
          res.safety_backup ? "Pre-restore safety backup saved" : detail.title
        );
        await fetchDetail(detail.id);
      } catch (err) {
        onNotify("Restore failed", (err as Error).message, "error");
      } finally {
        setRestoringId(null);
      }
    },
    [detail, fetchDetail, onNotify]
  );

  const handleDelete = async () => {
    if (!detail) return;
    try {
      await api.deleteGame(detail.id);
      onNotify("Removed from Space", detail.title);
      onDeleted(detail.id);
      onClose();
    } catch (err) {
      onNotify("Delete failed", (err as Error).message, "error");
    }
  };

  const latestBackup = detail?.save_backups[0] ?? null;
  const isInstalled = detail?.install_status === "installed";
  const isStoreUri = Boolean(
    detail &&
      (detail.exe_path.startsWith("steam://") ||
        detail.exe_path.startsWith("com.epicgames.launcher://"))
  );

  const actionIds = useMemo<DetailActionId[]>(() => {
    const ids: DetailActionId[] = [];
    if (!isInstalled && isStoreUri) ids.push("install");
    if (isInstalled) ids.push("play");
    if (detail?.save_folder_path) ids.push("backup");
    ids.push("favorite", "manage");
    if (latestBackup) ids.push("restore");
    return ids;
  }, [isInstalled, isStoreUri, detail?.save_folder_path, latestBackup]);

  const focusedAction = actionIds[focusedBtnIdx] ?? null;

  useEffect(() => {
    if (focusedBtnIdx >= actionIds.length) {
      setFocusedBtnIdx(Math.max(0, actionIds.length - 1));
    }
  }, [actionIds.length, focusedBtnIdx]);

  const manageScrollRef = useRef<HTMLDivElement | null>(null);

  const activateFocusedAction = useCallback(() => {
    if (!detail) return;
    switch (focusedAction) {
      case "install":
        void api.openExternalUrl(detail.exe_path);
        break;
      case "play":
        if (isRunning) onStop(detail.id);
        else onLaunch(detail.id);
        break;
      case "backup":
        void handleBackupNow();
        break;
      case "favorite":
        void handleToggleFavoriteQuick();
        break;
      case "manage":
        setManageOpen(true);
        break;
      case "restore":
        if (latestBackup) void handleRestore(latestBackup.id);
        break;
    }
  }, [
    detail,
    focusedAction,
    isRunning,
    latestBackup,
    onStop,
    onLaunch,
    handleBackupNow,
    handleToggleFavoriteQuick,
    handleRestore,
  ]);

  const moveSpatialAction = useCallback(
    (dir: NavDirection) => {
      if (!focusedAction) return;
      const candidates = actionIds.map((id) => ({
        key: id,
        el: actionRefs.current[id] ?? null,
      }));
      const nextId = findSpatialTarget(actionRefs.current[focusedAction] ?? null, candidates, dir);
      if (nextId) {
        const nextIdx = actionIds.indexOf(nextId);
        if (nextIdx >= 0) {
          setFocusedBtnIdx(nextIdx);
          return;
        }
      }
      if (dir === "left") {
        setFocusedBtnIdx((i) => (i - 1 + actionIds.length) % actionIds.length);
      } else if (dir === "right") {
        setFocusedBtnIdx((i) => (i + 1) % actionIds.length);
      }
    },
    [focusedAction, actionIds]
  );

  // Full keyboard navigation inside Details & Manage
  useEffect(() => {
    if (gameId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (manageOpen) {
          setManageOpen(false);
        } else {
          onClose();
        }
        return;
      }

      if (manageOpen || !detail) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.composedPath()[0];
      if (
        target instanceof HTMLElement &&
        target.matches(":read-write, select, textarea, input")
      ) {
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveSpatialAction("left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        moveSpatialAction("right");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSpatialAction("down");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSpatialAction("up");
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void handleToggleFavoriteQuick();
      } else if (e.key === "p" || e.key === "P") {
        if (isInstalled) {
          e.preventDefault();
          if (isRunning) onStop(detail.id);
          else onLaunch(detail.id);
        }
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setManageOpen(true);
      } else if (e.key === "Enter") {
        e.preventDefault();
        activateFocusedAction();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    gameId,
    manageOpen,
    detail,
    actionIds,
    isInstalled,
    isRunning,
    onClose,
    onLaunch,
    onStop,
    moveSpatialAction,
    activateFocusedAction,
    handleToggleFavoriteQuick,
  ]);

  // Controller navigation inside Details & Manage slide-over
  useGamepad({
    enabled: gameId !== null,
    onLeft: () => {
      if (!manageOpen) moveSpatialAction("left");
    },
    onRight: () => {
      if (!manageOpen) moveSpatialAction("right");
    },
    onUp: () => {
      if (manageOpen) manageScrollRef.current?.scrollBy({ top: -90, behavior: "smooth" });
      else moveSpatialAction("up");
    },
    onDown: () => {
      if (manageOpen) manageScrollRef.current?.scrollBy({ top: 90, behavior: "smooth" });
      else moveSpatialAction("down");
    },
    onConfirm: () => {
      if (manageOpen) void handleSave();
      else activateFocusedAction();
    },
    onFavorite: () => {
      if (!manageOpen) void handleToggleFavoriteQuick();
    },
    onStart: () => {
      setManageOpen((prev) => !prev);
    },
    onBack: () => {
      if (manageOpen) setManageOpen(false);
      else onClose();
    },
    onScrollY: (delta) => {
      if (manageOpen) manageScrollRef.current?.scrollBy({ top: delta });
    },
  });

  const heroSrc = mediaUrl(detail?.assets?.hero_url) ?? mediaUrl(detail?.assets?.cover_url);
  const logoSrc = mediaUrl(detail?.assets?.logo_url);
  const latestSession = detail?.play_sessions[0] ?? null;

  return (
    <AnimatePresence>
      {gameId !== null && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={detail?.title ?? "Game Details"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#07080B]"
        >
          {/* Full-bleed Hero Artwork */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
            {heroSrc && (
              <motion.img
                key={heroSrc}
                src={heroSrc}
                alt=""
                initial={{ opacity: 0, scale: 1.03 }}
                animate={{ opacity: detail?.install_status === "archived" ? 0.65 : 0.88, scale: 1 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                className={`h-full w-full object-cover object-center transition-[filter] duration-300 ${
                  detail?.install_status === "archived" ? "grayscale-[55%] brightness-[0.75]" : ""
                }`}
              />
            )}
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(90deg, #07080B 0%, rgba(7, 8, 11, 0.88) 20%, rgba(7, 8, 11, 0.38) 52%, rgba(7, 8, 11, 0.28) 100%), linear-gradient(180deg, rgba(7, 8, 11, 0.55) 0%, rgba(7, 8, 11, 0.08) 26%, rgba(7, 8, 11, 0.68) 70%, #07080B 95%)",
              }}
            />
          </div>

          {/* Top-Left Minimal Breadcrumb */}
          <header className="relative z-10 flex items-center px-8 pt-6 md:px-14 md:pt-7">
            <button
              type="button"
              onClick={onClose}
              className="group flex cursor-pointer items-center gap-3 text-[13px] font-light uppercase tracking-[0.16em] text-white/60 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
              <span>Library</span>
              <span className="text-white/25">/</span>
              <span className="font-normal text-white">
                {detail?.title ?? "Loading..."}
              </span>
              <span className="ml-2 font-mono-tech text-xs tracking-normal text-white/40">
                Esc Back
              </span>
            </button>
          </header>

          {/* Main Content Area */}
          {loading && !detail ? (
            <div className="relative z-10 flex flex-1 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-white/70" />
            </div>
          ) : detail ? (
            <div className="relative z-10 flex flex-1 flex-col justify-end px-8 pb-10 md:px-14 md:pb-12">
              <div className="flex flex-col justify-between gap-8 lg:flex-row lg:items-end">
                {/* Bottom-Left: Logo, Metadata, Action Buttons, Synopsis */}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
                  className="max-w-xl"
                >
                  {logoSrc ? (
                    <img
                      src={logoSrc}
                      alt={detail.title}
                      className="mb-4 max-h-28 max-w-[340px] object-contain object-left drop-shadow-[0_10px_28px_rgba(0,0,0,0.85)] md:max-h-32 md:max-w-[400px]"
                    />
                  ) : (
                    <h1 className="mb-3 text-4xl font-light tracking-tight text-white md:text-5xl">
                      {detail.title}
                    </h1>
                  )}

                  {/* Minimal Metadata Line */}
                  <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-light tracking-[0.08em] text-white/65">
                    <span>{formatLastPlayed(detail.last_played_at)}</span>
                    <span className="text-white/25">·</span>
                    <span className="font-mono-tech">{formatPlaytime(detail.total_playtime_seconds)} played</span>
                    {detail.tier_rank !== "Unranked" && (
                      <>
                        <span className="text-white/25">·</span>
                        <span
                          className={
                            detail.tier_rank === "S"
                              ? "font-normal text-[#E5C17B]"
                              : "font-normal text-white/90"
                          }
                        >
                          Tier {detail.tier_rank}
                        </span>
                      </>
                    )}
                    <span className="text-white/25">·</span>
                    <span className="capitalize">{detail.completion_status}</span>
                  </div>

                  {/* Actions Row */}
                  <div className="mb-5 flex flex-wrap items-center gap-3">
                    {!isInstalled && isStoreUri && (
                      <button
                        ref={(el) => {
                          actionRefs.current.install = el;
                        }}
                        type="button"
                        onClick={() => void api.openExternalUrl(detail.exe_path)}
                        className={`flex cursor-pointer items-center gap-2 rounded-full border px-6 py-2.5 text-sm uppercase tracking-[0.14em] transition ${
                          focusedAction === "install"
                            ? "border-white bg-white/20 font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.6)]"
                            : "border-white/35 bg-white/10 font-normal text-white hover:border-white hover:bg-white/20"
                        }`}
                      >
                        <CloudDownload className="h-4 w-4" />
                        <span>
                          {detail.exe_path.startsWith("steam://")
                            ? "Install on Steam"
                            : "Install on Epic"}
                        </span>
                      </button>
                    )}
                    {isInstalled && (
                      isRunning ? (
                        <button
                          ref={(el) => {
                            actionRefs.current.play = el;
                          }}
                          type="button"
                          disabled={stopping}
                          onClick={() => onStop(detail.id)}
                          className={`flex cursor-pointer items-center gap-2 rounded-full border px-7 py-2.5 text-sm uppercase tracking-[0.14em] transition-all active:scale-[0.97] disabled:opacity-50 ${
                            focusedAction === "play"
                              ? "border-rose-300 bg-rose-500/30 font-normal text-white shadow-[0_0_32px_rgba(251,113,133,0.42)] drop-shadow-[0_0_10px_rgba(255,255,255,0.5)]"
                              : "border-rose-400/50 bg-rose-500/15 font-normal text-rose-100 shadow-[0_0_24px_rgba(251,113,133,0.22)] hover:bg-rose-500/25"
                          }`}
                        >
                          {stopping ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Square className="h-3.5 w-3.5 fill-current" />
                          )}
                          <span>{stopping ? "Stopping" : "Stop"}</span>
                        </button>
                      ) : (
                        <button
                          ref={(el) => {
                            actionRefs.current.play = el;
                          }}
                          type="button"
                          disabled={launching}
                          onClick={() => onLaunch(detail.id)}
                          className={`flex cursor-pointer items-center gap-2 rounded-full bg-white px-7 py-2.5 text-sm font-medium uppercase tracking-[0.14em] text-[#07080B] transition-all hover:bg-white/95 active:scale-[0.97] disabled:opacity-60 ${
                            focusedAction === "play"
                              ? "scale-[1.03] shadow-[0_0_40px_rgba(255,255,255,0.55)]"
                              : "shadow-[0_0_28px_rgba(255,255,255,0.28)] hover:shadow-[0_0_38px_rgba(255,255,255,0.45)]"
                          }`}
                        >
                          {launching ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Play className="h-4 w-4 fill-current" />
                          )}
                          <span>{launching ? "Launching" : "Play Now"}</span>
                        </button>
                      )
                    )}

                    {detail.save_folder_path && (
                      <button
                        ref={(el) => {
                          actionRefs.current.backup = el;
                        }}
                        type="button"
                        disabled={backingUp}
                        onClick={handleBackupNow}
                        className={`flex cursor-pointer items-center gap-2 rounded-full border px-5 py-2.5 text-sm uppercase tracking-[0.12em] transition-all disabled:opacity-45 ${
                          focusedAction === "backup"
                            ? "border-white/75 bg-white/12 font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.6)]"
                            : "border-white/20 bg-transparent font-light text-white/85 hover:border-white/45 hover:bg-white/[0.06]"
                        }`}
                      >
                        {backingUp ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <FolderDown className="h-4 w-4" />
                        )}
                        <span>Backup Now</span>
                      </button>
                    )}

                    <button
                      ref={(el) => {
                        actionRefs.current.favorite = el;
                      }}
                      type="button"
                      onClick={() => void handleToggleFavoriteQuick()}
                      title="Toggle Favorite (F)"
                      className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2.5 text-sm uppercase tracking-[0.12em] transition-all ${
                        focusedAction === "favorite"
                          ? "border-white/75 bg-white/12 font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.6)]"
                          : detail.is_favorite
                          ? "border-white/45 bg-white/10 font-light text-white"
                          : "border-white/20 bg-transparent font-light text-white/80 hover:border-white/45 hover:bg-white/[0.06]"
                      }`}
                    >
                      <Star className={`h-4 w-4 ${detail.is_favorite ? "fill-white" : ""}`} />
                      <span>{detail.is_favorite ? "Favorited" : "Favorite"}</span>
                    </button>

                    <button
                      ref={(el) => {
                        actionRefs.current.manage = el;
                      }}
                      type="button"
                      onClick={() => setManageOpen(true)}
                      className={`flex cursor-pointer items-center gap-2 rounded-full border px-5 py-2.5 text-sm uppercase tracking-[0.12em] transition-all ${
                        focusedAction === "manage"
                          ? "border-white/75 bg-white/12 font-normal text-white drop-shadow-[0_0_12px_rgba(255,255,255,0.6)]"
                          : "border-white/20 bg-transparent font-light text-white/85 hover:border-white/45 hover:bg-white/[0.06]"
                      }`}
                    >
                      <Settings2 className="h-4 w-4" />
                      <span>Manage</span>
                    </button>
                  </div>

                  {(detail.synopsis || detail.notes) && (
                    <p className="line-clamp-3 max-w-lg text-sm font-light leading-relaxed text-white/75">
                      {detail.synopsis || detail.notes}
                    </p>
                  )}
                </motion.div>

                {/* Bottom-Right: Minimal Transparent Hairline Cards */}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                  className="grid w-full max-w-md grid-cols-2 gap-3"
                >
                  <div className="col-span-2 flex items-center justify-between gap-4 rounded-xl border border-white/12 bg-black/25 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-xs font-normal uppercase tracking-[0.14em] text-white/50">
                        Save Backups ({detail.save_backups.length}/10)
                      </p>
                      <p className="mt-1 truncate text-sm font-light text-white/85">
                        {latestBackup
                          ? `${new Date(`${latestBackup.created_at}Z`).toLocaleString()} · ${formatBytes(latestBackup.file_size_bytes)}`
                          : detail.save_folder_path
                          ? "No snapshots yet"
                          : "Save folder not mapped"}
                      </p>
                    </div>

                    {latestBackup && (
                      <button
                        ref={(el) => {
                          actionRefs.current.restore = el;
                        }}
                        type="button"
                        disabled={restoringId === latestBackup.id}
                        onClick={() => void handleRestore(latestBackup.id)}
                        className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs transition-all disabled:opacity-45 ${
                          focusedAction === "restore"
                            ? "border-white/75 bg-white/15 font-normal text-white drop-shadow-[0_0_10px_rgba(255,255,255,0.6)]"
                            : "border-white/20 font-light text-white/85 hover:border-white/45 hover:bg-white/10"
                        }`}
                      >
                        {restoringId === latestBackup.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        <span>Restore</span>
                      </button>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/12 bg-black/25 px-4 py-3">
                    <p className="text-xs font-normal uppercase tracking-[0.14em] text-white/50">
                      Recent Session
                    </p>
                    {latestSession ? (
                      <p className="mt-1 text-sm font-light text-white/85">
                        {new Date(`${latestSession.started_at}Z`).toLocaleDateString()}{" "}
                        <span className="font-mono-tech text-white">
                          +{formatDurationShort(latestSession.duration_seconds)}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-1 text-sm font-light text-white/45">No sessions yet</p>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/12 bg-black/25 px-4 py-3">
                    <p className="text-xs font-normal uppercase tracking-[0.14em] text-white/50">
                      Technical Info
                    </p>
                    <p className="mt-1 truncate text-sm font-light uppercase tracking-wider text-white/85">
                      {isInstalled ? "Installed" : "Uninstalled"} · {detail.platform}
                    </p>
                  </div>
                </motion.div>
              </div>
            </div>
          ) : null}

          {/* Manage Slide-Over Sheet */}
          <AnimatePresence>
            {manageOpen && detail && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setManageOpen(false)}
                className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
              >
                <motion.aside
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ type: "spring", stiffness: 380, damping: 36 }}
                  onClick={(e) => e.stopPropagation()}
                  className="custom-scroll flex h-full w-full max-w-lg flex-col border-l border-white/12 bg-[#090B0F]/95 p-6 shadow-2xl"
                >
                  <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-4">
                    <div>
                      <p className="text-xs uppercase tracking-[0.16em] text-white/50">
                        Manage Game
                      </p>
                      <h2 className="mt-0.5 text-lg font-normal text-white">{detail.title}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManageOpen(false)}
                      aria-label="Close manage panel"
                      className="cursor-pointer rounded-full p-1.5 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div
                    ref={manageScrollRef}
                    className="custom-scroll flex-1 space-y-5 overflow-y-auto pr-1 text-sm"
                  >
                    {/* Install Status */}
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Install State
                      </span>
                      <div className="flex gap-2">
                        {(["installed", "archived"] as InstallStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setInstallStatus(st)}
                            className={`flex-1 cursor-pointer rounded-full py-2 text-[13px] uppercase tracking-[0.12em] transition ${
                              installStatus === st
                                ? "bg-white font-normal text-[#07080B]"
                                : "border border-white/15 font-light text-white/60 hover:text-white"
                            }`}
                          >
                            {st === "installed" ? "Installed" : "Uninstalled"}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Tier */}
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Tier Ranking
                      </span>
                      <div className="flex gap-2">
                        {TIERS.map((tier) => {
                          const active = tierRank === tier;
                          return (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => setTierRank(tier)}
                              className={`flex-1 cursor-pointer rounded-full py-1.5 text-[13px] transition ${
                                active
                                  ? tier === "S"
                                    ? "bg-[#E5C17B] font-medium text-[#07080B]"
                                    : "bg-white font-medium text-[#07080B]"
                                  : "border border-white/15 font-light text-white/60 hover:text-white"
                              }`}
                            >
                              {tier}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Custom Categories */}
                    {categories.length > 0 && (
                      <div>
                        <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                          Custom Categories
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {categories.map((cat) => {
                            const active = selectedCategoryIds.includes(cat.id);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() =>
                                  setSelectedCategoryIds((prev) =>
                                    active ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]
                                  )
                                }
                                className={`cursor-pointer rounded-full px-3.5 py-1 text-[13px] transition ${
                                  active
                                    ? "bg-white font-normal text-[#07080B]"
                                    : "border border-white/15 font-light text-white/60 hover:text-white"
                                }`}
                              >
                                {cat.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Status & Platform */}
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="mb-1.5 block text-xs uppercase tracking-[0.14em] text-white/50">
                          Completion
                        </span>
                        <select
                          value={completionStatus}
                          onChange={(e) => setCompletionStatus(e.target.value as CompletionStatus)}
                          className="w-full border-b border-white/20 bg-[#090B0F] py-2 capitalize text-white focus:border-white focus:outline-none"
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block">
                        <span className="mb-1.5 block text-xs uppercase tracking-[0.14em] text-white/50">
                          Platform
                        </span>
                        <select
                          value={platform}
                          onChange={(e) => setPlatform(e.target.value as PlatformType)}
                          className="w-full border-b border-white/20 bg-[#090B0F] py-2 text-white focus:border-white focus:outline-none"
                        >
                          {PLATFORMS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {/* Launch Mode */}
                    <div>
                      <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Launch Behavior
                      </span>
                      <div className="flex gap-2">
                        {(
                          [
                            { id: "auto", label: "Auto" },
                            { id: "eco", label: "Zero-VRAM" },
                            { id: "minimize", label: "Minimize" },
                          ] as Array<{ id: LaunchMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setLaunchMode(opt.id)}
                            className={`flex-1 cursor-pointer rounded-full py-1.5 text-[13px] transition ${
                              launchMode === opt.id
                                ? "bg-white font-medium text-[#07080B]"
                                : "border border-white/15 font-light text-white/60 hover:text-white"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Paths */}
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs uppercase tracking-[0.14em] text-white/50">
                          Executable Path
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await api.pickPath("file", "Select Executable or ROM");
                              if (res.path) setExePath(res.path);
                            } catch (err) {
                              onNotify("Picker unavailable", (err as Error).message, "error");
                            }
                          }}
                          className="flex cursor-pointer items-center gap-1 text-xs uppercase tracking-wider text-white/75 hover:text-white"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          Browse...
                        </button>
                      </div>
                      <input
                        type="text"
                        value={exePath}
                        onChange={(e) => setExePath(e.target.value)}
                        className="font-mono-tech w-full border-b border-white/15 bg-transparent py-1.5 text-[13px] font-light text-white/90 focus:border-white/60 focus:outline-none"
                      />
                    </div>

                    <label className="block">
                      <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Launch Arguments
                      </span>
                      <input
                        type="text"
                        value={launchArgs}
                        placeholder="-dx12 -fullscreen"
                        onChange={(e) => setLaunchArgs(e.target.value)}
                        className="font-mono-tech w-full border-b border-white/15 bg-transparent py-1.5 text-[13px] font-light text-white/90 placeholder-white/25 focus:border-white/60 focus:outline-none"
                      />
                    </label>

                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs uppercase tracking-[0.14em] text-white/50">
                          Save Folder
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await api.pickPath("folder", "Select Save Folder");
                                if (res.path) setSaveFolder(res.path);
                              } catch (err) {
                                onNotify("Picker unavailable", (err as Error).message, "error");
                              }
                            }}
                            className="flex cursor-pointer items-center gap-1 text-xs uppercase tracking-wider text-white/75 hover:text-white"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            Browse...
                          </button>
                          <button
                            type="button"
                            onClick={handleAutoDetectSave}
                            className="flex cursor-pointer items-center gap-1 text-xs uppercase tracking-wider text-white/75 hover:text-white"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Auto-Detect
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={saveFolder}
                        placeholder="C:\Users\Public\Documents\Steam\CODEX\..."
                        onChange={(e) => setSaveFolder(e.target.value)}
                        className="font-mono-tech w-full border-b border-white/15 bg-transparent py-1.5 text-[13px] font-light text-white/90 placeholder-white/25 focus:border-white/60 focus:outline-none"
                      />
                    </div>

                    <label className="block">
                      <span className="mb-1.5 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Synopsis
                      </span>
                      <textarea
                        rows={3}
                        value={synopsis}
                        onChange={(e) => setSynopsis(e.target.value)}
                        placeholder="Short game summary..."
                        className="w-full rounded-lg border border-white/12 bg-white/[0.02] p-2.5 text-sm font-light leading-relaxed text-white/90 placeholder-white/25 focus:border-white/40 focus:outline-none"
                      />
                    </label>

                    <label className="block">
                      <span className="mb-1.5 block text-xs uppercase tracking-[0.14em] text-white/50">
                        Personal Notes
                      </span>
                      <textarea
                        rows={3}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Graphics tweaks, mods, build notes..."
                        className="w-full rounded-lg border border-white/12 bg-white/[0.02] p-2.5 text-sm font-light leading-relaxed text-white/90 placeholder-white/25 focus:border-white/40 focus:outline-none"
                      />
                    </label>

                    {detail.save_backups.length > 0 && (
                      <div>
                        <span className="mb-2 block text-xs uppercase tracking-[0.14em] text-white/50">
                          All Save Snapshots ({detail.save_backups.length}/10)
                        </span>
                        <ul className="space-y-1.5">
                          {detail.save_backups.map((b) => (
                            <li
                              key={b.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2 text-[13px]"
                            >
                              <div className="min-w-0">
                                <p className="font-mono-tech truncate text-white/80">
                                  {b.zip_path.split("/").pop()}
                                </p>
                                <p className="font-mono-tech text-xs text-white/45">
                                  {new Date(`${b.created_at}Z`).toLocaleString()} · {formatBytes(b.file_size_bytes)}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={restoringId === b.id}
                                onClick={() => void handleRestore(b.id)}
                                className="cursor-pointer rounded-full border border-white/20 px-3 py-1 text-xs text-white/85 hover:bg-white/10"
                              >
                                Restore
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={refreshingArt}
                      onClick={handleRefreshArt}
                      className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-white/15 py-2.5 text-[13px] uppercase tracking-[0.12em] text-white/85 transition hover:border-white/40 hover:bg-white/5 disabled:opacity-45"
                    >
                      {refreshingArt ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImageIcon className="h-4 w-4" />
                      )}
                      <span>Refresh SteamGridDB Artwork</span>
                    </button>
                  </div>

                  {/* Drawer Footer */}
                  <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4">
                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="flex cursor-pointer items-center gap-1.5 text-sm font-light text-rose-400/85 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Remove</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="cursor-pointer text-sm text-white/55 hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleDelete}
                          className="cursor-pointer rounded-full bg-rose-500/80 px-3.5 py-1 text-sm text-white hover:bg-rose-500"
                        >
                          Confirm Remove
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSave}
                      className="flex cursor-pointer items-center gap-2 rounded-full bg-white px-6 py-2 text-sm font-medium uppercase tracking-[0.12em] text-[#07080B] shadow-[0_0_22px_rgba(255,255,255,0.22)] transition hover:bg-white/95 disabled:opacity-50"
                    >
                      {saving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>Save</span>
                    </button>
                  </div>
                </motion.aside>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
