import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FolderOpen, FolderSearch, Image as ImageIcon, Loader2, Plus, Search, Sparkles, X } from "lucide-react";
import {
  DirectoryScanResponse,
  PlatformType,
  ScannedGameFolder,
  ScraperGameResult,
  api,
} from "../api/client";
import { useGamepad } from "../hooks/useGamepad";

interface AddGameModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  onNotify: (title: string, subtitle?: string, variant?: "success" | "error") => void;
}

export function AddGameModal({ open, onClose, onCreated, onNotify }: AddGameModalProps) {
  const titleId = useId();

  const [title, setTitle] = useState("");
  const [exePath, setExePath] = useState("");
  const [launchArgs, setLaunchArgs] = useState("");
  const [saveFolder, setSaveFolder] = useState("");
  const [platform, setPlatform] = useState<PlatformType>("PC");

  const [scanData, setScanData] = useState<DirectoryScanResponse | null>(null);
  const [scanning, setScanning] = useState(false);

  const [artQuery, setArtQuery] = useState("");
  const [searchingArt, setSearchingArt] = useState(false);
  const [artResults, setArtResults] = useState<ScraperGameResult[]>([]);
  const [artError, setArtError] = useState<string | null>(null);
  const [selectedSgdbId, setSelectedSgdbId] = useState<number | null>(null);
  const [coverUrl, setCoverUrl] = useState("");
  const [heroUrl, setHeroUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [padFolderIdx, setPadFolderIdx] = useState(0);
  const formScrollRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setScanning(true);
    api
      .scanDirectories()
      .then(setScanData)
      .catch(() => setScanData(null))
      .finally(() => setScanning(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useGamepad({
    enabled: open,
    onBack: onClose,
    onLeft: () => {
      const len = scanData?.installed_folders.length ?? 0;
      if (len > 0) setPadFolderIdx((i) => (i - 1 + len) % len);
    },
    onRight: () => {
      const len = scanData?.installed_folders.length ?? 0;
      if (len > 0) setPadFolderIdx((i) => (i + 1) % len);
    },
    onUp: () => formScrollRef.current?.scrollBy({ top: -90, behavior: "smooth" }),
    onDown: () => formScrollRef.current?.scrollBy({ top: 90, behavior: "smooth" }),
    onConfirm: () => {
      const folder = scanData?.installed_folders[padFolderIdx];
      if (folder && !title.trim()) {
        applyScannedFolder(folder);
      }
    },
    onScrollY: (delta) => formScrollRef.current?.scrollBy({ top: delta }),
  });

  const resetForm = () => {
    setTitle("");
    setExePath("");
    setLaunchArgs("");
    setSaveFolder("");
    setPlatform("PC");
    setArtQuery("");
    setArtResults([]);
    setArtError(null);
    setSelectedSgdbId(null);
    setCoverUrl("");
    setHeroUrl("");
    setLogoUrl("");
  };

  const applyScannedFolder = (folder: ScannedGameFolder) => {
    setTitle(folder.name);
    setArtQuery(folder.name);
    if (folder.suggested_exe) setExePath(folder.suggested_exe);
    if (folder.detected_save_path) setSaveFolder(folder.detected_save_path);
    if (folder.platform) setPlatform(folder.platform);
    else if (folder.emulator === "GBA") setPlatform("GBA");
    onNotify(
      "Imported Folder Details",
      folder.detected_save_path
        ? `${folder.emulator || "Save"} detected automatically`
        : folder.name
    );
  };

  const handleBrowsePath = async (kind: "file" | "folder", target: "exe" | "save") => {
    try {
      const res = await api.pickPath(
        kind,
        target === "exe" ? "Select Executable or ROM" : "Select Save Folder"
      );
      if (!res.path) return;
      if (target === "exe") setExePath(res.path);
      else setSaveFolder(res.path);
    } catch (err) {
      onNotify("Picker unavailable", (err as Error).message, "error");
    }
  };

  const handleDetectSave = async () => {
    try {
      const res = await api.detectSave(exePath, title);
      if (res.detected_save_path) {
        setSaveFolder(res.detected_save_path);
        onNotify("Save Folder Detected", res.detected_save_path);
      } else {
        onNotify("No save folder detected", "You can still add a path manually", "error");
      }
    } catch (err) {
      onNotify("Detection failed", (err as Error).message, "error");
    }
  };

  const handleSearchArt = async () => {
    const query = (artQuery || title).trim();
    if (!query) return;
    setSearchingArt(true);
    setArtError(null);
    try {
      const res = await api.searchScraper(query);
      setArtResults(res.results);
      if (res.results.length > 0) {
        const first = res.results[0];
        setSelectedSgdbId(first.steamgriddb_id);
        if (first.covers[0]) setCoverUrl(first.covers[0].url);
        if (first.heroes[0]) setHeroUrl(first.heroes[0].url);
        if (first.logos[0]) setLogoUrl(first.logos[0].url);
      }
    } catch (err) {
      setArtError((err as Error).message);
    } finally {
      setSearchingArt(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !exePath.trim()) {
      onNotify("Missing required fields", "Title and Executable path are required", "error");
      return;
    }
    setSubmitting(true);
    try {
      await api.createGame({
        title: title.trim(),
        exe_path: exePath.trim(),
        launch_args: launchArgs.trim(),
        save_folder_path: saveFolder.trim() || undefined,
        platform,
        steamgriddb_id: selectedSgdbId,
        cover_url: coverUrl.trim() || undefined,
        hero_url: heroUrl.trim() || undefined,
        logo_url: logoUrl.trim() || undefined,
        auto_fetch_art: !(coverUrl || heroUrl || logoUrl),
      });
      onNotify("Added to Space", title.trim());
      resetForm();
      onCreated();
      onClose();
    } catch (err) {
      onNotify("Could not add game", (err as Error).message, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#090B0F]/95 shadow-2xl will-change-transform"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
              <div className="flex items-center gap-3">
                <h1 id={titleId} className="text-base font-normal uppercase tracking-[0.14em] text-white">
                  Add Game
                </h1>
                <span className="font-mono-tech text-xs text-white/40">Ctrl + Space</span>
              </div>
              <button
                type="button"
                aria-label="Close Add Game modal"
                onClick={onClose}
                className="cursor-pointer rounded-full p-1 text-white/45 transition-colors hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              ref={formScrollRef}
              onSubmit={handleSubmit}
              className="custom-scroll flex-1 space-y-6 overflow-y-auto p-6"
            >
              {/* Quick Scan from configured game folders */}
              <div className="border-b border-white/10 pb-5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-light uppercase tracking-[0.14em] text-white/55">
                    <FolderSearch className="h-3.5 w-3.5" />
                    Detected Game Folders
                  </span>
                  {scanning && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/50" />}
                </div>
                {scanData && scanData.installed_folders.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {scanData.installed_folders.map((folder) => (
                      <button
                        key={folder.path}
                        type="button"
                        onClick={() => applyScannedFolder(folder)}
                        className="cursor-pointer rounded-full border border-white/15 bg-transparent px-3.5 py-1 text-left text-[13px] font-light text-white/85 transition hover:border-white/45 hover:bg-white/[0.06]"
                      >
                        <span>{folder.name}</span>
                        {folder.emulator && (
                          <span className="font-mono-tech ml-2 text-xs text-white/50">
                            {folder.emulator}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] font-light text-white/45">
                    No folders found — enter details manually below.
                  </p>
                )}

                {scanData && scanData.downloads.length > 0 && (
                  <p className="mt-3 text-xs font-light text-white/45">
                    Waiting in downloads: {scanData.downloads.map((d) => d.name).join(" • ")}
                  </p>
                )}
              </div>

              {/* Core Fields */}
              <div className="grid grid-cols-1 gap-5 text-sm sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                    Game Title *
                  </span>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="CONTROL - Ultimate Edition"
                    className="w-full border-b border-white/20 bg-transparent py-2 font-light text-white placeholder-white/25 focus:border-white focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                    Platform
                  </span>
                  <select
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as PlatformType)}
                    className="w-full border-b border-white/20 bg-[#090B0F] py-2 font-light text-white focus:border-white focus:outline-none"
                  >
                    <option value="PC">PC</option>
                    <option value="GBA">GBA</option>
                    <option value="Emulated">Emulated</option>
                  </select>
                </label>

                <div className="sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs uppercase tracking-[0.14em] text-white/50">
                      Executable / ROM Path *
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleBrowsePath("file", "exe")}
                      className="flex cursor-pointer items-center gap-1 text-xs uppercase tracking-wider text-white/75 hover:text-white"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Browse...
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={exePath}
                    onChange={(e) => setExePath(e.target.value)}
                    placeholder="D:\Games\CONTROL - Ultimate Edition\Control.exe"
                    className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/25 focus:border-white focus:outline-none"
                  />
                </div>

                <label className="block">
                  <span className="mb-1 block text-xs uppercase tracking-[0.14em] text-white/50">
                    Launch Arguments
                  </span>
                  <input
                    type="text"
                    value={launchArgs}
                    onChange={(e) => setLaunchArgs(e.target.value)}
                    placeholder="-dx12 -skipintro"
                    className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/25 focus:border-white focus:outline-none"
                  />
                </label>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs uppercase tracking-[0.14em] text-white/50">
                      Save Folder Path
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleBrowsePath("folder", "save")}
                        className="flex cursor-pointer items-center gap-1 text-xs uppercase tracking-wider text-white/75 hover:text-white"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Browse...
                      </button>
                      <button
                        type="button"
                        onClick={handleDetectSave}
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
                    onChange={(e) => setSaveFolder(e.target.value)}
                    placeholder="Auto-detected if blank"
                    className="font-mono-tech w-full border-b border-white/20 bg-transparent py-2 text-[13px] font-light text-white placeholder-white/25 focus:border-white focus:outline-none"
                  />
                </div>
              </div>

              {/* SteamGridDB Artwork Picker */}
              <div className="border-t border-white/10 pt-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-light uppercase tracking-[0.14em] text-white/55">
                    <ImageIcon className="h-3.5 w-3.5" />
                    Artwork (SteamGridDB or Local Path)
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={artQuery}
                      onChange={(e) => setArtQuery(e.target.value)}
                      placeholder="Search SteamGridDB..."
                      className="border-b border-white/20 bg-transparent px-1 py-1 text-sm font-light text-white placeholder-white/30 focus:border-white focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={searchingArt}
                      onClick={handleSearchArt}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1 text-[13px] font-light text-white/90 hover:border-white/45 hover:bg-white/[0.06]"
                    >
                      {searchingArt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                      <span>Search</span>
                    </button>
                  </div>
                </div>

                {artError && <p className="mb-2 text-sm text-rose-300">{artError}</p>}

                {artResults.length > 0 && (
                  <div className="mb-4 space-y-3">
                    {artResults[0].covers.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs uppercase tracking-wider text-white/45">Cover</p>
                        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                          {artResults[0].covers.slice(0, 6).map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => setCoverUrl(c.url)}
                              className={`h-24 w-16 shrink-0 cursor-pointer overflow-hidden rounded-md ring-[1.5px] transition ${
                                coverUrl === c.url ? "ring-white" : "ring-transparent opacity-65 hover:opacity-100"
                              }`}
                            >
                              <img src={c.thumb ?? c.url} alt="" className="h-full w-full object-cover" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {artResults[0].heroes.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs uppercase tracking-wider text-white/45">Hero</p>
                        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                          {artResults[0].heroes.slice(0, 4).map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              onClick={() => setHeroUrl(h.url)}
                              className={`h-14 w-40 shrink-0 cursor-pointer overflow-hidden rounded-md ring-[1.5px] transition ${
                                heroUrl === h.url ? "ring-white" : "ring-transparent opacity-65 hover:opacity-100"
                              }`}
                            >
                              <img src={h.thumb ?? h.url} alt="" className="h-full w-full object-cover" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {artResults[0].logos.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs uppercase tracking-wider text-white/45">Logo</p>
                        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                          {artResults[0].logos.slice(0, 4).map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => setLogoUrl(l.url)}
                              className={`flex h-14 w-32 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md bg-white/[0.04] p-1.5 ring-[1.5px] transition ${
                                logoUrl === l.url ? "ring-white" : "ring-transparent opacity-65 hover:opacity-100"
                              }`}
                            >
                              <img src={l.thumb ?? l.url} alt="" className="max-h-full max-w-full object-contain" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-3">
                  <input
                    type="text"
                    value={coverUrl}
                    onChange={(e) => setCoverUrl(e.target.value)}
                    placeholder="Cover URL or local path"
                    className="font-mono-tech border-b border-white/15 bg-transparent py-1.5 font-light text-white/85 placeholder-white/25 focus:border-white/50 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={heroUrl}
                    onChange={(e) => setHeroUrl(e.target.value)}
                    placeholder="Hero URL or local path"
                    className="font-mono-tech border-b border-white/15 bg-transparent py-1.5 font-light text-white/85 placeholder-white/25 focus:border-white/50 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="Logo URL or local path"
                    className="font-mono-tech border-b border-white/15 bg-transparent py-1.5 font-light text-white/85 placeholder-white/25 focus:border-white/50 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer rounded-full border border-white/15 px-5 py-2 text-[13px] font-light uppercase tracking-[0.12em] text-white/75 transition hover:border-white/40 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-6 py-2 text-[13px] font-medium uppercase tracking-[0.12em] text-[#07080B] shadow-[0_0_24px_rgba(255,255,255,0.25)] transition hover:bg-white/95 disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  <span>Save Game</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
